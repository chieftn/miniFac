import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { reviewers, type Review } from "../shared/types.js";
import type { AgentDriver, AgentRequest } from "../server/agents.js";
import { Store } from "../server/store.js";
import { Orchestrator } from "../server/orchestrator.js";
import { samplePackage } from "./spec-fixture.js";
import { projectRevision } from "../server/project-history.js";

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
  onReview?: (request: AgentRequest<unknown>) => Promise<void>;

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
      const tool = request.tools.find((tool) => tool.name === "project_write")!;
      const write = async (file: string, content: string) => tool.handler!({ path: file, content }, { sessionId: "test", toolCallId: "test", toolName: "project_write", arguments: {} });
      await write("service.ts", "export const service = () => 'ok';\n");
      if (!this.noManifest) {
        await write("package.json", JSON.stringify({ scripts: { test: "node --test", build: "node --check service.ts" } }));
      }
      return request.schema.parse({ summary: "Wrote the service", runInstructions: "npm run build" });
    }
    assert.deepEqual(request.tools.map((tool) => tool.name).sort(), ["project_list", "project_read"]);
    await this.onReview?.(request as AgentRequest<unknown>);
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

async function fixture(t: TestContext, onCheck?: (root: string, task: string, signal: AbortSignal) => Promise<void>) {
  const root = await mkdtemp(path.join(process.cwd(), ".devr-engine-test-"));
  const driver = new FakeDriver();
  const commands: string[] = [];
  let failChecks = false;
  const store = new Store(path.join(root, "runs"));
  const manager = new Orchestrator(store, driver, path.join(root, "projects"), async (_root, task, signal) => {
    signal.throwIfAborted();
    await onCheck?.(_root, task, signal);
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
test("post-validation reviewers see generated lockfiles and evidence binds to the final artifact revision", async (t) => {
  const f = await fixture(t, async (root, task) => {
    if (task === "install") await writeFile(path.join(root, "package-lock.json"), '{"lockfileVersion":3}');
  });
  f.driver.onImplementation = async (request) => {
    await request.tools.find((tool) => tool.name === "project_write")!.handler!({
      path: "README.md", content: "No lockfile exists.\n",
    }, { sessionId: "test", toolCallId: "write", toolName: "project_write", arguments: {} });
  };
  f.driver.onReview = async (request) => {
    assert.deepEqual(f.commands, ["install", "test", "build"]);
    const read = request.tools.find((tool) => tool.name === "project_read")!;
    const context = { sessionId: "test", toolCallId: "read", toolName: "project_read", arguments: {} };
    assert.match(String(await read.handler!({ path: "README.md" }, context)), /No lockfile/);
    assert.match(String(await read.handler!({ path: "package-lock.json" }, context)), /lockfileVersion/);
  };
  f.driver.reviewOverride = { summary: "Final README contradicts the installed artifact.", findings: [{
    severity: "medium", title: "Incorrect lockfile documentation", file: "README.md", line: 1,
    evidence: "README claims no lockfile, but validation created package-lock.json.", recommendation: "Reconcile the README with the final lockfile.",
  }] };
  const run = f.manager.create({ ...input, maxRounds: 0 });
  await f.manager.wait(run.id);
  f.manager.approve(run.id, approval);
  await f.manager.wait(run.id);
  assert.equal(run.status, "blocked");
  const revision = await projectRevision(run.projectPath);
  assert.equal(run.reviews[0].projectRevision, revision);
  assert.equal(run.reviews[0].observer, "agent");
  assert.ok(run.checks.every((check) => check.projectRevision === revision && check.observer === "factory"));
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

const sessionOptions = {
  model: "", maxRounds: 2, mode: "manual" as const, maxMinutes: 5,
  objective: "Implement the approved specification, preserving existing manual changes.",
  executionConsent: true as const,
};

test("session build executes the approved specification, records instructions and snapshots, and locks awaited setup", async (t) => {
  const { manager, driver, store, root } = await fixture(t);
  const pending = manager.startSessionBuild(samplePackage(), sessionOptions);
  assert.equal(manager.busy, true);
  assert.throws(() => manager.create(input), /Another phase/);
  const run = await pending;
  await manager.wait(run.id);
  assert.equal(manager.busy, false);
  assert.equal(run.status, "completed");
  assert.equal(run.runInstructions, "npm run build");
  assert.equal(run.approvedDesign, run.architecture!.design);
  assert.equal(run.reviews.length, 1);
  assert.equal(Object.keys(run.reviews[0].reports).length, 4);
  assert.equal(run.snapshots?.length, 2);
  assert.equal(run.snapshots?.at(-1)?.revision, await projectRevision(run.projectPath));
  assert.ok(run.snapshots!.every((snapshot) => snapshot.directory.startsWith(path.join(root, "history"))));
  assert.equal(store.get(run.id).runInstructions, "npm run build");
  const request = driver.calls.find((call) => call.role === "implementation")!;
  assert.match(request.prompt, /approved specification is authoritative/);
  assert.match(request.prompt, /Inspect the current source/);
  assert.ok(!driver.calls.some((call) => call.role === "architecture"));
});

test("manual session stops before repair, requires consent per pass, and cannot bypass its remediation bound", async (t) => {
  const { manager, driver } = await fixture(t);
  driver.persistentFinding = true;
  const run = await manager.startSessionBuild(samplePackage(), sessionOptions);
  await manager.wait(run.id);
  assert.equal(run.status, "awaiting_remediation");
  assert.equal(run.round, 0);
  assert.ok(!driver.calls.some((call) => call.role === "remediation"));
  const resume = { notes: "Please address the evidenced validation defect.", executionConsent: true as const, expectedRevision: await projectRevision(run.projectPath) };
  await assert.rejects(manager.resumeSessionBuild(run.id, { ...resume, executionConsent: false as unknown as true }));
  await assert.rejects(manager.resumeSessionBuild(run.id, { ...resume, expectedRevision: "0".repeat(64) }), /conflict/);
  assert.equal(run.status, "awaiting_remediation");
  await manager.resumeSessionBuild(run.id, resume);
  await manager.wait(run.id);
  assert.equal(run.round, 1);
  assert.equal(run.status, "awaiting_remediation");
  assert.match(run.approvalNotes!, /Please address/);
  assert.equal(driver.calls.filter((call) => call.role === "remediation").length, 1);
  await manager.resumeSessionBuild(run.id, { ...resume, expectedRevision: await projectRevision(run.projectPath) });
  await manager.wait(run.id);
  assert.equal(run.round, 2);
  assert.equal(run.status, "blocked");
  assert.equal(driver.calls.filter((call) => call.role === "remediation").length, 2);
  await assert.rejects(manager.resumeSessionBuild(run.id, resume), /awaiting_remediation/);
  assert.throws(() => manager.approve(run.id, approval), /awaiting architecture approval/);
});

test("zero-round manual session blocks and yolo exhausts exactly the allowed repair passes", async (t) => {
  for (const [mode, maxRounds] of [["manual", 0], ["yolo", 2]] as const) {
    const { manager, driver } = await fixture(t);
    driver.persistentFinding = true;
    const run = await manager.startSessionBuild(samplePackage(), { ...sessionOptions, mode, maxRounds });
    await manager.wait(run.id);
    assert.equal(run.status, "blocked");
    assert.equal(run.round, maxRounds);
    assert.equal(driver.calls.filter((call) => call.role === "remediation").length, maxRounds);
    assert.equal(run.reviews.length, maxRounds + 1);
  }
});

test("continuation reuses the exact project, snapshots manual edits, and rejects stale revisions", async (t) => {
  const { manager, driver } = await fixture(t);
  const first = await manager.startSessionBuild(samplePackage(), sessionOptions);
  await manager.wait(first.id);
  const stale = await projectRevision(first.projectPath);
  await writeFile(path.join(first.projectPath, "manual.txt"), "Keep this human change");
  const options = { ...sessionOptions, previousRunId: first.id, expectedRevision: stale };
  const calls = driver.calls.length;
  await assert.rejects(manager.startSessionBuild(samplePackage(), options), /conflict/);
  assert.equal(driver.calls.length, calls);
  assert.equal(manager.busy, false);
  await assert.rejects(manager.startSessionBuild(samplePackage(), { ...options, expectedRevision: undefined }), /expectedRevision/);
  const second = await manager.startSessionBuild(samplePackage(), { ...options, expectedRevision: await projectRevision(first.projectPath) });
  await manager.wait(second.id);
  assert.equal(second.projectPath, first.projectPath);
  assert.equal(second.status, "completed");
  assert.equal(await readFile(path.join(second.projectPath, "manual.txt"), "utf8"), "Keep this human change");
  assert.equal(await readFile(path.join(second.snapshots![0].directory, "manual.txt"), "utf8"), "Keep this human change");
  assert.deepEqual(await readdir(path.dirname(first.projectPath)), ["project1"]);
});

test("manual edits during active writes stop the session as a conflict without overwriting them", async (t) => {
  const { manager, driver, commands } = await fixture(t);
  driver.onImplementation = async (request) => {
    await writeFile(path.join(request.workspace, "service.ts"), "Human change while the agent was thinking");
  };
  const run = await manager.startSessionBuild(samplePackage(), sessionOptions);
  await manager.wait(run.id);
  assert.equal(run.status, "blocked");
  assert.match(run.stopReason!, /conflict/);
  assert.equal(await readFile(path.join(run.projectPath, "service.ts"), "utf8"), "Human change while the agent was thinking");
  assert.deepEqual(commands, []);
  assert.equal(await readFile(path.join(run.snapshots!.at(-1)!.directory, "service.ts"), "utf8"), "Human change while the agent was thinking");
});

test("session timeout aborts unresponsive implementation, blocks, and releases its busy lock", async (t) => {
  const { manager, driver, commands } = await fixture(t);
  let signal: AbortSignal | undefined;
  driver.onImplementation = async (request) => {
    signal = request.signal;
    await new Promise<void>(() => {});
  };
  const run = await manager.startSessionBuild(samplePackage(), { ...sessionOptions, mode: "yolo", maxMinutes: 0.002 });
  await manager.wait(run.id);
  assert.equal(run.status, "blocked");
  assert.match(run.stopReason!, /time limit/);
  assert.equal(signal?.aborted, true);
  assert.equal(manager.busy, false);
  assert.deepEqual(commands, []);
});

test("session consent is runtime enforced and paused remediation can be cancelled", async (t) => {
  const { manager, driver } = await fixture(t);
  await assert.rejects(manager.startSessionBuild(samplePackage(), { ...sessionOptions, executionConsent: false as unknown as true }));
  assert.equal(driver.calls.length, 0);
  driver.persistentFinding = true;
  const run = await manager.startSessionBuild(samplePackage(), sessionOptions);
  await manager.wait(run.id);
  manager.cancel(run.id);
  assert.equal(run.status, "cancelled");
  await assert.rejects(manager.resumeSessionBuild(run.id, { notes: "", executionConsent: true, expectedRevision: await projectRevision(run.projectPath) }), /awaiting_remediation/);
});

test("session validation allows npm lockfile generation but rejects concurrent source edits", async (t) => {
  for (const conflict of [false, true]) {
    const { manager } = await fixture(t, async (root, task) => {
      if (task === "install") {
        await writeFile(path.join(root, conflict ? "service.ts" : "package-lock.json"), conflict ? "Human edit during checks" : '{"lockfileVersion":3}');
      }
    });
    const run = await manager.startSessionBuild(samplePackage(), sessionOptions);
    await manager.wait(run.id);
    assert.equal(run.status, conflict ? "blocked" : "completed");
    if (conflict) {
      assert.match(run.stopReason!, /conflict/);
      assert.equal(await readFile(path.join(run.projectPath, "service.ts"), "utf8"), "Human edit during checks");
    }
  }
});

test("session timeout cancels an active checker and waits for its cleanup", async (t) => {
  let stopped = false;
  const { manager, driver } = await fixture(t, async (_root, _task, signal) => {
    await new Promise<void>((_resolve, reject) => {
      const abort = () => { stopped = true; reject(signal.reason); };
      signal.addEventListener("abort", abort, { once: true });
      if (signal.aborted) abort();
    });
  });
  const run = await manager.startSessionBuild(samplePackage(), { ...sessionOptions, mode: "yolo", maxMinutes: 0.003 });
  await manager.wait(run.id);
  assert.equal(stopped, true);
  assert.equal(run.status, "blocked");
  assert.equal(manager.busy, false);
  assert.ok(!driver.calls.some((call) => call.role === "security"));
});

test("cancelling an active session stays cancelled rather than timing out or completing", async (t) => {
  const { manager, driver } = await fixture(t);
  let entered!: () => void;
  const started = new Promise<void>((resolve) => { entered = resolve; });
  driver.onImplementation = async () => { entered(); await new Promise<void>(() => {}); };
  const run = await manager.startSessionBuild(samplePackage(), { ...sessionOptions, maxMinutes: 0.003 });
  await started;
  manager.cancel(run.id);
  await manager.wait(run.id);
  assert.equal(run.status, "cancelled");
  assert.equal(manager.busy, false);
  assert.equal(run.snapshots?.at(-1)?.label, "After cancelled");
});

test("close waits for awaited session setup, cancels its job and leaves no late execution", async (t) => {
  const { manager, driver } = await fixture(t);
  driver.onImplementation = async () => { await new Promise<void>(() => {}); };
  const pending = manager.startSessionBuild(samplePackage(), sessionOptions);
  const closing = manager.close();
  const run = await pending;
  await closing;
  assert.equal(manager.busy, false);
  assert.equal(run.status, "cancelled");
  assert.throws(() => manager.create(input), /closed/);
  await manager.close();
});

test("close preserves a completed session while its final history snapshot is still being saved", async (t) => {
  const { manager } = await fixture(t);
  const run = await manager.startSessionBuild(samplePackage(), sessionOptions);
  while (manager.busy && run.status !== "completed") await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(run.status, "completed");
  await manager.close();
  assert.equal(run.status, "completed");
  assert.equal(manager.busy, false);
  assert.equal(run.snapshots?.at(-1)?.label, "After completed");
});
