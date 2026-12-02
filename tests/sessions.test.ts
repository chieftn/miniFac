import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createServer, type AddressInfo } from "node:net";
import { createServer as createHttpServer } from "node:http";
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
import { evidenceBinding } from "../shared/process-evidence.js";
import { workflowStatus } from "../shared/workflow.js";

class SessionDriver implements AgentDriver {
  calls: AgentRequest<unknown>[] = [];
  finding = false;
  blockers = false;
  failGeneration = false;
  documentation?: (request: AgentRequest<unknown>) => Promise<unknown>;
  async execute<T>(request: AgentRequest<T>): Promise<T> {
    this.calls.push(request as AgentRequest<unknown>);
    if (request.role === "documentation-correction") {
      assert.ok(this.documentation, "Unexpected documentation correction");
      return request.schema.parse(await this.documentation(request as AgentRequest<unknown>));
    }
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
      await write("README.md", "Run npm start. No lockfile exists.\n");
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
  view = await f.sessions.action(view.id, { type: "inspect_run" });
  assert.equal(view.stage, "run_assess");
  assert.ok(workflowStatus(view).choices.some((choice) => choice.id === "remediate"));
  assert.ok(!workflowStatus(view).choices.some((choice) => choice.id === "build"));
  await assert.rejects(f.sessions.action(view.id, { type: "build", mode: "manual", maxRounds: 1, maxMinutes: 2,
    executionConsent: true, expectedRevision: view.projectRevision, objective: "Bypass remaining repair limits" }), /remediation pass/);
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
test("exhausted review returns from Run & Assess through a newly authorized bounded continuation with prior findings", async (t) => {
  const f = await prepared(t);
  f.raw.finding = true;
  let view = await build(f);
  view = await f.sessions.action(view.id, { type: "remediate", executionConsent: true,
    expectedRevision: view.projectRevision, notes: "Attempt the specified validation fix" });
  await f.manager.wait(view.run!.id);
  view = await f.sessions.view(view.id);
  assert.equal(view.run!.status, "blocked");
  assert.equal(view.run!.round, view.run!.maxRounds);
  const originalId = view.run!.id;
  const original = JSON.stringify(view.run);
  const contract = JSON.stringify(view.revisions);
  const projectPath = view.projectPath;
  view = await f.sessions.action(view.id, { type: "inspect_run" });
  assert.ok(workflowStatus(view).choices.some((choice) => choice.id === "build"));
  assert.ok(!workflowStatus(view).choices.some((choice) => choice.id === "remediate"));
  const expectedRevision = view.projectRevision;
  await writeFile(path.join(projectPath!, "manual.txt"), "Keep this manual edit.");
  const action = { type: "build", mode: "manual", maxRounds: 0, maxMinutes: 3, executionConsent: true,
    objective: "Address the open validation review item; preserve manual edits.", expectedRevision };
  await assert.rejects(f.sessions.action(view.id, action), /conflict|changed/i);
  view = await f.sessions.view(view.id);
  assert.equal(view.cycles[0].runIds.length, 1, "stale authorization cannot append a new run");
  f.raw.finding = false;
  view = await f.sessions.action(view.id, { ...action, expectedRevision: view.projectRevision });
  assert.equal(view.stage, "buildout");
  assert.notEqual(view.run!.id, originalId);
  assert.equal(view.run!.continuationOf, originalId);
  assert.equal(view.run!.maxRounds, 0);
  assert.equal(view.run!.execution!.maxMinutes, 3);
  await f.manager.wait(view.run!.id);
  view = await f.sessions.view(view.id);
  assert.equal(view.run!.status, "completed");
  assert.equal(view.projectPath, projectPath);
  assert.equal(view.cycles[0].runIds.length, 2);
  assert.equal(view.cycles[0].assessment, undefined);
  assert.equal(JSON.stringify(f.manager.store.get(originalId)), original);
  assert.equal(JSON.stringify(view.revisions), contract);
  assert.equal(await readFile(path.join(projectPath!, "manual.txt"), "utf8"), "Keep this manual edit.");
  const worker = f.raw.calls.filter((request) => request.role === "implementation").at(-1)!;
  assert.match(worker.prompt, /Prior specialist reviews/);
  assert.match(worker.prompt, /Validation omitted/);
  assert.match(worker.prompt, /Implement the agreed rejection behavior/);
  assert.match(worker.prompt, /historical evidence, not current passes/);
});
test("stopped runs have a same-contract return path, but running apps and assessed or reopened contracts do not", async (t) => {
  const f = await prepared(t);
  const view = await build(f);
  for (const stage of ["workbench_review", "run_assess"] as const) {
    for (const status of ["blocked", "failed", "cancelled", "interrupted", "completed"] as const) {
      const state = structuredClone(view);
      state.stage = stage;
      state.run!.status = status;
      assert.ok(workflowStatus(state).choices.some((choice) => choice.id === "build"), `${stage}/${status} must offer continuation`);
      state.application.status = "running";
      assert.ok(!workflowStatus(state).choices.some((choice) => choice.id === "build"), "stop application first");
      state.application.status = "stopped";
      state.cycles[0].assessment = { at: state.updatedAt, commands: "fixture", observations: "fixture", outcome: "changes_requested", projectRevision: state.projectRevision! };
      assert.ok(!workflowStatus(state).choices.some((choice) => ["build", "remediate"].includes(choice.id)), "preserve assessed cycles");
      delete state.cycles[0].assessment;
      delete state.revisions.at(-1)!.approvedAt;
      assert.ok(!workflowStatus(state).choices.some((choice) => ["build", "remediate"].includes(choice.id)), "do not bypass contract reapproval");
    }
  }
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
  assert.equal(view.runtimeEvidence, undefined, "startup alone must not create readiness evidence");
  const url = `http://127.0.0.1:${port}`;
  view = await f.sessions.action(view.id, { type: "verify_readiness", url, expectedStatus: 200, expectedBody: "wrong-body" });
  assert.equal(view.runtimeEvidence!.at(-1)!.outcome, "failed");
  assert.equal(view.runtimeEvidence!.at(-1)!.observedStatus, 200);
  view = await f.sessions.action(view.id, { type: "verify_readiness", url, expectedStatus: 503 });
  assert.equal(view.runtimeEvidence!.at(-1)!.outcome, "failed");
  view = await f.sessions.action(view.id, { type: "verify_readiness", url, expectedStatus: 200, expectedBody: "fixture-ok" });
  assert.equal(view.runtimeEvidence!.at(-1)!.outcome, "verified");
  assert.equal(view.runtimeEvidence!.at(-1)!.projectRevision, view.projectRevision);
  assert.equal(view.runtimeEvidence!.at(-1)!.observer, "factory");
  assert.equal(view.cycles[0].assessment, undefined, "a factory HTTP response cannot attest human acceptance");
  await assert.rejects(f.sessions.action(view.id, { type: "reopen_spec", reason: "Change contract while running" }), /Stop/);
  view = await f.sessions.action(view.id, { type: "stop_project" });
  assert.equal(view.application.status, "stopped");
  assert.equal(view.runtimeEvidence!.at(-1)!.kind, "shutdown");
  assert.equal(view.runtimeEvidence!.at(-1)!.outcome, "verified");
  assert.equal(view.runtimeEvidence!.at(-1)!.processExited, true);
  assert.equal(view.runtimeEvidence!.at(-1)!.endpointUnavailable, true);
  await assert.rejects(fetch(`http://127.0.0.1:${port}`, { signal: AbortSignal.timeout(1000) }));
});

const projectWrite = (request: AgentRequest<unknown>, file: string, content: string) =>
  request.tools.find((tool) => tool.name === "project_write")!.handler!({ path: file, content },
    { sessionId: "test", toolCallId: "test", toolName: "project_write", arguments: {} });

async function correctionStopped(f: Awaited<ReturnType<typeof prepared>>) {
  const deadline = Date.now() + 5000;
  for (;;) {
    const view = await f.sessions.view(f.view.id);
    if (!view.operation) return view;
    if (Date.now() > deadline) assert.fail("Documentation correction did not stop");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
test("completed-run documentation correction preserves original reviews, approval, human acceptance and unadopted lessons", async (t) => {
  const f = await prepared(t);
  let view = await build(f);
  await writeFile(path.join(view.projectPath!, "package-lock.json"), '{"lockfileVersion":3}');
  view = await f.sessions.action(view.id, { type: "inspect_run" });
  view = await f.sessions.action(view.id, { type: "assess", commands: "Deterministic human-attestation fixture",
    observations: "Fixture-only observation; not live acceptance evidence.", outcome: "accepted" });
  await f.sessions.action(view.id, { type: "discuss", message: "The README contradicts the installed lockfile." });
  view = await f.sessions.action(view.id, { type: "draft_improvement", request: "Propose final-artifact reconciliation without adopting it." });
  const original = JSON.stringify({ run: view.run, revisions: view.revisions, cycles: view.cycles, improvements: view.improvements });
  const calls = f.raw.calls.length;
  f.raw.documentation = async (request) => {
    const read = request.tools.find((tool) => tool.name === "project_read")!;
    const lock = await read.handler!({ path: "package-lock.json" }, { sessionId: "test", toolCallId: "read", toolName: "project_read", arguments: {} });
    assert.match(String(lock), /lockfileVersion/);
    await projectWrite(request, "README.md", "Run npm start. The installed package-lock.json is present.\n");
    return { summary: "Reconciled the README against the actual lockfile." };
  };
  view = await f.sessions.action(view.id, { type: "correct_documentation", executionConsent: true,
    expectedRevision: view.projectRevision, objective: "Correct only the false lockfile statement.", files: ["README.md"] });
  assert.equal(view.operation, "documentation-correction");
  await assert.rejects(f.sessions.action(view.id, { type: "next_cycle", objective: "Race a new build" }), /already running/);
  view = await correctionStopped(f);
  assert.equal(view.stage, "kaizen");
  assert.equal(view.corrections![0].status, "completed");
  assert.notEqual(view.corrections![0].beforeRevision, view.corrections![0].afterRevision);
  assert.equal(view.corrections![0].afterRevision, view.projectRevision);
  assert.deepEqual(view.corrections![0].verification!.changedFiles, ["README.md"]);
  assert.equal(view.corrections![0].snapshots.length, 2);
  assert.match(await readFile(path.join(view.projectPath!, "README.md"), "utf8"), /is present/);
  assert.equal(JSON.stringify({ run: view.run, revisions: view.revisions, cycles: view.cycles, improvements: view.improvements }), original);
  assert.deepEqual(f.raw.calls.slice(calls).map((call) => call.role), ["documentation-correction"], "no rebuild or specialist re-review");
  assert.equal(f.guidance.list().length, 0);
  assert.equal(evidenceBinding(view.run!.reviews[0].projectRevision, view.projectRevision), "historical: source has changed");
  const restored = new SessionStore(f.store.directory).get(view.id);
  assert.equal(restored.corrections![0].verification!.projectRevision, view.projectRevision);
});
test("documentation correction rejects forbidden files and stale source, and records failed partial work honestly", async (t) => {
  const f = await prepared(t);
  let view = await build(f);
  const action = { type: "correct_documentation", executionConsent: true, expectedRevision: view.projectRevision,
    objective: "Fix the README", files: ["README.md"] };
  for (const file of ["package.json", "server.cjs", "AGENTS.md", "docs/AGENTS.md", "docs/SKILL.md", "docs/CLAUDE.md",
    "docs/GEMINI.md", "docs/FACTORY.md", "docs/reviewer.agent.md", "docs/custom.instructions.md", "docs/agents/reviewer.md",
    "docs/../README.md", "docs/.github/copilot-instructions.md"]) {
    await assert.rejects(f.sessions.action(view.id, { ...action, files: [file] }), /documentation|Invalid|Choose/i);
  }
  await assert.rejects(f.sessions.action(view.id, { ...action, files: ["docs/missing.md"] }), /existing documentation/);
  await writeFile(path.join(view.projectPath!, "README.md"), "A manual change.\n");
  await assert.rejects(f.sessions.action(view.id, action), /Project changed/);
  assert.equal((await f.sessions.view(view.id)).corrections, undefined);
  view = await f.sessions.view(view.id);
  const manifest = await readFile(path.join(view.projectPath!, "package.json"), "utf8");
  f.raw.documentation = async (request) => {
    await projectWrite(request, "README.md", "Partial documentation correction.\n");
    await assert.rejects(Promise.resolve().then(() => projectWrite(request, "package.json", "{}")), /Not an authorized/);
    return { summary: "This ignored violation must not become a successful correction." };
  };
  await f.sessions.action(view.id, { ...action, expectedRevision: view.projectRevision });
  view = await correctionStopped(f);
  assert.equal(view.corrections![0].status, "failed");
  assert.match(view.corrections![0].error!, /Not an authorized/);
  assert.equal(view.corrections![0].verification, undefined);
  assert.equal(view.corrections![0].afterRevision, view.projectRevision);
  assert.equal(await readFile(path.join(view.projectPath!, "package.json"), "utf8"), manifest);
  assert.equal(await readFile(path.join(view.projectPath!, "README.md"), "utf8"), "Partial documentation correction.\n");
  assert.equal(view.run!.status, "completed", "the original completed run is not rewritten as a new validation outcome");
});
test("cancelled documentation corrections retain partial changes and revoke late worker writes", async (t) => {
  const f = await prepared(t);
  let view = await build(f);
  let entered!: () => void, release!: () => void, ended!: () => void;
  const started = new Promise<void>((resolve) => { entered = resolve; });
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const finished = new Promise<void>((resolve) => { ended = resolve; });
  t.after(() => release());
  f.raw.documentation = async (request) => {
    await projectWrite(request, "README.md", "A partial correction before cancellation.\n");
    entered();
    await gate;
    try {
      await assert.rejects(Promise.resolve().then(() => projectWrite(request, "README.md", "A forbidden late overwrite")), /abort|ended/i);
      return { summary: "Late result" };
    } finally { ended(); }
  };
  await f.sessions.action(view.id, { type: "correct_documentation", executionConsent: true, expectedRevision: view.projectRevision,
    objective: "Fix the lockfile statement", files: ["README.md"] });
  await started;
  view = await f.sessions.view(view.id);
  await f.sessions.cancelOperation(view.id, { expectedVersion: view.bridgeVersion, operation: "documentation-correction" });
  view = await correctionStopped(f);
  assert.equal(view.corrections![0].status, "cancelled");
  assert.equal(view.corrections![0].verification, undefined);
  assert.equal(view.corrections![0].afterRevision, view.projectRevision);
  release();
  await finished;
  assert.equal(await readFile(path.join(view.projectPath!, "README.md"), "utf8"), "A partial correction before cancellation.\n");
  const saved = f.store.get(view.id);
  saved.corrections![0].status = "running";
  saved.operation = "documentation-correction";
  f.store.save(saved);
  const restored = new SessionStore(f.store.directory).get(view.id);
  assert.equal(restored.corrections![0].status, "interrupted");
  assert.equal(restored.corrections![0].verification, undefined);
});
test("a concurrent source edit fails a documentation correction without overwriting the manual change", async (t) => {
  const f = await prepared(t);
  let view = await build(f);
  f.raw.documentation = async (request) => {
    await projectWrite(request, "README.md", "An authorized partial correction.\n");
    await writeFile(path.join(view.projectPath!, "server.cjs"), "A concurrent editor's source change.\n");
    return { summary: "A stale result cannot verify mixed source." };
  };
  await f.sessions.action(view.id, { type: "correct_documentation", executionConsent: true, expectedRevision: view.projectRevision,
    objective: "Fix the README only.", files: ["README.md"] });
  view = await correctionStopped(f);
  assert.equal(view.corrections![0].status, "failed");
  assert.match(view.corrections![0].error!, /source conflict/i);
  assert.equal(view.corrections![0].verification, undefined);
  assert.equal(await readFile(path.join(view.projectPath!, "server.cjs"), "utf8"), "A concurrent editor's source change.\n");
});
test("shutdown remains unconfirmed if the agreed endpoint still responds, without killing another server", async (t) => {
  const f = await prepared(t);
  let view = await build(f);
  view = await f.sessions.action(view.id, { type: "inspect_run" });
  view = await f.sessions.action(view.id, { type: "start_project", executionConsent: true, expectedRevision: view.projectRevision });
  const deadline = Date.now() + 15000;
  while (!/READY:\d+/.test(view.application.output) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    view = await f.sessions.view(view.id);
  }
  const managedPort = /READY:(\d+)/.exec(view.application.output)?.[1];
  assert.ok(managedPort, "The managed fixture must serve before testing shutdown.");
  const other = createHttpServer((_request, response) => response.end("independent test server"));
  await new Promise<void>((resolve) => other.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise<void>((resolve) => { other.closeAllConnections(); other.close(() => resolve()); }));
  const address = other.address();
  assert.ok(address && typeof address !== "string");
  const url = `http://127.0.0.1:${address.port}`;
  await f.sessions.action(view.id, { type: "verify_readiness", url, expectedStatus: 200 });
  await assert.rejects(f.sessions.action(view.id, { type: "stop_project" }), /not confirmed unavailable/);
  view = await f.sessions.view(view.id);
  assert.equal(view.application.status, "stop_unconfirmed");
  assert.equal(view.runtimeEvidence!.at(-1)!.processExited, true);
  assert.equal(view.runtimeEvidence!.at(-1)!.outcome, "unconfirmed");
  assert.equal(view.runtimeEvidence!.at(-1)!.endpointUnavailable, false);
  await assert.rejects(fetch(`http://127.0.0.1:${managedPort}`, { signal: AbortSignal.timeout(1000) }));
  assert.equal(await (await fetch(url)).text(), "independent test server");
  await assert.rejects(f.sessions.action(view.id, { type: "start_project", executionConsent: true, expectedRevision: view.projectRevision }), /Stop the project/);
  const evidence = JSON.stringify(view.runtimeEvidence);
  other.closeAllConnections();
  await new Promise<void>((resolve) => other.close(() => resolve()));
  view = await f.sessions.action(view.id, { type: "acknowledge_project_stopped" });
  assert.equal(view.application.status, "stopped");
  assert.equal(JSON.stringify(view.runtimeEvidence), evidence, "human attestation does not overwrite unconfirmed factory evidence");
  assert.match(view.messages.at(-1)!.text, /Confirmed.*externally/);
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
