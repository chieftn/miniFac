import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { chromium, type Locator } from "playwright";
import { createServer } from "vite";
import { setTimeout as delay } from "node:timers/promises";
import { sessionStages, stageNames, type SessionView } from "../../src/shared/sessions.js";
import { samplePackage } from "../fixtures/spec-fixture.js";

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
async function assertStageAlignment(nav: Locator) {
  const tiles = await nav.getByRole("button").evaluateAll((buttons) => buttons.map((button) => {
    const box = button.getBoundingClientRect();
    return {
      top: box.top, left: box.left, right: box.right,
      rows: Array.from(button.children, (child) => {
        const { top, bottom } = child.getBoundingClientRect();
        return { top: top - box.top, bottom: bottom - box.top };
      }),
    };
  }));
  assert.equal(tiles.length, 7);
  for (const tile of tiles) {
    assert.equal(tile.rows.length, 3, "every tile reserves number, title and status rows");
    for (let row = 1; row < tile.rows.length; row++) assert.ok(tile.rows[row].top >= tile.rows[row - 1].bottom, "stage rows do not overlap");
  }
  for (let row = 0; row < 3; row++) {
    const tops = tiles.map((tile) => tile.rows[row].top);
    assert.ok(Math.max(...tops) - Math.min(...tops) <= 1, "each row is top-aligned across every stage");
  }
  const titleBottom = Math.max(...tiles.map((tile) => tile.rows[1].bottom));
  assert.ok(tiles[0].rows[2].top - titleBottom <= 6, "secondary status follows the tallest title without excess reserved space");
  const bounds = (await nav.boundingBox())!;
  const lines = new Map<number, typeof tiles>();
  for (const tile of tiles) {
    const line = Math.round(tile.top);
    lines.set(line, [...(lines.get(line) ?? []), tile]);
    assert.ok(tile.left >= bounds.x - 1 && tile.right <= bounds.x + bounds.width + 1, "every stage fits inside the tracker");
  }
  for (const line of lines.values()) {
    const center = (line[0].left + line.at(-1)!.right) / 2;
    assert.ok(Math.abs(center - (bounds.x + bounds.width / 2)) <= 1, "every stage row, including a partial row, stays centered");
  }
  if (bounds.width < 400) assert.ok(lines.size > 1, "narrow trackers wrap instead of scrolling sideways");
  assert.equal(await nav.evaluate((element) => element.scrollWidth > element.clientWidth || element.scrollHeight > element.clientHeight), false);
}
test("the root route is the same read-only companion, not an editable factory workbench", async (t) => {
  const { page, base, errors } = await browserFixture(t);
  const requests: string[] = [];
  await page.route("**/api/**", (route) => {
    requests.push(route.request().method());
    return route.fulfill({ json: [] });
  });
  await page.goto(base);
  await page.getByRole("link", { name: /miniFac/ }).waitFor();
  assert.equal(await page.getByRole("banner").count(), 0);
  assert.equal(await page.title(), "miniFac | Session companion");
  await page.getByRole("heading", { name: "Your conversation leads", exact: true }).waitFor();
  assert.equal(await page.locator("form, textarea, input, select").count(), 0);
  assert.equal(await page.getByRole("button").count(), 0);
  assert.deepEqual(requests, []);
  await page.setViewportSize({ width: 360, height: 800 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.deepEqual(errors, []);
});
test("compact next-step guidance separates tool activity and exposes caveats through accessible popovers", async (t) => {
  const { page, base, errors } = await browserFixture(t);
  const view = session();
  view.copilot = { lastSeenAt: view.updatedAt, requests: [] };
  const writes: string[] = [];
  await page.route("**/api/**", (route) => {
    if (route.request().method() !== "GET") writes.push(route.request().method());
    return route.fulfill({ json: view });
  });
  await page.goto(`${base}/sessions?session=${view.id}`);
  const status = page.getByRole("region", { name: "Current status", exact: true });
  await status.getByRole("heading", { name: "What's next", exact: true }).waitFor();
  const activity = page.locator(".session-activity-row");
  assert.equal(await activity.locator("time").getAttribute("datetime"), view.updatedAt);
  assert.equal(await status.locator(".session-activity").count(), 0);
  for (const viewport of [{ width: 1280, height: 800 }, { width: 360, height: 800 }]) {
    await page.setViewportSize(viewport);
    await page.evaluate(() => window.scrollTo(0, 0));
    assert.ok((await status.boundingBox())!.height < 180, "next-step guidance stays compact");
    const help = status.getByRole("button", { name: "Continue in Copilot", exact: true });
    const guidance = page.getByRole("note", { name: "Continue in Copilot", exact: true });
    assert.equal(await guidance.isVisible(), false);
    await help.focus();
    await help.press("Enter");
    await guidance.waitFor();
    await guidance.getByText(/Dismissing a prompt does not approve an action or stop a worker/).waitFor();
    await page.keyboard.press("Escape");
    assert.equal(await guidance.isVisible(), false);
    assert.equal(await help.evaluate((element) => element === document.activeElement), true);
    const caveat = page.getByRole("note", { name: "About Copilot tool activity", exact: true });
    assert.equal(await caveat.isVisible(), false);
    await activity.getByRole("button", { name: "About Copilot tool activity", exact: true }).click();
    await caveat.getByText(/not proof of a live CLI connection/).waitFor();
    await caveat.getByText(/idle CLI is not guaranteed unsolicited notifications/).waitFor();
    await page.getByRole("heading", { name: view.title, exact: true }).click();
    assert.equal(await caveat.isVisible(), false);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  }
  assert.deepEqual(writes, []);
  assert.deepEqual(errors, []);
});
test("Align completion reports its iterations and reflects automatic Evaluate without accepting the result", async (t) => {
  const { page, base, errors } = await browserFixture(t);
  const view = session();
  view.stage = "workbench_review";
  view.projectRevision = "source-a";
  view.run = {
    id: "run", brief: "Fixture", model: "", maxRounds: 0, status: "reviewing", createdAt: view.createdAt,
    updatedAt: view.updatedAt, projectPath: "fixture", round: 0, events: [],
    checks: ["npm install --ignore-scripts", "npm run test", "npm run build"].map((command) =>
      ({ command, exitCode: 0, output: "Passed", round: 0, at: view.updatedAt, observer: "factory" as const, projectRevision: "source-a" })),
    reviews: [{ round: 0, observer: "agent", at: view.updatedAt, projectRevision: "source-a",
      reports: Object.fromEntries(["security", "performance", "correctness", "maintainability"].map((reviewer) =>
        [reviewer, { summary: "Inspected fixture", findings: [] }])) }],
  };
  const writes: string[] = [];
  await page.route("**/api/**", (route) => {
    if (route.request().method() !== "GET") writes.push(route.request().method());
    return route.fulfill({ json: view });
  });
  await page.goto(`${base}/sessions?session=${view.id}`);
  const status = page.getByRole("region", { name: "Current status", exact: true });
  await status.getByRole("heading", { name: "Work in progress", exact: true }).waitFor();
  assert.equal(await status.getByRole("heading", { name: "Ready for your evaluation", exact: true }).count(), 0);
  view.run.status = "completed";
  view.stage = "run_assess";
  await status.getByRole("heading", { name: "Ready for your evaluation", exact: true }).waitFor();
  assert.match((await status.textContent())!, /Align complete/);
  assert.match((await status.textContent())!, /all four specialist reviews reported no blocking findings/);
  assert.match((await status.textContent())!, /No human acceptance has been recorded/);
  assert.match((await status.textContent())!, /Implementation passes attempted: 1/);
  assert.match((await status.textContent())!, /0 blocking, 0 advisory/);
  assert.match((await status.textContent())!, /All recorded alignment issues are resolved/);
  const nav = page.getByRole("navigation", { name: "Seven-stage workflow" });
  await page.locator('nav [aria-current="step"]').filter({ hasText: "Evaluate" }).waitFor();
  assert.equal(await nav.getByRole("button", { name: /Align/ }).getAttribute("aria-current"), null);
  assert.equal(await nav.getByRole("button", { name: /Evaluate/ }).getAttribute("aria-current"), "step");
  await nav.getByRole("button", { name: /Frame/ }).click();
  await status.getByRole("heading", { name: "Ready for your evaluation", exact: true }).waitFor();
  view.projectRevision = "source-b";
  await status.getByRole("heading", { name: "Alignment evidence needs attention", exact: true }).waitFor();
  assert.doesNotMatch((await status.textContent())!, /Align complete/);
  view.run.status = "blocked";
  await status.getByRole("heading", { name: "Align needs your attention", exact: true }).waitFor();
  assert.match((await status.textContent())!, /not a successful handoff/);
  assert.equal(await page.locator("form, textarea, input, select").count(), 0);
  assert.equal(view.cycles[0].assessment, undefined);
  assert.deepEqual(writes, []);
  assert.deepEqual(errors, []);
});

test("the companion reports all stages and saved evidence without submitting or approving workflow actions", async (t) => {
  const { page, base, errors } = await browserFixture(t);
  const view = session();
  view.cycles[0].objective = view.title;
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
  assert.deepEqual(await nav.locator(".session-stage-title").allTextContents(),
    ["Frame", "Specify", "Review", "Build", "Align", "Evaluate", "Reflect"]);
  assert.equal(await nav.getByText("Inspect stage", { exact: true }).count(), 0);
  assert.equal(await nav.getByText("Current stage", { exact: true }).count(), 0);
  assert.equal(await nav.locator('[aria-current="step"]').count(), 1);
  assert.equal(await nav.getByRole("button", { name: /Frame/ }).getAttribute("aria-current"), "step");
  assert.equal(await nav.getByRole("button", { name: /Build/ }).getByText("Engine: not started", { exact: true }).count(), 1);
  assert.equal(await nav.getByRole("button", { name: /Evaluate/ }).getByText("Human: not assessed", { exact: true }).count(), 1);
  assert.equal(await page.locator(".session-heading").getByText(/Engine:|Human:/).count(), 0);
  assert.equal(await page.getByRole("banner").count(), 0);
  await page.locator(".session-heading").getByRole("link", { name: "miniFac", exact: true }).waitFor();
  assert.equal(await page.getByText(view.title, { exact: true }).count(), 1);
  await page.locator(".session-heading").getByText(`Cycle objective: ${view.title}`, { exact: true }).waitFor();
  assert.equal(await nav.evaluate((element) => element.previousElementSibling?.classList.contains("session-heading")), true);
  view.cycles[0].objective = "Validate requests";
  await page.locator(".session-heading").getByText("Cycle objective: Validate requests", { exact: true }).waitFor();
  await page.getByText("Build a bounded greeting service", { exact: true }).waitFor();
  assert.equal(await page.locator("form, textarea, input, select").count(), 0);
  assert.equal(await page.getByRole("button", { name: /approve|generate|save consultation|cancel build|start project|begin next cycle/i }).count(), 0);
  const pkg = samplePackage();
  view.revisions.push({ number: 1, at: view.createdAt, draft: { format: "devr-spec-draft", version: 1, sources: pkg.sources, specification: pkg.specification } });
  const stagePurposes = [/desired outcome/, /versioned specification/, /Your explicit approval/,
    /scope and limits/, /independent security/, /personally observed/, /spirit of kaizen/];
  assert.equal(await page.getByRole("region", { name: "Current status", exact: true }).locator(".session-stage-context").count(), 0);
  const context = page.getByRole("region", { name: "Session stage", exact: true }).locator(".session-stage-context");
  for (const [index, stage] of sessionStages.entries()) {
    view.stage = stage;
    await page.locator(`nav [aria-current="step"]`).filter({ hasText: stageNames[stage] }).waitFor();
    await page.getByRole("region", { name: "Session stage", exact: true }).getByRole("heading", { name: stageNames[stage], exact: true }).waitFor();
    assert.match((await context.textContent())!, stagePurposes[index]);
    if (stage === "consultation" || stage === "generation") assert.match((await context.textContent())!, /cycle.?s? objective/);
    assert.equal(await page.locator("form, textarea, input, select").count(), 0);
  }
  view.messages.push({ at: view.updatedAt, author: "human", text: "My actual prompt answer" },
    { at: view.updatedAt, author: "kaizen", text: "Discussed actual findings, not inferred acceptance." });
  view.improvements.push({ id: "proposal", at: view.updatedAt, cycle: 1, status: "proposed", target: "specification",
    title: "Boundary lesson", evidence: "Malformed-input result", lesson: "Specify rejection behavior", guidance: "Check rejection paths." });
  await page.getByRole("heading", { name: "Boundary lesson" }).waitFor();
  await page.getByText(/Session history · 2/).click();
  await page.getByText("My actual prompt answer", { exact: true }).waitFor();
  assert.equal(await page.locator(".session-messages").getByText("Reflect", { exact: true }).count(), 1);
  view.projectPath = "C:\\projects\\greeting";
  view.projectRevision = "revision-a";
  view.stage = "run_assess";
  view.application = { status: "interrupted", output: "A previously managed process needs inspection." };
  view.projectRevisionError = "Project is too large to inspect safely.";
  await page.getByRole("alert").getByText("Project is too large to inspect safely.", { exact: true }).waitFor();
  await page.getByText(/Application state is unknown after restart/).waitFor();
  const evaluate = page.getByRole("region", { name: "Session stage", exact: true });
  await evaluate.getByRole("heading", { name: "Your decision", exact: true }).waitFor();
  assert.equal(await evaluate.getByText("Accept result", { exact: true }).count(), 1);
  assert.equal(await evaluate.getByText("Request changes", { exact: true }).count(), 1);
  assert.match((await evaluate.textContent())!, /Both require your actual hands-on commands and observations/);
  assert.match((await evaluate.textContent())!, /Review both the automated findings and the actual product/);
  assert.match((await evaluate.textContent())!, /Factory-managed startup is optional/);
  const decision = (await evaluate.getByRole("heading", { name: "Your decision", exact: true }).boundingBox())!;
  const output = (await evaluate.getByLabel("Application output").boundingBox())!;
  assert.ok(decision.y < output.y, "the human decision is visible before potentially lengthy application logs");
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
test("the tracker places engine and human states in their stages without changing the inspected or current stage", async (t) => {
  const { page, base, errors } = await browserFixture(t);
  const view = session();
  view.stage = "buildout";
  view.run = { id: "run", brief: "Fixture", model: "", maxRounds: 0, status: "implementing",
    createdAt: view.createdAt, updatedAt: view.updatedAt, projectPath: "C:\\fixture",
    round: 0, events: [], checks: [], reviews: [] };
  const writes: string[] = [];
  await page.route("**/api/**", (route) => {
    if (route.request().method() !== "GET") writes.push(route.request().method());
    return route.fulfill({ json: view });
  });
  await page.goto(`${base}/sessions?session=${view.id}`);
  const nav = page.getByRole("navigation", { name: "Seven-stage workflow" });
  const buildout = nav.getByRole("button", { name: /Build/ });
  const review = nav.getByRole("button", { name: /Align/ });
  const assess = nav.getByRole("button", { name: /Evaluate/ });
  await buildout.getByText("Engine: implementing", { exact: true }).waitFor();
  const details = page.getByRole("region", { name: "Session stage", exact: true });
  const context = details.locator(".session-stage-context");
  await details.getByRole("heading", { name: "Build", exact: true }).waitFor();
  assert.match((await context.textContent())!, /scope and limits/);
  const status = page.getByRole("region", { name: "Current status", exact: true }).getByRole("status");
  const buildStatus = await status.textContent();
  await nav.getByRole("button", { name: /Frame/ }).click();
  assert.equal(await buildout.getAttribute("aria-current"), "step");
  assert.equal(await nav.getByRole("button", { name: /Frame/ }).getAttribute("aria-pressed"), "true");
  assert.equal(await buildout.getByText("Engine: implementing", { exact: true }).count(), 1);
  assert.match((await context.textContent())!, /desired outcome/, "stage explanation follows the inspected tab");
  assert.equal(await status.textContent(), buildStatus, "browsing another stage does not change the actual workflow guidance");
  view.run.status = "reviewing";
  view.stage = "workbench_review";
  await review.getByText("Engine: reviewing", { exact: true }).waitFor();
  assert.equal(await buildout.getByText(/^Engine:/).count(), 0);
  assert.equal(await review.getAttribute("aria-current"), "step");
  assert.equal(await assess.getByText("Human: not assessed", { exact: true }).count(), 1);
  view.run.status = "completed";
  view.stage = "run_assess";
  await review.getByText("Engine: completed", { exact: true }).waitFor();
  assert.equal(await assess.getByText("Human: not assessed", { exact: true }).count(), 1);
  view.stage = "kaizen";
  view.cycles[0].assessment = { at: view.updatedAt, outcome: "accepted", observations: "Observed the result",
    commands: "npm test", projectRevision: "source-a" };
  view.projectRevision = "source-a";
  await assess.getByText("Human: accepted", { exact: true }).waitFor();
  assert.equal(await nav.getByRole("button", { name: /Reflect/ }).getAttribute("aria-current"), "step");
  assert.equal(await review.getByText("Engine: completed", { exact: true }).count(), 1);
  view.cycles[0].assessment.outcome = "changes_requested";
  await assess.getByText("Human: changes requested", { exact: true }).waitFor();
  for (const viewport of [{ width: 1280, height: 800 }, { width: 700, height: 800 }, { width: 360, height: 800 }]) {
    await page.setViewportSize(viewport);
    await assertStageAlignment(nav);
  }
  assert.deepEqual(writes, []);
  assert.deepEqual(errors, []);
});
test("session identity and stage tracker stay pinned while detailed status and evidence scroll", async (t) => {
  const { page, base, errors } = await browserFixture(t);
  const view = session();
  view.notes = "Saved consultation evidence\n".repeat(100);
  await page.route("**/api/**", (route) => route.fulfill({ json: view }));
  await page.goto(`${base}/sessions?session=${view.id}`);
  const nav = page.getByRole("navigation", { name: "Seven-stage workflow" });
  await nav.waitFor();
  const anchor = page.locator(".session-anchor");
  const status = page.getByRole("region", { name: "Current status", exact: true });
  for (const viewport of [{ width: 1280, height: 800 }, { width: 360, height: 800 }]) {
    await page.setViewportSize(viewport);
    await nav.getByRole("button", { name: /Frame/ }).click();
    await page.evaluate(() => window.scrollTo(0, 0));
    await assertStageAlignment(nav);
    const before = (await status.boundingBox())!;
    await page.evaluate(() => window.scrollTo(0, 600));
    const pinned = (await anchor.boundingBox())!;
    assert.ok(Math.abs(pinned.y) <= 1, "session heading and tracker stay at the viewport top");
    assert.ok(viewport.height - pinned.height > 120, "pinned content leaves room for the main page");
    assert.ok((await status.boundingBox())!.y < before.y - 100, "detailed status scrolls instead of joining the pinned header");
    const title = (await page.getByRole("heading", { name: view.title, exact: true }).boundingBox())!;
    assert.ok(title.y >= 0 && title.y + title.height <= pinned.y + pinned.height);
    const brand = (await page.getByRole("link", { name: "miniFac", exact: true }).boundingBox())!;
    const sessionId = (await page.locator(".session-kicker").boundingBox())!;
    assert.ok(brand.y >= 0 && brand.y + brand.height <= pinned.y + pinned.height);
    assert.ok(brand.x + brand.width <= sessionId.x && Math.abs(brand.y - sessionId.y) < 6, "compact miniFac name sits beside the session ID");
    await nav.getByRole("button", { name: /Reflect/ }).click();
    assert.equal(await nav.getByRole("button", { name: /Reflect/ }).getAttribute("aria-pressed"), "true");
    assert.ok(Math.abs((await anchor.boundingBox())!.y) <= 1, "stage controls remain usable while pinned");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  }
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
