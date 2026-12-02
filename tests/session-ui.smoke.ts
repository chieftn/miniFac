import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { chromium } from "playwright";
import { createServer } from "vite";
import { setTimeout as delay } from "node:timers/promises";
import { sessionStages, type SessionView } from "../shared/sessions.js";
import { samplePackage } from "./spec-fixture.js";

async function browserFixture(t: TestContext) {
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
  return { page, errors, base: `http://127.0.0.1:${address.port}` };
}
function session(id = "session-ui", title = "CLI-guided project"): SessionView {
  const at = new Date().toISOString();
  return {
    id, title, notes: "Build a bounded greeting service", model: "", stage: "consultation", createdAt: at, updatedAt: at,
    revisions: [], cycles: [{ number: 1, objective: "Validate requests", startedAt: at, runIds: [] }],
    messages: [], improvements: [], guidance: [], application: { status: "stopped", output: "" },
  };
}
async function eventually(predicate: () => boolean) {
  for (let i = 0; i < 250; i++) { if (predicate()) return; await delay(20); }
  assert.fail("Expected condition was not observed.");
}
test("the root route is the same read-only companion, not an editable factory workbench", async (t) => {
  const { page, base, errors } = await browserFixture(t);
  const requests: string[] = [];
  await page.route("**/api/**", (route) => {
    requests.push(route.request().method());
    return route.fulfill({ json: [] });
  });
  await page.goto(base);
  await page.getByRole("heading", { name: "Your conversation leads", exact: true }).waitFor();
  assert.equal(await page.locator("form, textarea, input, select").count(), 0);
  assert.equal(await page.getByRole("button").count(), 0);
  assert.deepEqual(requests, []);
  await page.setViewportSize({ width: 360, height: 800 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.deepEqual(errors, []);
});
test("the companion reports all stages and saved evidence without submitting or approving workflow actions", async (t) => {
  const { page, base, errors } = await browserFixture(t);
  const view = session();
  const writes: string[] = [];
  let polls = 0;
  await page.route("**/api/**", async (route) => {
    if (route.request().method() !== "GET") writes.push(route.request().url());
    const url = new URL(route.request().url());
    if (url.pathname === "/api/sessions") return route.fulfill({ json: [view] });
    if (url.pathname.endsWith("/files")) return route.fulfill({ json: url.searchParams.has("path") ? { content: "export const hello = 'world';" } : ["service.ts"] });
    polls++;
    return route.fulfill({ json: structuredClone(view) });
  });
  await page.goto(`${base}/sessions?session=${view.id}`);
  const nav = page.getByRole("navigation", { name: "Seven-stage workflow" });
  await nav.waitFor();
  assert.equal(await nav.getByRole("button").count(), 7);
  await page.getByText("Build a bounded greeting service", { exact: true }).waitFor();
  assert.equal(await page.locator("form, textarea, input, select").count(), 0);
  assert.equal(await page.getByRole("button", { name: /approve|generate|save consultation|cancel build|start project|begin next cycle/i }).count(), 0);
  const pkg = samplePackage();
  view.revisions.push({ number: 1, at: view.createdAt, draft: { format: "devr-spec-draft", version: 1, sources: pkg.sources, specification: pkg.specification } });
  for (const stage of sessionStages.slice(1)) {
    view.stage = stage;
    await page.locator(`nav [aria-current="step"]`).filter({ hasText: stage === "run_assess" ? "Run & assess" : stage.replaceAll("_", " ") }).waitFor();
    assert.equal(await page.locator("form, textarea, input, select").count(), 0);
  }
  view.messages.push({ at: view.updatedAt, author: "human", text: "My actual prompt answer" },
    { at: view.updatedAt, author: "kaizen", text: "Discussed actual findings, not inferred acceptance." });
  view.improvements.push({ id: "proposal", at: view.updatedAt, cycle: 1, status: "proposed", target: "specification",
    title: "Boundary lesson", evidence: "Malformed-input result", lesson: "Specify rejection behavior", guidance: "Check rejection paths." });
  await page.getByRole("heading", { name: "Boundary lesson" }).waitFor();
  await page.getByText(/Session history · 2/).click();
  await page.getByText("My actual prompt answer", { exact: true }).waitFor();
  view.projectPath = "C:\\projects\\greeting";
  view.projectRevision = "revision-a";
  view.stage = "run_assess";
  view.application = { status: "interrupted", output: "A previously managed process needs inspection." };
  view.projectRevisionError = "Project is too large to inspect safely.";
  await page.getByRole("alert").getByText("Project is too large to inspect safely.", { exact: true }).waitFor();
  await page.getByText(/Application state is unknown after restart/).waitFor();
  await page.getByText("Code browser · 1 files", { exact: true }).click();
  await page.getByRole("button", { name: "service.ts", exact: true }).click();
  await page.getByLabel("Source content").getByText("export const hello = 'world';", { exact: true }).waitFor();
  view.copilot = { lastSeenAt: view.updatedAt, requests: [{ id: "request-ui", at: view.updatedAt, basis: "old-version", reason: "Inspect this intent",
    action: { type: "start_project" }, status: "pending" }] };
  view.bridgeVersion = "current-version";
  await page.getByText("Action requests & decisions (1)", { exact: true }).click();
  await page.getByText("Expired binding. Re-propose against current evidence in Copilot.", { exact: true }).waitFor();
  const previous = polls;
  await eventually(() => polls > previous);
  assert.deepEqual(writes, []);
  await page.setViewportSize({ width: 360, height: 800 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.deepEqual(errors, []);
});
test("late session responses cannot replace the bound session after browser navigation", async (t) => {
  const { page, base, errors } = await browserFixture(t);
  const slow = session("slow", "Slow session");
  const fast = session("fast", "Newly selected session");
  fast.notes = "Only the new session's saved inputs";
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  let arrived = false;
  let finished = false;
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/sessions") return route.fulfill({ json: [slow, fast] });
    if (url.pathname.endsWith("/slow")) {
      arrived = true; await held;
      await route.fulfill({ json: slow }); finished = true; return;
    }
    return route.fulfill({ json: fast });
  });
  await page.goto(`${base}/sessions?session=slow`);
  await eventually(() => arrived);
  await page.evaluate(() => {
    history.pushState(null, "", "/sessions?session=fast");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  await page.getByRole("heading", { name: fast.title, exact: true }).waitFor();
  release();
  await eventually(() => finished);
  assert.equal(await page.getByRole("heading", { name: slow.title, exact: true }).count(), 0);
  await page.getByText(fast.notes, { exact: true }).waitFor();
  assert.ok(page.url().endsWith("/sessions?session=fast"));
  assert.deepEqual(errors, []);
});
test("the companion separates historical and legacy evidence, documentation verification and human acceptance", async (t) => {
  const { page, base, errors } = await browserFixture(t);
  const view = session();
  const at = view.createdAt;
  view.stage = "run_assess";
  view.projectRevision = "new-source";
  view.cycles[0].assessment = { at, outcome: "accepted", observations: "Historical human observation",
    commands: "Historical human-supplied command", projectRevision: "old-source" };
  view.run = { id: "run", brief: "Fixture", model: "", maxRounds: 0, status: "completed", createdAt: at, updatedAt: at,
    projectPath: "C:\\fixture", round: 0, events: [],
    reviews: [{ round: 0, projectRevision: "old-source", observer: "agent", at,
      reports: { correctness: { summary: "Historical reviewer report", findings: [] } } }],
    checks: [
      { command: "npm run test", output: "Old command output", exitCode: 0, at, round: 0, projectRevision: "old-source", observer: "factory" },
      { command: "legacy command", output: "Legacy output", exitCode: 0, at, round: 0 },
    ] };
  view.corrections = [{ id: "correction", runId: "run", at, objective: "Fix the README", files: ["README.md"], status: "completed",
    beforeRevision: "old-source", afterRevision: "new-source", summary: "README corrected", snapshots: [],
    verification: { observer: "factory", at, projectRevision: "new-source", changedFiles: ["README.md"],
      details: "Only authorized documentation changed; no checks rerun." } }];
  view.runtimeEvidence = [{ id: "runtime", kind: "shutdown", observer: "factory", at, outcome: "unconfirmed",
    projectRevision: "old-source", details: "The endpoint still responded after process exit.", processExited: true, endpointUnavailable: false }];
  const writes: string[] = [];
  await page.route("**/api/**", (route) => {
    if (route.request().method() !== "GET") writes.push(route.request().method());
    return route.fulfill({ json: new URL(route.request().url()).pathname.endsWith("/files") ? [] : view });
  });
  await page.goto(`${base}/sessions?session=${view.id}`);
  await page.getByText(/Human attestation · historical: source has changed/).waitFor();
  await page.getByText("Specialist findings & executed checks", { exact: true }).click();
  await page.getByText("Agent review · historical: source has changed", { exact: true }).waitFor();
  await page.getByText(/unbound: source revision unknown/).waitFor();
  await page.getByText("Documentation corrections (1)", { exact: true }).click();
  await page.getByText("Agent-reported summary: README corrected", { exact: true }).waitFor();
  await page.getByText("Factory verification: Only authorized documentation changed; no checks rerun.", { exact: true }).waitFor();
  await page.getByText("Factory-observed runtime evidence (1)", { exact: true }).click();
  await page.getByRole("heading", { name: "shutdown · unconfirmed", exact: true }).waitFor();
  assert.equal(await page.locator("form, textarea, input, select").count(), 0);
  assert.deepEqual(writes, []);
  assert.deepEqual(errors, []);
});
