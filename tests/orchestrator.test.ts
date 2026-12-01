import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { reviewers, type Review } from "../shared/types.js";
import type { AgentDriver, AgentRequest } from "../server/agents.js";
import { Store } from "../server/store.js";
import { Orchestrator } from "../server/orchestrator.js";
import { Workspace } from "../server/workspace.js";
import { samplePackage } from "./spec-fixture.js";

const architecture = {
  summary: "A focused web service",
  design: "Use Node.js and implement a bounded, validated JSON endpoint.",
  acceptanceCriteria: ["Invalid input returns 400"],
  risks: ["Memory is bounded"],
  questions: ["Who is the customer?"],
};
const finding = {
  severity: "high" as const,
  title: "Missing input validation",
  file: "service.ts",
  line: 1,
  evidence: "The request body is used without validation.",
  recommendation: "Validate the request and reject malformed input.",
};

class FakeDriver implements AgentDriver {
  calls: AgentRequest<unknown>[] = [];
  failReviewer = "";
  persistentFinding = false;
  initialFinding = false;
  noManifest = false;
  reviewOverride?: Review;
  onImplementation?: (request: AgentRequest<unknown>) => Promise<void>;

  async execute<T>(request: AgentRequest<T>): Promise<T> {
    this.calls.push(request as AgentRequest<unknown>);
    request.signal.throwIfAborted();
    if (request.role === "architecture") {
      assert.deepEqual(request.tools, []);
      return request.schema.parse(architecture);
    }
    if (request.role === "implementation" || request.role === "remediation") {
      if (this.onImplementation) await this.onImplementation(request as AgentRequest<unknown>);
      request.signal.throwIfAborted();
      assert.ok(request.tools.some((tool) => tool.name === "project_write"));
      const workspace = new Workspace(request.workspace);
      await workspace.write("service.ts", "export const service = () => 'ok';\n");
      if (!this.noManifest) {
        await workspace.write("package.json", JSON.stringify({ scripts: { test: "node --test", build: "node --check service.ts" } }));
      }
      return request.schema.parse({ summary: "Wrote the service", runInstructions: "npm run build" });
    }
    assert.deepEqual(request.tools.map((tool) => tool.name).sort(), ["project_list", "project_read"]);
    if (request.role === this.failReviewer) throw new Error("Reviewer unavailable");
    const fixed = this.calls.some((call) => call.role === "remediation");
    const report: Review = {
      summary: "Inspected the source",
      findings: request.role === "security" && (this.persistentFinding || this.initialFinding && !fixed) ? [finding] : [],
    };
    return request.schema.parse(request.role === "security" && this.reviewOverride ? this.reviewOverride : report);
  }
  async close() {}
}

async function fixture(t: TestContext) {
  const root = await mkdtemp(path.join(os.tmpdir(), "devr-test-"));
  const driver = new FakeDriver();
  const commands: string[] = [];
  let failChecks = false;
  const store = new Store(path.join(root, "runs"));
  const manager = new Orchestrator(store, driver, path.join(root, "projects"), async (_root, task, signal) => {
    signal.throwIfAborted();
    commands.push(task);
    return { exitCode: failChecks && task === "test" ? 1 : 0, output: task };
  });
  t.after(async () => { await manager.close(); await rm(root, { recursive: true, force: true }); });
  return { root, driver, commands, manager, store, setFailChecks: () => { failChecks = true; } };
}
const input = { brief: "Build a bounded JSON web service", model: "", maxRounds: 2 };
const approval = { design: architecture.design, notes: "Use the stated acceptance criteria", executionConsent: true as const };

test("architecture waits for explicit approval and writes no code or executes checks", async (t) => {
  const { manager, commands, driver, store } = await fixture(t);
  const run = manager.create(input);
  assert.throws(() => manager.approve(run.id, approval), /Another phase/);
  await manager.wait(run.id);
  assert.equal(run.status, "awaiting_approval");
  assert.deepEqual(await readdir(run.projectPath), []);
  assert.deepEqual(commands, []);
  assert.deepEqual(driver.calls.map((call) => call.role), ["architecture"]);
  assert.throws(() => manager.approve(run.id, { ...approval, executionConsent: false as unknown as true }), /consent/);
  assert.equal(store.get(run.id).status, "awaiting_approval");
});

