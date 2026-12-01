import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createServer, type AddressInfo } from "node:net";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { AgentDriver, AgentRequest } from "../server/agents.js";
import { Orchestrator } from "../server/orchestrator.js";
import { Store } from "../server/store.js";
import { Sessions } from "../server/sessions.js";
import { SessionStore } from "../server/session-store.js";
import { FactoryGuidance, GuidedDriver } from "../server/factory-guidance.js";
import { createApp, errorHandler } from "../server/app.js";
import type { SessionView } from "../shared/sessions.js";
import { sampleSpecification } from "./spec-fixture.js";
import { wavePlan, localBase } from "../scripts/wave.js";

class SessionDriver implements AgentDriver {
  calls: AgentRequest<unknown>[] = [];
  finding = false;
  blockers = false;
  failGeneration = false;
  async execute<T>(request: AgentRequest<T>): Promise<T> {
    this.calls.push(request as AgentRequest<unknown>);
    if (request.role === "session-architect") {
      if (this.failGeneration) throw new Error("Architecture unavailable");
      const spec = sampleSpecification();
      if (this.blockers) spec.openQuestions.push({ question: "Which behavior?", blocking: true });
      return request.schema.parse(spec);
    }
    if (request.role.startsWith("kaizen-")) {
      return request.schema.parse(request.role === "kaizen-discussion"
        ? { reply: "The spec omitted rejection criteria. Discuss adding failure-path evidence before adopting a reusable rule." }
        : { title: "Check rejection criteria", target: "factory", evidence: "Cycle 1 review and human exercise exposed missing validation.",
          lesson: "Success-only criteria miss invalid inputs.", guidance: "Require explicit invalid-input acceptance criteria when applicable; compare future review findings against this cycle." });
    }
    if (["implementation", "remediation"].includes(request.role)) {
      const tool = request.tools.find((item) => item.name === "project_write")!;
      const write = (file: string, content: string) => tool.handler!({ path: file, content }, {
        sessionId: "test", toolCallId: "test", toolName: "project_write", arguments: {},
      });
      await write("package.json", JSON.stringify({ scripts: { test: "node --test", build: "node --check server.cjs", start: "node server.cjs" } }));
      await write("server.cjs", "const http = require('node:http'); const server = http.createServer((q,s) => s.end('fixture-ok')); server.listen(0, '127.0.0.1', () => console.log('READY:' + server.address().port));\n");
      return request.schema.parse({ summary: "Fixture source written", runInstructions: "npm start" });
    }
    return request.schema.parse({ summary: "Inspected fixture", findings: this.finding && request.role === "security" ? [{
      severity: "high", title: "Validation omitted", file: "server.cjs", line: 1,
      evidence: "No rejection path", recommendation: "Implement the agreed rejection behavior",
    }] : [] });
  }
  async close() {}
}
async function fixture(t: TestContext) {
  const root = await mkdtemp(path.join(os.tmpdir(), "devr-session-"));
  const raw = new SessionDriver();
  const guidance = new FactoryGuidance(path.join(root, "factory-guidance.json"));
  const driver = new GuidedDriver(raw, guidance);
  const manager = new Orchestrator(new Store(path.join(root, "runs")), driver, path.join(root, "projects"), async () => ({ exitCode: 0, output: "Fixture checks passed" }));
  const store = new SessionStore(path.join(root, "sessions"));
  const sessions = new Sessions(store, manager, driver, guidance);
  t.after(async () => { await sessions.close(); await manager.close(); await rm(root, { recursive: true, force: true }); });
  return { root, raw, guidance, manager, sessions, store };
}
async function prepared(t: TestContext) {
  const f = await fixture(t);
  let view = await f.sessions.create({ title: "A local greeting service", notes: "Build a small validated greeting service." });
  view = await f.sessions.action(view.id, { type: "generate" });
  view = await f.sessions.action(view.id, { type: "approve_spec", revision: 1 });
  return { ...f, view };
}
async function build(f: Awaited<ReturnType<typeof prepared>>, mode = "manual") {
  const view = await f.sessions.action(f.view.id, {
    type: "build", mode, maxRounds: 1, maxMinutes: 2, objective: "Implement approved behavior", executionConsent: true,
    expectedRevision: f.view.projectRevision,
  });
  assert.ok(view.projectPath);
  assert.equal((await stat(view.projectPath)).isDirectory(), true);
  const saved = JSON.parse(await readFile(path.join(f.store.directory, `${view.id}.json`), "utf8"));
  assert.equal(saved.projectPath, view.projectPath, "persist the project folder as soon as buildout starts, before waiting for completion");
  await f.manager.wait(view.run!.id);
  f.view = await f.sessions.view(view.id);
  return f.view;
}
test("spec negotiation preserves approvals, blocks ambiguity, and never starts execution", async (t) => {
  const f = await fixture(t);
  let view = await f.sessions.create({ title: "Greeting", notes: "Design a validated greeting API." });
  assert.equal(view.stage, "consultation");
  await assert.rejects(f.sessions.action(view.id, { type: "build", mode: "manual", maxRounds: 1, maxMinutes: 1, objective: "Build", executionConsent: true }), /Approve/);
  f.raw.blockers = true;
  view = await f.sessions.action(view.id, { type: "generate" });
  await assert.rejects(f.sessions.action(view.id, { type: "approve_spec", revision: 1 }), /blocking/);
  f.raw.blockers = false;
  view = await f.sessions.action(view.id, { type: "generate", feedback: "Resolve the ambiguity with the supplied contract." });
  await assert.rejects(f.sessions.action(view.id, { type: "approve_spec", revision: 1 }), /latest/);
  view = await f.sessions.action(view.id, { type: "approve_spec", revision: 2 });
  assert.ok(view.revisions[1].approvedAt);
  assert.equal(view.run, undefined);
  assert.equal(view.projectPath, undefined);
  await assert.rejects(f.sessions.action(view.id, { type: "generate", feedback: "Change approved contract" }), /Reopen/);
  view = await f.sessions.action(view.id, { type: "reopen_spec", reason: "A review challenges an assumption." });
  assert.equal(view.revisions[2].approvedAt, undefined);
  assert.ok(view.revisions[1].approvedAt);
  assert.equal(f.raw.calls.every((call) => call.role === "session-architect"), true);
  assert.match(f.raw.calls[0].instructions!, /CANONICAL SKILL PROCEDURES/);
});
test("manual review pauses; human selects remediation and then Run & Assess", async (t) => {
  const f = await prepared(t);
  f.raw.finding = true;
  let view = await build(f);
  assert.equal(view.run!.status, "awaiting_remediation");
  assert.equal(view.stage, "workbench_review");
  assert.equal(f.raw.calls.filter((call) => call.role === "remediation").length, 0);
  const revision = view.projectRevision;
  await writeFile(path.join(view.projectPath!, "manual.txt"), "Keep my change");
  await assert.rejects(f.sessions.action(view.id, { type: "remediate", executionConsent: true, expectedRevision: revision, notes: "Fix validation" }), /changed|revision/i);
  view = await f.sessions.view(view.id);
  f.raw.finding = false;
  view = await f.sessions.action(view.id, { type: "remediate", executionConsent: true, expectedRevision: view.projectRevision, notes: "Fix validation, preserve manual.txt" });
  await f.manager.wait(view.run!.id);
  view = await f.sessions.view(view.id);
  assert.equal(view.run!.status, "completed");
  assert.equal(view.cycles[0].assessment, undefined);
  assert.equal(await readFile(path.join(view.projectPath!, "manual.txt"), "utf8"), "Keep my change");
  view = await f.sessions.action(view.id, { type: "inspect_run" });
  assert.equal(view.stage, "run_assess");
  assert.equal(view.application.status, "stopped");
});
test("changed consultation inputs invalidate an unapproved draft until it is regenerated", async (t) => {
  const f = await fixture(t);
  let view = await f.sessions.create({ title: "Input freshness", notes: "Build a greeting service." });
  view = await f.sessions.action(view.id, { type: "generate" });
  view = await f.sessions.action(view.id, { type: "intake", notes: "Build a greeting service with explicit invalid-input behavior." });
  assert.equal(view.revisions[0].stale, true);
  await assert.rejects(f.sessions.action(view.id, { type: "approve_spec", revision: 1 }), /Regenerate/);
  await assert.rejects(f.sessions.action(view.id, { type: "reopen_spec", reason: "Try to bypass stale inputs" }), /already open/);
  view = await f.sessions.action(view.id, { type: "generate" });
  view = await f.sessions.action(view.id, { type: "approve_spec", revision: 2 });
  assert.ok(view.revisions[1].approvedAt);
  assert.equal(view.run, undefined);
});
test("kaizen requires human exercise and discussion; only approved guidance affects future requests", async (t) => {
  const f = await prepared(t);
  let view = await build(f, "yolo");
  await assert.rejects(f.sessions.action(view.id, { type: "discuss", message: "Improve the factory" }), /Run and assess/);
  view = await f.sessions.action(view.id, { type: "inspect_run" });
  await assert.rejects(f.sessions.action(view.id, { type: "draft_improvement", request: "Draft guidance" }), /Run and assess/);
  view = await f.sessions.action(view.id, { type: "assess", commands: "npm start; curl.exe /greet", observations: "I exercised the service and noticed a missing rejection case.", outcome: "changes_requested" });
  await assert.rejects(f.sessions.action(view.id, { type: "draft_improvement", request: "Draft guidance" }), /Discuss/);
  view = await f.sessions.action(view.id, { type: "discuss", message: "What omission caused this finding?" });
  assert.equal(view.improvements.length, 0);
  view = await f.sessions.action(view.id, { type: "draft_improvement", request: "Draft an invalid-input criteria lesson." });
  assert.equal(f.guidance.list().length, 0);
  assert.equal(view.improvements[0].status, "proposed");
  view = await f.sessions.action(view.id, { type: "adopt_improvement", proposalId: view.improvements[0].id });
  assert.equal(f.guidance.list().length, 1);
  assert.equal(new FactoryGuidance(path.join(f.root, "factory-guidance.json")).list().length, 1);
  assert.equal(view.improvements[0].status, "adopted");
  const firstPath = view.projectPath;
  await writeFile(path.join(firstPath!, "manual.txt"), "A manual refinement");
  view = await f.sessions.action(view.id, { type: "next_cycle", objective: "Add the missing rejection path." });
  assert.equal(view.cycles.length, 2);
  assert.equal(view.projectPath, firstPath);
  assert.equal(view.stage, "architecture_review");
  assert.equal(view.revisions.at(-1)!.approvedAt, undefined);
  view = await f.sessions.action(view.id, { type: "generate", feedback: "Apply the discussed project lesson." });
  assert.match(f.raw.calls.at(-1)!.instructions!, /Human-approved factory guidance/);
  view = await f.sessions.action(view.id, { type: "approve_spec", revision: view.revisions.at(-1)!.number });
  f.view = view;
  view = await build(f);
  assert.equal(view.projectPath, firstPath);
  assert.equal(await readFile(path.join(firstPath!, "manual.txt"), "utf8"), "A manual refinement");
  assert.equal(view.cycles[0].runIds.length, 1);
  assert.equal(view.cycles[1].runIds.length, 1);
  assert.notEqual(view.cycles[0].runIds[0], view.cycles[1].runIds[0]);
  const restored = new SessionStore(path.join(f.root, "sessions"));
  assert.equal(restored.get(view.id).cycles.length, 2);
  assert.equal(restored.get(view.id).projectPath, firstPath);
});
test("Run & Assess starts a real project process, serves requests, and stops its tree", async (t) => {
  const f = await prepared(t);
  let view = await build(f);
  view = await f.sessions.action(view.id, { type: "inspect_run" });
  await assert.rejects(f.sessions.action(view.id, { type: "start_project", executionConsent: false, expectedRevision: view.projectRevision }), /true|Invalid/i);
  view = await f.sessions.action(view.id, { type: "start_project", executionConsent: true, expectedRevision: view.projectRevision });
  const deadline = Date.now() + 15000;
  let port = "";
  while (Date.now() < deadline) {
    view = await f.sessions.view(view.id);
    port = /READY:(\d+)/.exec(view.application.output)?.[1] ?? "";
    if (port) break;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.ok(port, `Application did not become ready: ${view.application.output}`);
  assert.equal(await (await fetch(`http://127.0.0.1:${port}`)).text(), "fixture-ok");
  await assert.rejects(f.sessions.action(view.id, { type: "reopen_spec", reason: "Change contract while running" }), /Stop/);
  view = await f.sessions.action(view.id, { type: "stop_project" });
  assert.equal(view.application.status, "stopped");
  await assert.rejects(fetch(`http://127.0.0.1:${port}`, { signal: AbortSignal.timeout(1000) }));
});
test("failed generation is retryable and restart never invents success", async (t) => {
  const f = await fixture(t);
  let view = await f.sessions.create({ title: "Failure recovery", notes: "A simple local service." });
  f.raw.failGeneration = true;
  await assert.rejects(f.sessions.action(view.id, { type: "generate" }), /Architecture unavailable/);
  view = await f.sessions.view(view.id);
  assert.equal(view.stage, "consultation");
  assert.equal(view.operation, undefined);
  f.raw.failGeneration = false;
  view = await f.sessions.action(view.id, { type: "generate" });
  assert.equal(view.stage, "architecture_review");
  const saved = f.store.get(view.id);
  saved.operation = "session-architect";
  saved.application.status = "running";
  f.store.save(saved);
  const restoredStore = new SessionStore(path.join(f.root, "sessions"));
  const restored = restoredStore.get(view.id);
  assert.equal(restored.operation, undefined);
  assert.equal(restored.application.status, "interrupted");
  assert.match(restored.error!, /stopped/);
  const restarted = new Sessions(restoredStore, f.manager, new GuidedDriver(f.raw, f.guidance), f.guidance);
  t.after(() => restarted.close());
  view = await restarted.action(view.id, { type: "acknowledge_project_stopped" });
  assert.equal(view.application.status, "stopped");
  assert.match(view.application.output, /Human confirmed/);
});
test("pending architecture work cannot race another operation in the same or a different session", async (t) => {
  const f = await fixture(t);
  let release!: () => void;
  const released = new Promise<void>((resolve) => { release = resolve; });
  const original = f.raw.execute.bind(f.raw);
  f.raw.execute = async (request) => { await released; return original(request); };
  const session = await f.sessions.create({ title: "Architecture gate", notes: "Build a minimal service." });
  const generation = f.sessions.action(session.id, { type: "generate" });
  assert.equal(f.sessions.busy, true);
  await assert.rejects(f.sessions.action(session.id, { type: "intake", notes: "A conflicting edit" }), /already running/);
  const other = await f.sessions.create({ title: "Another engagement", notes: "A second service." });
  await assert.rejects(f.sessions.action(other.id, { type: "generate" }), /Another factory phase/);
  release();
  await generation;
  assert.equal(f.sessions.busy, false);
  assert.equal((await f.sessions.view(session.id)).stage, "architecture_review");
});
test("session API preserves local trust boundaries and exposes a read-only Copilot bridge", async (t) => {
  const f = await prepared(t);
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const port = (probe.address() as AddressInfo).port;
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  const app = createApp(f.manager, port, f.sessions);
  app.use(errorHandler);
  const server = app.listen(port, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const base = `http://127.0.0.1:${port}`;
  const post = (body: unknown, origin?: string) => fetch(`${base}/api/sessions/${f.view.id}/actions`, {
    method: "POST", headers: { "Content-Type": "application/json", ...(origin ? { Origin: origin } : {}) }, body: JSON.stringify(body),
  });
  assert.equal((await post({ type: "approve_spec", revision: 1 }, "https://evil.example")).status, 403);
  assert.equal((await post({ type: "build", executionConsent: false })).status, 400);
  assert.equal((await fetch(`${base}/api/sessions/missing`)).status, 404);
  const context = await (await fetch(`${base}/api/sessions/${f.view.id}/context`)).json();
  assert.match(context.content, /not execution consent/);
  assert.match(context.content, /A local greeting service/);
  assert.equal(f.raw.calls.length, 1);
  const plan = wavePlan(f.view, base);
  assert.equal(plan.length, 2, "direct launch opens only the panel and Copilot");
  assert.equal(plan[0].args[2], `${base}/sessions?session=${f.view.id}`);
  assert.ok(plan[1].args.includes("copilot"));
  assert.ok(wavePlan(f.view, base, true)[1].args.includes("--resume"));
  assert.equal(localBase(`${base}/`), base);
  assert.throws(() => localBase("https://external.example"), /loopback/);
  assert.throws(() => localBase("http://user:password@localhost:4310"), /loopback/);
  const command = ["--import", "tsx", path.resolve("scripts", "wave.ts"), "--session", f.view.id, "--url", base];
  const printed = await promisify(execFile)(process.execPath, [...command, "--print"]);
  const printedPanel = JSON.parse(printed.stdout)[0].args;
  assert.deepEqual(JSON.parse(printedPanel[printedPanel.indexOf("--pane") + 1]), { side: "left", url: `${base}/sessions?session=${f.view.id}` });
  const bridge = await promisify(execFile)(process.execPath, [...command, "--context"]);
  assert.match(bridge.stdout, /A local greeting service/);
  assert.equal(f.raw.calls.length, 1, "launcher inspection must not invoke a model");
});
