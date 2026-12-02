import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ElicitRequestSchema, type ElicitRequest, type ElicitResult } from "@modelcontextprotocol/sdk/types.js";
import { setTimeout as delay } from "node:timers/promises";
import { createFactoryMcp } from "../../scripts/factory-mcp.js";
import { factoryMcpConfig, wavePlan } from "../../scripts/wave.js";
import { Store } from "../../src/server/store.js";
import { SessionStore } from "../../src/server/session-store.js";
import { Sessions } from "../../src/server/sessions.js";
import { Orchestrator } from "../../src/server/orchestrator.js";
import { FactoryGuidance, GuidedDriver } from "../../src/server/factory-guidance.js";
import { createApp, errorHandler } from "../../src/server/app.js";
import type { AgentDriver } from "../../src/server/agents.js";
import { sampleSpecification } from "../fixtures/spec-fixture.js";
import { confirmAction, recordExchange } from "../fixtures/session-helpers.js";

async function fixture(t: TestContext, options: {
  elicit?: (params: ElicitRequest["params"]) => ElicitResult | Promise<ElicitResult>;
  pauseImplementation?: boolean; pauseDocumentation?: boolean;
} = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), "devr-bridge-"));
  const roles: string[] = [];
  const guidance = new FactoryGuidance(path.join(root, "guidance.json"));
  const raw: AgentDriver = {
    async execute(request) {
      roles.push(request.role);
      if (["implementation", "remediation"].includes(request.role)) {
        if (options.pauseImplementation) await new Promise((_, reject) => {
          if (request.signal.aborted) reject(request.signal.reason);
          else request.signal.addEventListener("abort", () => reject(request.signal.reason), { once: true });
        });
        const tool = request.tools.find((item) => item.name === "project_write")!;
        await tool.handler!({ path: "package.json", content: JSON.stringify({ scripts: { test: "node --test", build: "node --check service.cjs", start: "node service.cjs" } }) },
          { sessionId: "test", toolCallId: "test", toolName: "project_write", arguments: {} });
        await tool.handler!({ path: "service.cjs", content: "console.log('fixture');\n" },
          { sessionId: "test", toolCallId: "test", toolName: "project_write", arguments: {} });
        await tool.handler!({ path: "README.md", content: "Fixture documentation needs a correction.\n" },
          { sessionId: "test", toolCallId: "test", toolName: "project_write", arguments: {} });
        return request.schema.parse({ summary: "Implemented fixture", runInstructions: "npm start" });
      }
      if (request.role === "documentation-correction") {
        if (options.pauseDocumentation) {
          await new Promise<void>((resolve) => request.signal.addEventListener("abort", () => resolve(), { once: true }));
          return request.schema.parse({ summary: "Late cancelled correction result" });
        }
        await request.tools.find((item) => item.name === "project_write")!.handler!({ path: "README.md", content: "Corrected fixture documentation.\n" },
          { sessionId: "test", toolCallId: "test", toolName: "project_write", arguments: {} });
        return request.schema.parse({ summary: "Corrected only the approved README." });
      }
      assert.ok(["security", "performance", "correctness", "maintainability"].includes(request.role),
        "Conversational architecture and kaizen must not invoke separate SDK agents");
      return request.schema.parse({ summary: "Fixture source inspected", findings: [] });
    },
    async close() {},
  };
  const driver = new GuidedDriver(raw, guidance);
  const manager = new Orchestrator(new Store(path.join(root, "runs")), driver, path.join(root, "projects"), async () => ({ exitCode: 0, output: "Fixture checks" }));
  const sessions = new Sessions(new SessionStore(path.join(root, "sessions")), manager, driver, guidance);
  const view = await sessions.create({ title: "Conversation-first service" });
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const port = (probe.address() as AddressInfo).port;
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  const app = createApp(manager, port, sessions);
  app.use(errorHandler);
  const http = app.listen(port, "127.0.0.1");
  await new Promise<void>((resolve) => http.once("listening", resolve));
  t.after(async () => {
    await sessions.close(); await manager.close();
    await new Promise<void>((resolve) => http.close(() => resolve()));
    await rm(root, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${port}`;
  const mcp = createFactoryMcp(base, view.id);
  const [serverTransport, clientTransport] = InMemoryTransport.createLinkedPair();
  await mcp.connect(serverTransport);
  const client = new Client({ name: "factory-test", version: "1.0.0" },
    options.elicit ? { capabilities: { elicitation: { form: {} } } } : undefined);
  if (options.elicit) client.setRequestHandler(ElicitRequestSchema, (request) => options.elicit!(request.params));
  await client.connect(clientTransport);
  t.after(async () => { await client.close(); await mcp.close(); });
  async function tool(name: string, args: Record<string, unknown> = {}) {
    const response = await client.callTool({ name, arguments: args });
    const text = (response.content as { type: string; text?: string }[]).find((item) => item.type === "text")?.text ?? "";
    if (response.isError) throw new Error(text);
    return JSON.parse(text);
  }
  const state = () => sessions.bridge(view.id);
  const confirm = async (id: string, approve = true) => {
    if (options.elicit && approve) {
      await tool("factory_confirm_action", { requestId: id });
      return sessions.view(view.id);
    }
    const response = await fetch(`${base}/api/sessions/${view.id}/bridge-requests/${id}/decision`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(approve ? { decision: "approve", confirm: true } : { decision: "reject" }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    return result;
  };
  return { root, view, sessions, manager, roles, guidance, base, client, tool, state, confirm };
}
test("native MCP confirmations drive consultation, specification, gated buildout and collaborative kaizen", async (t) => {
  const f = await fixture(t, { elicit: () => ({ action: "accept", content: { choice: "approve", authorize: true } }) });
  const tools = await f.client.listTools();
  assert.ok(tools.tools.some((tool) => tool.name === "factory_request_action"));
  assert.ok(!tools.tools.some((tool) => /execute|approve_action/.test(tool.name)));
  let live = await f.tool("factory_session");
  assert.equal(live.stage, "consultation");
  const guide = await f.tool("factory_architecture_guide");
  assert.match(guide.instructions, /CANONICAL SKILL PROCEDURES/);
  assert.deepEqual(guide.sourceIds, ["D1"]);
  let result = await f.tool("factory_record_exchange", {
    expectedVersion: live.version, userMessage: "Build a small validated greeting API.",
    assistantMessage: "We will use a stateless Node service; no database.", consultation: "Build a small validated greeting API. No database.",
  });
  assert.equal((await f.sessions.view(f.view.id)).notes, "Build a small validated greeting API. No database.");
  result = await f.tool("factory_begin_specification", { expectedVersion: result.version });
  assert.equal(result.stage, "generation");
  result = await f.tool("factory_publish_specification", { expectedVersion: result.version, specification: sampleSpecification() });
  assert.equal(result.stage, "architecture_review");
  assert.equal(f.roles.length, 0);
  await f.tool("factory_request_action", { expectedVersion: result.version, reason: "Please review revision 1.", action: { type: "approve_spec", revision: 1 } });
  let state = await f.state();
  let request = state.session.copilot!.requests.at(-1)!;
  assert.equal(state.session.revisions[0].approvedAt, undefined);
  assert.equal(state.session.projectPath, undefined);
  await f.confirm(request.id);
  live = await f.tool("factory_session");
  assert.ok(live.specification.approvedAt);
  await f.tool("factory_request_action", {
    expectedVersion: live.version, reason: "Implement the agreed spec in manual mode.",
    action: { type: "build", mode: "manual", maxRounds: 1, maxMinutes: 2, objective: "Implement the approved API" },
  });
  state = await f.state();
  request = state.session.copilot!.requests.at(-1)!;
  assert.equal(f.roles.length, 0, "requesting buildout must not execute it");
  const built = await f.confirm(request.id);
  await f.manager.wait(built.run.id);
  live = await f.tool("factory_session");
  assert.equal(live.build.status, "completed");
  assert.equal(live.cycle.assessment, undefined);
  assert.equal(live.stage, "workbench_review");
  assert.equal(Object.keys(live.build.reviews[0].reports).length, 4);
  const evidence = await f.tool("factory_run_evidence");
  assert.equal(evidence.id, live.build.id);
  await f.tool("factory_request_action", { expectedVersion: live.version, reason: "The human wants to exercise the app.", action: { type: "inspect_run" } });
  state = await f.state();
  await f.confirm(state.session.copilot!.requests.at(-1)!.id);
  live = await f.tool("factory_session");
  await f.tool("factory_request_action", { expectedVersion: live.version, reason: "Record the human-supplied fixture observation.", action: {
    type: "assess", commands: "Fixture-only external execution attestation", observations: "A human supplied this simulated observation for the deterministic test.", outcome: "changes_requested",
  } });
  state = await f.state();
  assert.equal(state.session.cycles[0].assessment, undefined, "a proposal must not attest execution for the human");
  await f.confirm(state.session.copilot!.requests.at(-1)!.id);
  live = await f.tool("factory_session");
  await assert.rejects(f.tool("factory_publish_improvement", { expectedVersion: live.version,
    proposal: { title: "Premature lesson", evidence: "None", lesson: "Skipped discussion", guidance: "Should not be adopted", target: "factory" } }), /Discuss/);
  result = await f.tool("factory_record_exchange", { expectedVersion: live.version, userMessage: "Why did we omit negative cases?",
    assistantMessage: "The criteria were success-only. A reusable check may help; compare against next cycle evidence." });
  result = await f.tool("factory_publish_improvement", { expectedVersion: result.version,
    proposal: { title: "Failure-path criteria", evidence: "Human observation from cycle 1", lesson: "Success-only criteria miss failures",
      guidance: "Ask for relevant rejection criteria and evaluate future review findings.", target: "factory" } });
  live = await f.tool("factory_session");
  assert.equal(f.guidance.list().length, 0);
  await f.tool("factory_request_action", { expectedVersion: live.version, reason: "The human wants to adopt this reusable lesson.",
    action: { type: "adopt_improvement", proposalId: live.improvements[0].id } });
  state = await f.state();
  await f.confirm(state.session.copilot!.requests.at(-1)!.id);
  assert.equal(f.guidance.list().length, 1);
  assert.equal(f.roles.some((role) => role.startsWith("session-") || role.startsWith("kaizen-")), false);
});
test("bridge writes are version-pinned and explicit approval cannot be fabricated or rebound to changed source", async (t) => {
  const f = await fixture(t);
  let state = await f.state();
  const old = state.version;
  for (const action of [
    { type: "build", mode: "manual", maxRounds: 0, maxMinutes: 2, objective: "Bypass proposal", executionConsent: true },
    { type: "approve_request", requestId: "invented" },
  ]) {
    const response = await fetch(`${f.base}/api/sessions/${f.view.id}/bridge`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "request", expectedVersion: old, reason: "Invalid caller-supplied authority", action }),
    });
    assert.equal(response.status, 400);
  }
  assert.equal((await f.sessions.view(f.view.id)).copilot!.requests.length, 0);
  await f.tool("factory_record_exchange", { expectedVersion: old, userMessage: "A minimal service", assistantMessage: "Confirmed",
    consultation: "A minimal service" });
  await assert.rejects(f.tool("factory_publish_specification", { expectedVersion: old, specification: sampleSpecification() }), /Session changed/);
  state = await f.state();
  await f.tool("factory_publish_specification", { expectedVersion: state.version, specification: sampleSpecification() });
  state = await f.state();
  await f.tool("factory_request_action", { expectedVersion: state.version, reason: "Review this exact draft", action: { type: "approve_spec", revision: 1 } });
  let request = (await f.state()).session.copilot!.requests.at(-1)!;
  const invalid = await fetch(`${f.base}/api/sessions/${f.view.id}/bridge-requests/${request.id}/decision`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ decision: "approve", confirm: false }),
  });
  assert.equal(invalid.status, 400);
  assert.equal((await f.sessions.view(f.view.id)).revisions[0].approvedAt, undefined);
  await recordExchange(f.sessions, f.view.id, "Changed source design", "The draft must be revised.", "Changed source design");
  await assert.rejects(f.confirm(request.id), /Session changed/);
  assert.equal((await f.sessions.view(f.view.id)).revisions[0].approvedAt, undefined);
  state = await f.state();
  await f.tool("factory_publish_specification", { expectedVersion: state.version, specification: sampleSpecification() });
  await confirmAction(f.sessions, f.view.id, { type: "approve_spec", revision: 2 });
  const built = await confirmAction(f.sessions, f.view.id, { type: "build", executionConsent: true, mode: "manual", maxMinutes: 2, maxRounds: 0, objective: "Initial build" });
  await f.manager.wait(built.run!.id);
  await confirmAction(f.sessions, f.view.id, { type: "inspect_run" });
  state = await f.state();
  await f.tool("factory_request_action", { expectedVersion: state.version, reason: "Start the inspected source", action: { type: "start_project" } });
  request = (await f.state()).session.copilot!.requests.at(-1)!;
  await writeFile(path.join(built.projectPath!, "manual.cjs"), "console.log('manual change');");
  await assert.rejects(f.confirm(request.id), /Session changed/);
  assert.equal((await f.sessions.view(f.view.id)).application.status, "stopped");
  assert.equal((await f.sessions.view(f.view.id)).copilot!.requests.at(-1)!.status, "failed");
  state = await f.state();
  await f.tool("factory_request_action", { expectedVersion: state.version, reason: "Try a fresh inspected request", action: { type: "start_project" } });
  request = (await f.state()).session.copilot!.requests.at(-1)!;
  await f.confirm(request.id, false);
  assert.equal((await f.sessions.view(f.view.id)).copilot!.requests.at(-1)!.status, "rejected");
  assert.equal((await f.sessions.view(f.view.id)).application.status, "stopped");
});
test("Wave's generated MCP configuration starts an actual stdio bridge without a model", async (t) => {
  const f = await fixture(t);
  const config = factoryMcpConfig(f.view.id, f.base).mcpServers["miniFac-factory"];
  const transport = new StdioClientTransport({ command: config.command, args: config.args, cwd: config.cwd, stderr: "pipe" });
  const client = new Client({ name: "launcher-test", version: "1.0.0" });
  t.after(() => client.close());
  await client.connect(transport);
  const response = await client.callTool({ name: "factory_session", arguments: {} });
  assert.equal(response.isError, undefined);
  const live = JSON.parse((response.content as { text: string }[])[0].text);
  assert.equal(live.id, f.view.id);
  assert.equal(live.stage, "consultation");
  const args = wavePlan(f.view, f.base)[1].args;
  const text = args.includes("-EncodedCommand") ? Buffer.from(args[args.indexOf("-EncodedCommand") + 1], "base64").toString("utf16le") : args.join(" ");
  assert.match(text, /--additional-mcp-config/);
  assert.match(text, /\.json/);
  assert.match(text, /--interactive/);
  assert.deepEqual(f.roles, []);
  await assert.rejects(f.tool("factory_run_evidence", { runId: "11223344-1122-4122-8122-112233445566" }), /belonging/);
});

async function draftFor(f: Awaited<ReturnType<typeof fixture>>) {
  let live = await f.tool("factory_session");
  await f.tool("factory_record_exchange", { expectedVersion: live.version, userMessage: "A bounded greeting service",
    assistantMessage: "We will draft only.", consultation: "A bounded greeting service" });
  live = await f.tool("factory_session");
  await f.tool("factory_publish_specification", { expectedVersion: live.version, specification: sampleSpecification() });
  live = await f.tool("factory_session");
  await f.tool("factory_request_action", { expectedVersion: live.version, reason: "Review this exact draft", action: { type: "approve_spec", revision: 1 } });
  return (await f.state()).session.copilot!.requests.at(-1)!;
}

test("native defaults and an unchecked authorization box cannot approve the selected action", async (t) => {
  let answer: ElicitResult = { action: "accept", content: { choice: "pause" } };
  const prompts: ElicitRequest["params"][] = [];
  const f = await fixture(t, { elicit: (params) => {
    prompts.push(params);
    assert.ok(params.mode !== "url");
    const choice = params.requestedSchema.properties.choice;
    assert.equal(choice.default, "pause");
    if ("enum" in choice) assert.equal(choice.enum[0], "pause");
    if (params.requestedSchema.properties.authorize) assert.equal(params.requestedSchema.properties.authorize.default, false);
    return answer;
  } });
  const request = await draftFor(f);
  assert.equal((await f.tool("factory_workflow")).outcome, "pause");
  assert.match(prompts[0].message, /Suggested next step \(not preselected\)/);
  const contents: NonNullable<ElicitResult["content"]>[] = [{ choice: "approve" }, { choice: "approve", authorize: false }, { choice: "pause", authorize: true }];
  for (const content of contents) {
    answer = { action: "accept", content };
    assert.equal((await f.tool("factory_confirm_action", { requestId: request.id })).outcome, "pause");
    assert.equal((await f.state()).session.copilot!.requests.at(-1)!.status, "pending");
    assert.equal((await f.state()).session.revisions[0].approvedAt, undefined);
  }
  assert.match(prompts.at(-1)!.message, /Selected action \(not yet authorized\)/);
  answer = { action: "accept", content: { choice: "approve", authorize: true } };
  assert.equal((await f.tool("factory_confirm_action", { requestId: request.id })).outcome, "approved");
});
test("native workflow scopes and confirms a completed-run correction without rebuilding or refreshing old reviews", async (t) => {
  const answers: ElicitResult[] = [];
  const f = await fixture(t, { elicit: () => { assert.ok(answers.length); return answers.shift()!; } });
  const request = await draftFor(f);
  answers.push({ action: "accept", content: { choice: "approve", authorize: true } });
  await f.confirm(request.id);
  const started = await confirmAction(f.sessions, f.view.id, { type: "build", mode: "manual", maxRounds: 0, maxMinutes: 2,
    objective: "Build the approved fixture", executionConsent: true });
  await f.manager.wait(started.run!.id);
  const before = await f.sessions.view(f.view.id);
  const original = JSON.stringify(before.run);
  answers.push({ action: "accept", content: { choice: "correct_documentation" } },
    { action: "accept", content: { objective: "Correct only the fixture README.", files: "README.md" } },
    { action: "accept", content: { choice: "approve", authorize: false } });
  assert.equal((await f.tool("factory_workflow")).outcome, "pause");
  assert.ok(!f.roles.includes("documentation-correction"));
  const pending = (await f.state()).session.copilot!.requests.at(-1)!;
  assert.equal(pending.projectRevision, before.projectRevision);
  assert.deepEqual(pending.action, { type: "correct_documentation", objective: "Correct only the fixture README.", files: ["README.md"] });
  answers.push({ action: "accept", content: { choice: "approve", authorize: true } });
  assert.equal((await f.tool("factory_confirm_action", { requestId: pending.id })).outcome, "approved");
  for (let i = 0; i < 500 && f.sessions.busy; i++) await delay(10);
  const after = await f.tool("factory_session");
  assert.equal(after.corrections[0].status, "completed");
  assert.equal(JSON.stringify((await f.state()).session.run), original);
  assert.equal(after.build.reviews[0].binding, "historical: source has changed");
  assert.equal((await f.tool("factory_run_evidence")).checks.at(-1).binding, "historical: source has changed");
  assert.equal(f.roles.filter((role) => role === "implementation").length, 1);
  assert.equal(answers.length, 0);
});
test("native Run & Assess can authorize a fresh bounded continuation without reopening the contract", async (t) => {
  const answers: ElicitResult[] = [];
  const f = await fixture(t, { elicit: () => { assert.ok(answers.length); return answers.shift()!; } });
  const request = await draftFor(f);
  answers.push({ action: "accept", content: { choice: "approve", authorize: true } });
  await f.confirm(request.id);
  const started = await confirmAction(f.sessions, f.view.id, { type: "build", mode: "manual", maxRounds: 0, maxMinutes: 2,
    objective: "Build the approved fixture", executionConsent: true });
  await f.manager.wait(started.run!.id);
  const before = await confirmAction(f.sessions, f.view.id, { type: "inspect_run" });
  answers.push({ action: "accept", content: { choice: "build" } },
    { action: "accept", content: { objective: "Resolve review feedback against the approved contract.", mode: "manual", maxRounds: 1, maxMinutes: 4 } },
    { action: "accept", content: { choice: "pause" } });
  assert.equal((await f.tool("factory_workflow")).outcome, "pause");
  let state = await f.state();
  assert.equal(state.session.cycles[0].runIds.length, 1, "selecting continuation does not execute it");
  const pending = state.session.copilot!.requests.at(-1)!;
  assert.equal(pending.projectRevision, before.projectRevision);
  assert.equal(pending.action.type, "build");
  answers.push({ action: "accept", content: { choice: "approve", authorize: true } });
  await f.tool("factory_confirm_action", { requestId: pending.id });
  state = await f.state();
  assert.notEqual(state.session.run!.id, before.run!.id);
  await f.manager.wait(state.session.run!.id);
  state = await f.state();
  assert.equal(state.session.run!.status, "completed");
  assert.equal(state.session.run!.continuationOf, before.run!.id);
  assert.equal(state.session.projectPath, before.projectPath);
  assert.equal(state.session.revisions.length, 1);
  assert.equal(state.session.run!.maxRounds, 1);
  assert.equal(state.session.run!.execution!.maxMinutes, 4);
  assert.equal(state.session.cycles[0].assessment, undefined);
  assert.equal(answers.length, 0);
});

for (const response of [
  { action: "cancel" }, { action: "decline" },
  { action: "accept", content: { choice: "pause" } },
  { action: "accept", content: { choice: "ask" } },
  { action: "accept", content: { choice: "reject" } },
] as ElicitResult[]) {
  test(`native confirmation ${response.content?.choice ?? response.action} never grants permission`, async (t) => {
    const prompts: ElicitRequest["params"][] = [];
    const f = await fixture(t, { elicit: (params) => { prompts.push(params); return response; } });
    const request = await draftFor(f);
    const result = await f.tool("factory_confirm_action", { requestId: request.id });
    assert.ok(["pause", "ask", "rejected"].includes(result.outcome));
    const saved = await f.state();
    assert.equal(saved.session.revisions[0].approvedAt, undefined);
    assert.equal(saved.session.copilot!.requests[0].status, response.content?.choice === "reject" ? "rejected" : "pending");
    assert.equal(saved.session.run, undefined);
    assert.match(prompts[0].message, /Complete contract to review/);
    assert.match(prompts[0].message, new RegExp(request.basis));
    assert.deepEqual(f.roles, []);
  });
}
test("native confirmation fails closed without elicitation, with fabricated approval, or after state changes", async (t) => {
  const unsupported = await fixture(t);
  const pending = await draftFor(unsupported);
  await assert.rejects(unsupported.tool("factory_confirm_action", { requestId: pending.id }), /does not support native MCP elicitation/);
  await assert.rejects(unsupported.tool("factory_confirm_action", { requestId: pending.id, approved: true }), /approved|Unrecognized/i);
  let mutate = async () => {};
  const f = await fixture(t, { elicit: async () => {
    await mutate();
    return { action: "accept", content: { choice: "approve", authorize: true } };
  } });
  const request = await draftFor(f);
  mutate = async () => { await recordExchange(f.sessions, f.view.id, "Changed while the prompt was open", "The draft is now stale.", "Changed while the prompt was open"); };
  await assert.rejects(f.tool("factory_confirm_action", { requestId: request.id }), /Session changed/);
  const saved = await f.state();
  assert.equal(saved.session.revisions[0].approvedAt, undefined);
  assert.equal(saved.session.copilot!.requests[0].status, "failed");
});
test("expired requests remain rejectable and interrupting a confirmation cannot execute a late approval", async (t) => {
  let release!: (response: ElicitResult) => void;
  let shown!: () => void;
  const promptShown = new Promise<void>((resolve) => { shown = resolve; });
  let stale = false;
  const f = await fixture(t, { elicit: async (params) => {
    if (stale) {
      assert.match(params.message, /EXPIRED/);
      assert.ok(params.mode !== "url");
      assert.ok(!JSON.stringify(params.requestedSchema).includes('"approve"'));
      return { action: "accept", content: { choice: "reject" } };
    }
    shown();
    return new Promise<ElicitResult>((resolve) => { release = resolve; });
  } });
  const request = await draftFor(f);
  const controller = new AbortController();
  const waiting = f.client.callTool({ name: "factory_confirm_action", arguments: { requestId: request.id } }, undefined,
    { signal: controller.signal }).then(() => assert.fail("Interrupted confirmation returned approval"), (error) => error);
  await promptShown;
  controller.abort();
  await waiting;
  release({ action: "accept", content: { choice: "approve", authorize: true } });
  await delay(50);
  assert.equal((await f.state()).session.revisions[0].approvedAt, undefined);
  assert.equal((await f.state()).session.copilot!.requests[0].status, "pending");
  await recordExchange(f.sessions, f.view.id, "Changed after interruption", "The draft is now stale.", "Changed after interruption");
  stale = true;
  const rejected = await f.tool("factory_confirm_action", { requestId: request.id });
  assert.equal(rejected.outcome, "rejected");
  assert.equal((await f.state()).session.copilot!.requests[0].status, "rejected");
});
test("guided stage prompts collect human build limits and keep Ask separate from cancellation", async (t) => {
  const answers: ElicitResult[] = [];
  const f = await fixture(t, { pauseImplementation: true, elicit: () => {
    assert.ok(answers.length, "Unexpected extra prompt");
    return answers.shift()!;
  } });
  const request = await draftFor(f);
  answers.push({ action: "accept", content: { choice: "approve", authorize: true } });
  await f.tool("factory_confirm_action", { requestId: request.id });
  answers.push({ action: "accept", content: { choice: "build" } },
    { action: "accept", content: { objective: "Only the agreed greeting API", mode: "manual", maxRounds: 0, maxMinutes: 2 } },
    { action: "cancel" });
  const paused = await f.tool("factory_workflow", {});
  assert.equal(paused.outcome, "pause");
  assert.equal((await f.state()).session.run, undefined);
  const buildRequest = (await f.state()).session.copilot!.requests.at(-1)!;
  assert.deepEqual(buildRequest.action, { type: "build", objective: "Only the agreed greeting API", mode: "manual", maxRounds: 0, maxMinutes: 2 });
  answers.push({ action: "accept", content: { choice: "approve", authorize: true } });
  await f.tool("factory_confirm_action", { requestId: buildRequest.id });
  for (let i = 0; i < 100 && !f.roles.includes("implementation"); i++) await delay(10);
  assert.ok(f.roles.includes("implementation"));
  const before = await f.state();
  const ask = await f.tool("factory_workflow", { mode: "ask" });
  assert.equal(ask.outcome, "ask");
  assert.equal((await f.state()).version, before.version);
  await f.tool("factory_record_exchange", { expectedVersion: before.version, userMessage: "What is running?",
    assistantMessage: "The implementation worker is active; completion has not been reported." });
  assert.equal((await f.state()).session.run!.status, "implementing");
  answers.push({ action: "cancel" });
  await f.tool("factory_workflow", { mode: "cancel" });
  assert.equal((await f.state()).session.run!.status, "implementing", "dismissing a menu must not cancel work");
  answers.push({ action: "accept", content: { choice: "cancel_build" } }, { action: "accept", content: { choice: "approve", authorize: true } });
  await f.tool("factory_workflow", { mode: "cancel" });
  const after = await f.state();
  assert.equal(after.session.run!.status, "cancelled");
  assert.equal(after.session.cycles[0].assessment, undefined);
  assert.equal(after.session.revisions[0].number, 1);
  assert.equal(answers.length, 0);
});
test("native cancellation aborts the bounded documentation worker without accepting a late result", async (t) => {
  const f = await fixture(t, { pauseDocumentation: true, elicit: (params) => ({
    action: "accept", content: { choice: "requestedSchema" in params && "authorize" in params.requestedSchema.properties ? "approve" : "cancel_operation", authorize: true },
  }) });
  const request = await draftFor(f);
  await f.confirm(request.id);
  const built = await confirmAction(f.sessions, f.view.id, { type: "build", mode: "manual", maxRounds: 0, maxMinutes: 2, objective: "Build the approved fixture" });
  await f.manager.wait(built.run!.id);
  await confirmAction(f.sessions, f.view.id, { type: "correct_documentation", objective: "Correct only the README", files: ["README.md"] });
  for (let i = 0; i < 100 && !f.roles.includes("documentation-correction"); i++) await delay(10);
  assert.ok(f.roles.includes("documentation-correction"));
  await assert.rejects(f.sessions.cancelOperation(f.view.id, { expectedVersion: "outdated", operation: "documentation-correction" }), /Session changed/);
  const cancelled = await f.tool("factory_workflow", { mode: "cancel" });
  assert.equal(cancelled.outcome, "cancellation_requested");
  for (let i = 0; i < 500 && f.sessions.busy; i++) await delay(10);
  const saved = await f.state();
  assert.equal(saved.session.operation, undefined);
  assert.equal(saved.session.corrections![0].status, "cancelled");
  assert.equal(saved.session.corrections![0].verification, undefined);
  assert.equal(saved.session.revisions.length, 1);
  assert.equal(saved.session.run!.status, "completed");
  assert.ok(saved.session.messages.some((item) => item.text.includes("Requested cancellation")));
});