test("approved design builds a separate project and completes only after all reviewers and checks", async (t) => {
  const { manager, commands, driver, store } = await fixture(t);
  const run = manager.create(input);
  await manager.wait(run.id);
  manager.approve(run.id, { ...approval, design: "An explicitly edited approved architecture." });
  await manager.wait(run.id);
  assert.equal(run.status, "completed");
  assert.equal(run.approvedDesign, "An explicitly edited approved architecture.");
  assert.deepEqual(commands, ["install", "test", "build"]);
  assert.deepEqual(Object.keys(run.reviews[0].reports).sort(), [...reviewers].sort());
  assert.match(driver.calls.find((call) => call.role === "implementation")!.prompt, /explicitly edited/);
  assert.equal(store.get(run.id).executionConsent, true);
});

test("project numbering starts at one and continues across handoff imports and restarts", async (t) => {
  const { manager, root, driver, store } = await fixture(t);
  const output = path.join(root, "projects");
  const first = manager.create(input);
  await manager.wait(first.id);
  assert.equal(first.projectPath, path.join(output, "project1"));
  const second = manager.importSpecifications(samplePackage(), { model: "", maxRounds: 0 });
  assert.equal(second.projectPath, path.join(output, "project2"));
  assert.deepEqual(await readdir(second.projectPath), []);
  manager.cancel(second.id);
  const restored = new Orchestrator(new Store(path.join(root, "runs")), driver, output);
  t.after(() => restored.close());
  const third = restored.importSpecifications(samplePackage(), { model: "", maxRounds: 0 });
  assert.equal(third.projectPath, path.join(output, "project3"));
  assert.equal(store.get(first.id).projectPath, first.projectPath);
  assert.deepEqual(await readdir(output), ["project1", "project2", "project3"]);
});

test("project allocation skips existing folders and files without touching their contents", async (t) => {
  const { manager, root } = await fixture(t);
  const output = path.join(root, "projects");
  await mkdir(path.join(output, "project3"), { recursive: true });
  await writeFile(path.join(output, "project3", "keep.txt"), "existing project");
  await writeFile(path.join(output, "project8"), "reserved by another user");
  await mkdir(path.join(output, "notes"));
  const run = manager.importSpecifications(samplePackage(), { model: "", maxRounds: 0 });
  assert.equal(run.projectPath, path.join(output, "project9"));
  assert.equal(await readFile(path.join(output, "project3", "keep.txt"), "utf8"), "existing project");
  assert.equal(await readFile(path.join(output, "project8"), "utf8"), "reserved by another user");
});

test("blocking findings cause remediation and a fresh complete review round", async (t) => {
  const { manager, driver, commands } = await fixture(t);
  driver.initialFinding = true;
  const run = manager.create(input);
  await manager.wait(run.id);
  manager.approve(run.id, approval);
  await manager.wait(run.id);
  assert.equal(run.status, "completed");
  assert.equal(run.round, 1);
  assert.equal(run.reviews.length, 2);
  assert.equal(run.reviews[0].reports.security?.findings.length, 1);
  assert.equal(run.reviews[1].reports.security?.findings.length, 0);
  assert.equal(driver.calls.filter((call) => call.role === "remediation").length, 1);
  assert.equal(commands.length, 6);
});

test("persistent findings exhaust the exact remediation bound without claiming success", async (t) => {
  const { manager, driver } = await fixture(t);
  driver.persistentFinding = true;
  const run = manager.create({ ...input, maxRounds: 1 });
  await manager.wait(run.id);
  manager.approve(run.id, approval);
  await manager.wait(run.id);
  assert.equal(run.status, "blocked");
  assert.equal(run.reviews.length, 2);
  assert.equal(driver.calls.filter((call) => call.role === "remediation").length, 1);
});

