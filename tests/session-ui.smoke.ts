import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { createServer as createPortProbe, type AddressInfo } from "node:net";
import express from "express";
import { chromium, type Locator } from "playwright";
import { createServer } from "vite";
import type { AgentDriver } from "../server/agents.js";
import { createApp, errorHandler } from "../server/app.js";
import { FactoryGuidance, GuidedDriver } from "../server/factory-guidance.js";
import { Orchestrator } from "../server/orchestrator.js";
import { SessionStore } from "../server/session-store.js";
import { Sessions } from "../server/sessions.js";
import { Store } from "../server/store.js";
import type { BridgeCommand, BridgeState } from "../shared/bridge.js";
import type { SessionAction, SessionView } from "../shared/sessions.js";
import type { Run } from "../shared/types.js";
import { samplePackage } from "./spec-fixture.js";

test("session UI preserves drafts, gates host execution, and records human assessment before kaizen", async (t) => {
  const server = await createServer({ server: { host: "127.0.0.1", port: 0 }, logLevel: "error" });
  await server.listen();
  t.after(() => server.close());
  const address = server.httpServer!.address();
  assert.ok(address && typeof address !== "string");
  const browser = await chromium.launch({ headless: true, ...(process.platform === "win32" ? { channel: "msedge" } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const at = new Date().toISOString();
  const pkg = samplePackage();
  const view: SessionView = {
    id: "session-ui", title: "Customer service", model: "", notes: "Build a bounded JSON service",
    stage: "architecture_review", createdAt: at, updatedAt: at,
    revisions: [{ number: 1, at, draft: { format: "devr-spec-draft", version: 1, sources: pkg.sources, specification: pkg.specification } }],
    cycles: [{ number: 1, objective: "Validate customer requests", startedAt: at, runIds: [] }],
    messages: [{ at, author: "architect", text: "Draft is ready for human review." }],
    improvements: [], guidance: [], application: { status: "stopped", output: "" },
  };
  const actions: SessionAction[] = [];
  let polls = 0;
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/sessions") return route.fulfill({ json: [view] });
    if (url.pathname.endsWith("/files")) return route.fulfill({ json: url.searchParams.has("path") ? { content: "export const hello = 'world';" } : ["service.ts"] });
    if (url.pathname.endsWith("/context")) return route.fulfill({ json: { content: "Read-only session bridge" } });
    if (url.pathname.endsWith("/actions")) {
      const action = route.request().postDataJSON() as SessionAction;
      actions.push(action);
      switch (action.type) {
        case "approve_spec": view.revisions[0].approvedAt = at; view.cycles[0].specificationRevision = 1; break;
        case "build": {
          assert.equal(action.executionConsent, true);
          const run: Run = {
            id: "run-ui", brief: view.notes, model: "", maxRounds: action.maxRounds, status: "awaiting_remediation",
            round: 0, projectPath: "C:\\projects\\customer", createdAt: at, updatedAt: at,
            execution: { mode: action.mode, maxMinutes: action.maxMinutes, objective: action.objective },
            runInstructions: "Run npm start, then curl the /health endpoint.",
            events: [{ at, agent: "harness", message: "Paused for explicit remediation consent." }],
            checks: [{ at, command: "npm test", exitCode: 1, output: "Expected 400; received 200", round: 0 }],
            reviews: [{ round: 0, reports: { correctness: { summary: "Input validation needs repair.", findings: [{ severity: "high", title: "Missing input validation", file: "service.ts", line: 4, evidence: "Malformed requests are accepted.", recommendation: "Reject malformed requests." }] } } }],
          };
          view.run = run; view.projectPath = run.projectPath; view.projectRevision = "revision-a";
          view.cycles[0].runIds.push(run.id); view.stage = "workbench_review";
          break;
        }
        case "remediate":
          assert.equal(action.expectedRevision, "revision-a");
          view.run!.status = "completed"; view.projectRevision = "revision-b";
          break;
        case "inspect_run": view.stage = "run_assess"; break;
        case "start_project":
          assert.equal(action.expectedRevision, "revision-b");
          view.application = { status: "running", output: "stdout: listening on :3000\nstderr: fixture warning" };
          break;
        case "stop_project": view.application.status = "stopped"; break;
        case "acknowledge_project_stopped": view.application.status = "stopped"; break;
        case "assess":
          view.cycles[0].assessment = { at, observations: action.observations, commands: action.commands, outcome: action.outcome, projectRevision: "revision-b" };
          view.stage = "kaizen";
          break;
        case "discuss": view.messages.push({ at, author: "human", text: action.message }, { at, author: "kaizen", text: "Acknowledge the validation lesson before proposing guidance." }); break;
        case "draft_improvement": view.improvements.push({ id: "proposal-ui", at, cycle: 1, status: "proposed", target: "specification", title: "Validation lesson", evidence: "Failed malformed-input check", lesson: "Validate the boundary", guidance: "Specify rejection behavior." }); break;
        case "adopt_improvement": view.improvements[0].status = "adopted"; break;
        default: throw new Error(`Unexpected action ${action.type}`);
      }
    } else polls++;
    return route.fulfill({ json: structuredClone(view) });
  });
  await page.goto(`http://127.0.0.1:${address.port}/sessions?session=session-ui`);
  const stageNav = page.getByRole("navigation", { name: "Seven-stage workflow" });
  await stageNav.getByRole("button", { name: /Architecture review/ }).waitFor();
  assert.equal(await stageNav.getByRole("button").count(), 7);
  await page.getByLabel("Architecture feedback / answers to questions").fill("Keep my unsent clarification");
  const initialPolls = polls;
  await assertEventually(() => polls > initialPolls);
  assert.equal(await page.getByLabel("Architecture feedback / answers to questions").inputValue(), "Keep my unsent clarification");
  await page.getByRole("button", { name: "Approve specification revision 1", exact: true }).click();
  const build = page.getByRole("button", { name: "Approve & start build", exact: true });
  await build.waitFor();
  assert.equal(await build.isDisabled(), true);
  assert.deepEqual(actions.map((action) => action.type), ["approve_spec"]);
  assert.equal(await page.getByLabel("Execution mode").inputValue(), "manual");
  await page.getByLabel(/I authorize this build/).check();
  await build.click();
  await page.getByRole("heading", { name: /correctness · 1 findings/ }).waitFor();
  await page.getByText("Missing input validation", { exact: false }).waitFor();
  const repair = page.getByRole("button", { name: "Approve scoped remediation" });
  assert.equal(await repair.isDisabled(), true);
  await page.getByLabel("Remediation scope / selected finding instructions").fill("Fix validation in service.ts only");
  await page.getByLabel(/I approve executing remediation/).check();
  await repair.click();
  await page.getByText("Engine: completed", { exact: true }).waitFor();
  await page.getByText("Human: not assessed", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Continue to run & assess" }).click();
  const launch = page.getByRole("button", { name: "Approve & start project", exact: true });
  await launch.waitFor();
  assert.equal(await launch.isDisabled(), true);
  await page.getByLabel(/I separately authorize npm start/).check();
  await launch.click();
  await page.getByLabel("Application output").getByText(/stdout: listening/).waitFor();
  await page.getByRole("button", { name: "Stop project", exact: true }).click();
  await page.getByLabel("Executed commands (host or external shell)").fill("curl http://localhost:3000/health");
  await page.getByLabel("Observed results / responsiveness / limitations").fill("Observed HTTP 200 in external shell");
  await page.getByLabel("Human decision").selectOption("accepted");
  const assess = page.getByRole("button", { name: "Record assessment & enter kaizen" });
  assert.equal(await assess.isDisabled(), true);
  await page.getByLabel(/I attest these commands/).check();
  await assess.click();
  await page.getByLabel("Improvement proposal request").fill("Draft specification guidance");
  const draft = page.getByRole("button", { name: "Draft improvement proposal" });
  assert.equal(await draft.isDisabled(), true);
  await page.getByLabel("Kaizen discussion").fill("Discuss why boundary validation was omitted");
  await page.getByRole("button", { name: "Discuss with kaizen" }).click();
  await page.getByText("Acknowledge the validation lesson before proposing guidance.", { exact: true }).waitFor();
  await draft.click();
  await page.getByText("Approval accepts a lesson for the next specification negotiation. It does not change the current contract.", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Approve proposal: Validation lesson" }).click();
  await page.getByText("specification · adopted · cycle 1", { exact: true }).waitFor();
  assert.equal(view.revisions.length, 1, "adopting a lesson must not manufacture a new contract");
  await page.getByText("Code browser · 1 files", { exact: true }).click();
  await page.getByRole("button", { name: "service.ts", exact: true }).click();
  await page.getByLabel("Source content").getByText("export const hello = 'world';", { exact: true }).waitFor();
  view.stage = "run_assess";
  view.application.status = "interrupted";
  view.projectRevision = undefined;
  view.projectRevisionError = "Project is too large to inspect safely.";
  await page.reload();
  await page.getByRole("alert").getByText("Project is too large to inspect safely.", { exact: true }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Stop project", exact: true }).isDisabled(), true);
  await page.getByRole("button", { name: "I confirm I stopped the interrupted application externally" }).click();
  await page.getByLabel(/I separately authorize npm start/).check();
  assert.equal(await page.getByRole("button", { name: "Approve & start project", exact: true }).isDisabled(), true);
  await page.getByLabel("External application URL (optional, browser-only)").fill("http://localhost:3000");
  assert.equal(await page.getByRole("link", { name: "Open application in a new tab" }).getAttribute("href"), "http://localhost:3000/");
  await page.setViewportSize({ width: 360, height: 800 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.deepEqual(errors, []);
});

async function assertEventually(check: () => boolean) {
  const until = Date.now() + 5000;
  while (!check() && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(check(), true);
}

test("Copilot requests require exact UI consent, preserve bindings, and expire without fake connectivity", async (t) => {
  const server = await createServer({ server: { host: "127.0.0.1", port: 0 }, logLevel: "error" });
  await server.listen();
  t.after(() => server.close());
  const address = server.httpServer!.address();
  assert.ok(address && typeof address !== "string");
  const browser = await chromium.launch({ headless: true, ...(process.platform === "win32" ? { channel: "msedge" } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const at = "2026-01-01T12:00:00.000Z";
  const version = "a".repeat(64);
  const nextVersion = "b".repeat(64);
  const view: SessionView = {
    id: "bridge-ui", title: "Connected consultation", model: "", notes: "Bounded service",
    stage: "consultation", createdAt: at, updatedAt: at, revisions: [],
    cycles: [{ number: 1, objective: "Validate the contract", startedAt: at, runIds: [] }],
    messages: [], improvements: [], guidance: [], application: { status: "stopped", output: "" },
    bridgeVersion: version,
  };
  const decisions: { path: string; body: unknown }[] = [];
  let rejectApproval = false;
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/sessions") return route.fulfill({ json: [view] });
    if (url.pathname.endsWith("/decision")) {
      assert.equal(route.request().method(), "POST");
      const body = route.request().postDataJSON();
      decisions.push({ path: url.pathname, body });
      if (rejectApproval && body.decision === "approve") {
        view.bridgeVersion = nextVersion;
        return route.fulfill({ status: 409, json: { error: "Request expired on the server; ask Copilot to re-propose." } });
      }
      const request = view.copilot!.requests.find((item) => url.pathname.includes(`/${item.id}/`))!;
      request.status = body.decision === "approve" ? "approved" : "rejected";
      request.resolvedAt = at;
      return route.fulfill({ json: structuredClone(view) });
    }
    assert.equal(route.request().method(), "GET", "requests must never use the legacy actions endpoint");
    return route.fulfill({ json: structuredClone(view) });
  });
  await page.goto(`http://127.0.0.1:${address.port}/sessions?session=${view.id}`);
  const connection = page.getByRole("region", { name: "Work with Copilot" });
  await connection.getByText("Copilot has not connected", { exact: true }).waitFor();
  view.copilot = { lastSeenAt: at, requests: [{
    id: "request-build", at, basis: version, reason: "Implement only the agreed service boundary.",
    projectRevision: "source-revision-a", runId: "bound-run-a", status: "pending",
    action: { type: "build", mode: "manual", maxRounds: 1, maxMinutes: 5, objective: "Implement the bounded HTTP contract" },
  }] };
  view.messages.push({ at, author: "copilot", text: "Captured CLI consultation summary." });
  const panel = page.getByRole("region", { name: "Copilot action requests" });
  await panel.waitFor();
  await connection.getByText(/^Last Copilot tool activity/).waitFor();
  assert.equal(await connection.getByText("Copilot has not connected", { exact: true }).count(), 0);
  assert.equal(await connection.getByText(/actively connected|Copilot is connected/i).count(), 0);
  await page.getByText("Captured CLI consultation summary.", { exact: true }).waitFor();
  await panel.getByText(view.copilot.requests[0].reason, { exact: true }).waitFor();
  const structured = panel.locator("pre").nth(1);
  assert.deepEqual(JSON.parse((await structured.textContent())!), view.copilot.requests[0].action);
  assert.match((await panel.textContent())!, /source-revision-a/);
  assert.match((await panel.textContent())!, /bound-run-a/);
  assert.match((await panel.textContent())!, /Not a sandbox/);
  const approve = panel.getByRole("button", { name: "Approve Copilot request: build", exact: true });
  const consent = panel.getByLabel(/I approve this exact Copilot request/);
  assert.equal(await approve.isDisabled(), true);
  assert.deepEqual(decisions, []);
  await consent.check();
  assert.equal(await approve.isEnabled(), true);
  view.copilot.requests[0].id = "replacement-build";
  await panel.getByText(/Request replacement-build/).waitFor();
  assert.equal(await consent.isChecked(), false, "replacement requests cannot inherit consent");
  await consent.check();
  await approve.click();
  await panel.getByText(/Copilot request outcome: approved/).waitFor();
  assert.deepEqual(decisions, [{
    path: "/api/sessions/bridge-ui/bridge-requests/replacement-build/decision",
    body: { decision: "approve", confirm: true },
  }]);

  view.copilot.requests = [{ ...view.copilot.requests[0], id: "stale-build", status: "pending", basis: nextVersion }];
  await panel.getByText(/Expired request/).waitFor();
  assert.equal(await approve.isDisabled(), true);
  assert.equal(await consent.isDisabled(), true);
  await panel.getByRole("button", { name: "Reject Copilot request: build", exact: true }).click();
  await panel.getByText(/Copilot request outcome: rejected/).waitFor();
  assert.deepEqual(decisions.at(-1), {
    path: "/api/sessions/bridge-ui/bridge-requests/stale-build/decision", body: { decision: "reject" },
  });

  view.bridgeVersion = undefined;
  view.copilot.requests = [{ ...view.copilot.requests[0], id: "unversioned-build", status: "pending", basis: version }];
  await panel.getByText(/Session version unavailable/).waitFor();
  assert.equal(await approve.isDisabled(), true);
  view.bridgeVersion = version;
  await panel.getByText(/Session version unavailable/).waitFor({ state: "hidden" });
  await consent.check();
  view.copilot.requests[0].basis = nextVersion;
  await panel.getByText(/Expired request/).waitFor();
  view.copilot.requests[0].basis = version;
  await panel.getByText(/Expired request/).waitFor({ state: "hidden" });
  assert.equal(await consent.isChecked(), false, "a changed basis cannot inherit consent");
  await consent.check();
  rejectApproval = true;
  await approve.click();
  await page.getByRole("alert").getByText("Request expired on the server; ask Copilot to re-propose.", { exact: true }).waitFor();
  await panel.getByText(/Expired request/).waitFor();
  assert.equal(await approve.isDisabled(), true);
  assert.equal(view.copilot.requests[0].status, "pending");
  assert.equal(await page.getByText("Engine: not started", { exact: true }).count(), 1);
  await panel.getByRole("button", { name: "Reject Copilot request: build", exact: true }).click();
  await panel.getByText(/Copilot request outcome: rejected/).waitFor();
  view.copilot.requests[0].status = "failed";
  view.copilot.requests[0].error = "Bound source revision no longer exists.";
  await panel.getByText(/Copilot request outcome: failed/).waitFor();
  await panel.getByRole("alert").getByText("Bound source revision no longer exists.", { exact: true }).waitFor();
  await page.setViewportSize({ width: 360, height: 800 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.deepEqual(errors, []);
});

test("late session responses cannot replace a newly selected session", async (t) => {
  const server = await createServer({ server: { host: "127.0.0.1", port: 0 }, logLevel: "error" });
  await server.listen();
  t.after(() => server.close());
  const address = server.httpServer!.address();
  assert.ok(address && typeof address !== "string");
  const browser = await chromium.launch({ headless: true, ...(process.platform === "win32" ? { channel: "msedge" } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const at = new Date().toISOString();
  const session = (id: string, title: string): SessionView => ({
    id, title, notes: "", model: "", stage: "consultation", createdAt: at, updatedAt: at,
    revisions: [], cycles: [{ number: 1, objective: title, startedAt: at, runIds: [] }],
    messages: [], improvements: [], guidance: [], application: { status: "stopped", output: "" },
  });
  const slow = session("slow", "Slow session");
  const fast = session("fast", "Newly selected session");
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  let slowArrived = false;
  let slowFinished = false;
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/sessions") return route.fulfill({ json: [slow, fast] });
    if (url.pathname === "/api/sessions/slow") {
      slowArrived = true;
      await held;
      await route.fulfill({ json: slow });
      slowFinished = true;
      return;
    }
    return route.fulfill({ json: fast });
  });
  await page.goto(`http://127.0.0.1:${address.port}/sessions?session=slow`);
  await assertEventually(() => slowArrived);
  await page.getByLabel("Session", { exact: true }).selectOption("fast");
  await page.getByRole("heading", { name: fast.title, exact: true }).waitFor();
  await page.getByLabel("Consultation notes / whiteboard text", { exact: true }).fill("Unsent notes for the new session");
  release();
  await assertEventually(() => slowFinished);
  assert.equal(await page.getByRole("heading", { name: slow.title, exact: true }).count(), 0);
  assert.equal(await page.getByLabel("Consultation notes / whiteboard text", { exact: true }).inputValue(), "Unsent notes for the new session");
  assert.ok(page.url().endsWith("/sessions?session=fast"));
});

test("real sessions API drives the UI through a next cycle and a tool-published bridge build", async (t) => {
  const root = path.resolve(`.session-ui-fixture-${randomUUID()}`);
  await mkdir(root);
  const calls: { role: string; instructions?: string }[] = [];
  const raw: AgentDriver = {
    async execute(request) {
      calls.push({ role: request.role, instructions: request.instructions });
      if (request.role === "session-architect") return request.schema.parse(samplePackage().specification);
      if (request.role === "kaizen-discussion") {
        return request.schema.parse({ reply: "Discuss the missing failure-path evidence before adopting a reusable lesson." });
      }
      if (request.role === "kaizen-proposal") {
        return request.schema.parse({
          title: "Verify rejection behavior", target: "factory", evidence: "The human assessment identified missing failure-path evidence.",
          lesson: "Exercise invalid input as well as successful requests.",
          guidance: "Require observable failure-path acceptance criteria and compare subsequent assessments with this cycle.",
        });
      }
      if (request.role === "implementation") {
        const tool = request.tools.find((item) => item.name === "project_write");
        assert.ok(tool?.handler);
        const write = (file: string, content: string) => tool.handler!({ path: file, content }, {
          sessionId: "session-ui", toolCallId: file, toolName: "project_write", arguments: {},
        });
        await write("package.json", JSON.stringify({ scripts: {
          test: "node --test", build: "node --check server.cjs", start: "node server.cjs",
        } }));
        await write("server.cjs", "module.exports = { greeting: 'hello' };\n");
        return request.schema.parse({ summary: "Deterministic fixture project", runInstructions: "npm start; inspect the documented health endpoint." });
      }
      return request.schema.parse({ summary: `Fixture ${request.role} review recorded no findings.`, findings: [] });
    },
    async close() {},
  };
  const guidance = new FactoryGuidance(path.join(root, "factory-guidance.json"));
  const driver = new GuidedDriver(raw, guidance);
  const manager = new Orchestrator(new Store(path.join(root, "runs")), driver, path.join(root, "projects"),
    async () => ({ exitCode: 0, output: "Deterministic fixture runner returned success; no real npm commands executed." }));
  const store = new SessionStore(path.join(root, "sessions"));
  const sessions = new Sessions(store, manager, driver, guidance);
  t.after(async () => {
    await sessions.close();
    await manager.close();
    await rm(root, { recursive: true, force: true });
  });
  const probe = createPortProbe();
  await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const port = (probe.address() as AddressInfo).port;
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  const app = createApp(manager, port, sessions);
  app.use(express.static(path.resolve("dist")));
  app.get("/sessions", (_request, response) => response.sendFile(path.resolve("dist", "index.html")));
  app.use(errorHandler);
  const server = app.listen(port, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const browser = await chromium.launch({ headless: true, ...(process.platform === "win32" ? { channel: "msedge" } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  async function action(type: SessionAction["type"], button: Locator): Promise<SessionView> {
    const [response] = await Promise.all([
      page.waitForResponse((response) => response.url().endsWith("/actions") && response.request().postDataJSON()?.type === type),
      button.click(),
    ]);
    assert.equal(response.ok(), true, await response.text());
    return response.json() as Promise<SessionView>;
  }
  await page.goto(`http://127.0.0.1:${port}/sessions`);
  await page.getByLabel("Session title", { exact: true }).fill("Real API engineering session");
  await page.getByLabel("Consultation notes / whiteboard text", { exact: true }).fill("Build a small validated greeting service with explicit rejection behavior.");
  const [createdResponse] = await Promise.all([
    page.waitForResponse((response) => new URL(response.url()).pathname === "/api/sessions" && response.request().method() === "POST"),
    page.getByRole("button", { name: "Create session", exact: true }).click(),
  ]);
  assert.equal(createdResponse.status(), 201);
  let view = await createdResponse.json() as SessionView;
  assert.equal(view.stage, "consultation");
  const id = view.id;
  await page.getByRole("navigation", { name: "Seven-stage workflow" }).getByRole("button", { name: /Generation/ }).click();
  view = await action("generate", page.getByRole("button", { name: "Generate specification", exact: true }));
  assert.equal(view.stage, "architecture_review");
  view = await action("approve_spec", page.getByRole("button", { name: "Approve specification revision 1", exact: true }));
  assert.ok(view.revisions[0].approvedAt);
  assert.equal(view.run, undefined);
  assert.equal(view.projectPath, undefined);
  assert.deepEqual(calls.map((call) => call.role), ["session-architect"]);
  const build = page.getByRole("button", { name: "Approve & start build", exact: true });
  await build.waitFor();
  assert.equal(await build.isDisabled(), true);
  assert.equal(await page.getByLabel("Execution mode").inputValue(), "manual");
  await page.getByLabel(/I authorize this build/).check();
  view = await action("build", build);
  assert.equal(view.run?.execution?.mode, "manual");
  await manager.wait(view.run!.id);
  view = await sessions.view(id);
  assert.equal(view.run?.status, "completed", view.run?.error || view.run?.stopReason);
  assert.equal(view.stage, "workbench_review");
  assert.equal(view.cycles[0].assessment, undefined);
  const projectPath = view.projectPath;
  await page.getByText("Engine: completed", { exact: true }).waitFor();
  await page.getByText("Human: not assessed", { exact: true }).waitFor();
  view = await action("inspect_run", page.getByRole("button", { name: "Continue to run & assess" }));
  assert.equal(view.stage, "run_assess");
  assert.equal(view.application.status, "stopped");
  await page.getByLabel("Executed commands (host or external shell)").fill("External-shell fixture attestation: curl.exe http://localhost:3000/health");
  await page.getByLabel("Observed results / responsiveness / limitations").fill("Deterministic human-observation fixture: success path accepted; failure-path evidence needs improvement. No application launched by this test.");
  await page.getByLabel("Human decision").selectOption("changes_requested");
  const assess = page.getByRole("button", { name: "Record assessment & enter kaizen" });
  assert.equal(await assess.isDisabled(), true);
  await page.getByLabel(/I attest these commands/).check();
  view = await action("assess", assess);
  assert.equal(view.stage, "kaizen");
  assert.equal(view.cycles[0].assessment?.outcome, "changes_requested");
  await page.getByLabel("Improvement proposal request").fill("Draft reusable failure-path verification guidance.");
  const draft = page.getByRole("button", { name: "Draft improvement proposal" });
  assert.equal(await draft.isDisabled(), true);
  await page.getByLabel("Kaizen discussion").fill("Discuss why failure-path evidence was absent and how later cycles should check it.");
  view = await action("discuss", page.getByRole("button", { name: "Discuss with kaizen" }));
  assert.equal(view.improvements.length, 0);
  assert.equal(view.messages.at(-1)?.author, "kaizen");
  view = await action("draft_improvement", draft);
  assert.equal(view.improvements[0].status, "proposed");
  assert.equal(guidance.list().length, 0);
  view = await action("adopt_improvement", page.getByRole("button", { name: "Approve proposal: Verify rejection behavior", exact: true }));
  assert.equal(view.improvements[0].status, "adopted");
  assert.equal(guidance.list().length, 1);
  assert.equal(new FactoryGuidance(path.join(root, "factory-guidance.json")).list().length, 1);
  await page.getByLabel("Next cycle objective").fill("Verify rejection behavior in the same project.");
  view = await action("next_cycle", page.getByRole("button", { name: "Begin next cycle", exact: true }));
  assert.equal(view.cycles.length, 2);
  assert.equal(view.stage, "architecture_review");
  assert.equal(view.projectPath, projectPath);
  assert.equal(view.revisions.at(-1)?.approvedAt, undefined);
  assert.ok(view.cycles[0].closedAt);
  assert.equal(view.cycles[0].runIds.length, 1);
  assert.deepEqual(view.cycles[1].runIds, []);
  await page.getByText("Cycles & run history (2)", { exact: true }).click();
  await page.getByText("Inspect historical run evidence", { exact: true }).click();
  await page.getByText("Evidence from this saved run; the current source may have changed since its reviews.", { exact: true }).waitFor();
  await page.getByText("Engine: completed", { exact: true }).waitFor();
  await page.getByRole("heading", { name: "Specification revision 2", exact: true }).waitFor();
  assert.equal(store.get(id).cycles.length, 2);
  await page.getByLabel("Architecture feedback / answers to questions").fill("Apply the adopted failure-path lesson without expanding scope.");
  await action("generate", page.getByRole("button", { name: "Revise specification", exact: true }));
  assert.match(calls.at(-1)?.instructions ?? "", /Human-approved factory guidance/);

  const createdBridge = await page.request.post(`http://127.0.0.1:${port}/api/sessions`, {
    data: { title: "Real tool-connected conversation", notes: "", model: "" },
  });
  assert.equal(createdBridge.status(), 201);
  const bridgeSession = await createdBridge.json() as SessionView;
  const bridgeEndpoint = `http://127.0.0.1:${port}/api/sessions/${bridgeSession.id}/bridge`;
  const bridgeResponse = await page.request.get(bridgeEndpoint);
  assert.equal(bridgeResponse.ok(), true);
  let state = await bridgeResponse.json() as BridgeState;
  await page.goto(`http://127.0.0.1:${port}/sessions?session=${bridgeSession.id}`);
  const consultation = page.getByLabel("Consultation notes / whiteboard text", { exact: true });
  await consultation.waitFor();
  async function publish(command: BridgeCommand) {
    const response = await page.request.post(bridgeEndpoint, { data: command });
    assert.equal(response.ok(), true, await response.text());
    state = await response.json() as BridgeState;
  }
  const architectCalls = calls.filter((call) => call.role === "session-architect").length;
  await publish({
    type: "exchange", expectedVersion: state.version,
    userMessage: "Draft a bounded greeting service from our conversation.",
    assistantMessage: "We agreed to validate greeting input and record failure-path evidence.",
    consultation: "Tool-reported agreement: build a bounded greeting service with input validation.",
  });
  await page.waitForFunction(() => (document.querySelector("#intake-notes") as HTMLTextAreaElement)?.value === "Tool-reported agreement: build a bounded greeting service with input validation.");
  await consultation.fill("My unsent consultation clarification");
  await publish({
    type: "exchange", expectedVersion: state.version,
    userMessage: "Record the failure-path requirement too.",
    assistantMessage: "The updated consultation summary now includes rejection behavior.",
    consultation: "Latest tool-reported agreement: validate greeting input and reject invalid requests.",
  });
  await page.getByText(/Consultation notes changed remotely/).waitFor();
  assert.equal(await consultation.inputValue(), "My unsent consultation clarification");
  await page.getByText("Latest saved consultation notes", { exact: true }).click();
  await page.getByText("Latest tool-reported agreement: validate greeting input and reject invalid requests.", { exact: true }).waitFor();
  await publish({ type: "specification", expectedVersion: state.version, specification: samplePackage().specification });
  assert.equal(calls.filter((call) => call.role === "session-architect").length, architectCalls,
    "publishing from the CLI conversation must not invoke a separate architect");
  await publish({
    type: "request", expectedVersion: state.version, action: { type: "approve_spec", revision: 1 },
    reason: "Confirm the exact greeting contract discussed in this CLI conversation.",
  });
  assert.equal(state.session.revisions[0].approvedAt, undefined);
  assert.equal(state.session.run, undefined);
  await page.goto(`http://127.0.0.1:${port}/sessions?session=${bridgeSession.id}`);
  const panel = page.getByRole("region", { name: "Copilot action requests" });
  await panel.getByRole("button", { name: "Approve Copilot request: approve_spec", exact: true }).waitFor();
  await page.getByText("We agreed to validate greeting input and record failure-path evidence.", { exact: true }).waitFor();
  await page.getByRole("region", { name: "Work with Copilot" }).getByText(/^Last Copilot tool activity/).waitFor();
  async function confirmBridge(type: "approve_spec" | "build") {
    const request = panel.getByRole("article", { name: `Copilot request: ${type}`, exact: true });
    const button = request.getByRole("button", { name: `Approve Copilot request: ${type}`, exact: true });
    assert.equal(await button.isDisabled(), true);
    await request.getByLabel(/I approve this exact Copilot request/).check();
    const [response] = await Promise.all([
      page.waitForResponse((response) => response.url().endsWith("/decision") && response.request().method() === "POST"),
      button.click(),
    ]);
    assert.deepEqual(response.request().postDataJSON(), { decision: "approve", confirm: true });
    assert.equal(response.ok(), true, await response.text());
    return response.json() as Promise<SessionView>;
  }
  view = await confirmBridge("approve_spec");
  assert.ok(view.revisions[0].approvedAt);
  assert.equal(view.run, undefined);
  state = await (await page.request.get(bridgeEndpoint)).json() as BridgeState;
  await publish({
    type: "request", expectedVersion: state.version, reason: "Build only the exact approved greeting contract with manual review.",
    action: { type: "build", mode: "manual", maxRounds: 0, maxMinutes: 5, objective: "Implement the agreed greeting boundary" },
  });
  assert.equal(state.session.run, undefined, "a tool request alone cannot start a run");
  await panel.getByRole("button", { name: "Approve Copilot request: build", exact: true }).waitFor();
  view = await confirmBridge("build");
  assert.equal(view.run?.execution?.mode, "manual");
  assert.equal(view.run?.execution?.maxMinutes, 5);
  await manager.wait(view.run!.id);
  await page.getByText("Engine: completed", { exact: true }).waitFor();
  await page.getByRole("heading", { name: "Workbench review", exact: true }).waitFor();
  await page.getByRole("heading", { name: /correctness · 0 findings/ }).waitFor();
  view = await sessions.view(bridgeSession.id);
  assert.equal(view.stage, "workbench_review");
  assert.equal(view.copilot?.requests.every((request) => request.status === "approved"), true);
  assert.ok(view.run?.checks.length);
  assert.equal(view.cycles[0].assessment, undefined, "engine completion cannot manufacture human acceptance");
  assert.deepEqual(errors, []);
});