test("failed checks and missing manifests cannot complete even with clean reviews", async (t) => {
  for (const noManifest of [false, true]) {
    const { manager, driver, setFailChecks, commands } = await fixture(t);
    driver.noManifest = noManifest;
    setFailChecks();
    const run = manager.create({ ...input, maxRounds: 0 });
    await manager.wait(run.id);
    manager.approve(run.id, approval);
    await manager.wait(run.id);
    assert.equal(run.status, "blocked");
    assert.ok(run.checks.some((check) => check.exitCode !== 0));
    if (noManifest) assert.equal(commands.length, 0);
  }
});

test("a failed specialist cannot be treated as a clean review", async (t) => {
  const { manager, driver } = await fixture(t);
  driver.failReviewer = "security";
  const run = manager.create(input);
  await manager.wait(run.id);
  manager.approve(run.id, approval);
  await manager.wait(run.id);
  assert.equal(run.status, "failed");
  assert.match(run.error!, /Reviewer unavailable/);
  assert.equal(run.reviews[0].reports.security, undefined);
});

test("low-severity findings remain advisory while invalid evidence fails the review", async (t) => {
  for (const invalid of [false, true]) {
    const { manager, driver } = await fixture(t);
    driver.reviewOverride = {
      summary: "An advisory observation",
      findings: [{ ...finding, severity: "low", line: invalid ? 999 : 1 }],
    };
    const run = manager.create({ ...input, maxRounds: 0 });
    await manager.wait(run.id);
    manager.approve(run.id, approval);
    await manager.wait(run.id);
    assert.equal(run.status, invalid ? "failed" : "completed");
    if (invalid) assert.match(run.error!, /invalid source line/);
    else assert.equal(run.reviews[0].reports.security?.findings[0].severity, "low");
  }
});

test("cancellation aborts implementation and prevents checks, reviews, and late completion", async (t) => {
  const { manager, driver, commands } = await fixture(t);
  let entered!: () => void;
  const implementationStarted = new Promise<void>((resolve) => { entered = resolve; });
  driver.onImplementation = async (request) => {
    entered();
    await new Promise<void>((_resolve, reject) => {
      request.signal.addEventListener("abort", () => reject(request.signal.reason), { once: true });
    });
  };
  const run = manager.create(input);
  await manager.wait(run.id);
  manager.approve(run.id, approval);
  await implementationStarted;
  assert.throws(() => manager.create(input), /Another phase/);
  manager.cancel(run.id);
  await manager.wait(run.id);
  assert.equal(run.status, "cancelled");
  assert.deepEqual(commands, []);
  assert.equal(run.reviews.length, 0);
});

test("restarting preserves approval gates and marks active work interrupted", async (t) => {
  const { manager, root, store } = await fixture(t);
  const awaiting = manager.create(input);
  await manager.wait(awaiting.id);
  const active = { ...awaiting, id: "active-run", status: "reviewing" as const };
  store.save(active);
  const restored = new Store(path.join(root, "runs"));
  assert.equal(restored.get(awaiting.id).status, "awaiting_approval");
  assert.equal(restored.get("active-run").status, "interrupted");
});

test("wingman handoff skips architecture regeneration but still requires factory execution approval", async (t) => {
  const { manager, driver, commands } = await fixture(t);
  const run = manager.importSpecifications(samplePackage(), { model: "", maxRounds: 0 });
  assert.equal(run.status, "awaiting_approval");
  assert.equal(run.specification?.specification.tasks[0].id, "T1");
  assert.equal(driver.calls.length, 0);
  assert.equal(commands.length, 0);
  assert.equal(run.executionConsent, undefined);
  manager.approve(run.id, { ...approval, design: run.architecture!.design });
  await manager.wait(run.id);
  assert.equal(run.status, "completed");
  assert.ok(!driver.calls.some((call) => call.role === "architecture"));
  assert.match(driver.calls.find((call) => call.role === "implementation")!.prompt, /T1/);
  assert.match(driver.calls.find((call) => call.role === "implementation")!.prompt, /ownedFiles/);
});
