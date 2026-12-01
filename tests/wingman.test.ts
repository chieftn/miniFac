import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable, Writable } from "node:stream";
import type { AgentDriver, AgentRequest } from "../server/agents.js";
import { validateSpecification, validateSpecPackage } from "../shared/specifications.js";
import { WingmanSession } from "../wingman/session.js";
import { loadInput } from "../wingman/inputs.js";
import { exportSpecifications } from "../wingman/export.js";
import { runWingmanCli } from "../wingman/cli.js";
import { samplePackage, sampleSpecification } from "./spec-fixture.js";

class WingmanDriver implements AgentDriver {
  calls: AgentRequest<unknown>[] = [];
  blocking = false;
  async execute<T>(request: AgentRequest<T>): Promise<T> {
    this.calls.push(request as AgentRequest<unknown>);
    const spec = sampleSpecification();
    spec.openQuestions = this.blocking ? [{ question: "Is persistence mandatory?", blocking: true }] : [];
    return request.schema.parse({
      message: "Here is the minimal design; confirm the scope.",
      questions: ["Is this a single-user demonstration?"],
      specification: request.prompt.startsWith("GENERATE_SPECIFICATION") ? spec : null,
    });
  }
  async close() {}
}

test("wingman incorporates text, native image attachments and constraints without code tools", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "devr-wingman-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(path.join(root, "domain.json"), '{"entity":"Submission","invariant":"value is nonempty"}');
  await writeFile(path.join(root, "context.png"), Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j9l8AAAAASUVORK5CYII=", "base64"));
  const driver = new WingmanDriver();
  const session = new WingmanSession(driver, root, "");
  await session.addFile(path.join(root, "domain.json"));
  await session.addFile(path.join(root, "context.png"));
  session.addConstraint("Keep implementation within 30 minutes");
  await session.discuss("Build a validated JSON service", new AbortController().signal);
  const request = driver.calls[0];
  assert.equal(session.draft, undefined);
  assert.deepEqual(request.tools, []);
  assert.match(request.prompt, /entity.*Submission/);
  assert.match(request.prompt, /30 minutes/);
  assert.match(request.instructions!, /Interpret diagrams/);
  assert.equal(request.attachments?.length, 1);
  assert.equal(request.attachments?.[0].type, "blob");
  if (request.attachments?.[0].type === "blob") assert.equal(request.attachments[0].mimeType, "image/png");
  await session.specify(new AbortController().signal);
  const saved = await session.approve(path.join(root, "approved"));
  const pkg = validateSpecPackage(JSON.parse(await readFile(path.join(saved, "manifest.json"), "utf8")));
  assert.equal(pkg.approval, "human");
  assert.deepEqual(pkg.sources.map((source) => source.kind), ["text", "image", "constraint", "discussion"]);
  assert.equal((await readdir(saved)).length, 8);
  assert.match(await readFile(path.join(saved, "tasks.md"), "utf8"), /T1.*Implement/);
  await assert.rejects(() => session.approve(saved), /EEXIST/);
});

test("approval requires a fresh draft and resolved blocking questions", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "devr-wingman-gate-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const driver = new WingmanDriver();
  const session = new WingmanSession(driver, root, "");
  const signal = new AbortController().signal;
  await assert.rejects(() => session.approve(path.join(root, "unapproved")), /No current draft/);
  await session.discuss("Build a validated JSON service", signal);
  driver.blocking = true;
  await session.specify(signal);
  await assert.rejects(() => session.approve(path.join(root, "blocked")), /blocking questions/);
  driver.blocking = false;
  await session.discuss("Persistence is explicitly out of scope", signal);
  await assert.rejects(() => session.approve(path.join(root, "stale")), /No current draft/);
  await session.specify(signal);
  session.addConstraint("One endpoint only");
  await assert.rejects(() => session.approve(path.join(root, "stale")), /No current draft/);
  assert.deepEqual(await readdir(root), []);
});

test("specifications reject unknown references, incomplete coverage, cycles and unsafe paths", () => {
  const pkg = samplePackage();
  const mutations = [
    (spec: ReturnType<typeof sampleSpecification>) => { spec.requirements[0].sourceIds = ["unknown"]; },
    (spec: ReturnType<typeof sampleSpecification>) => { spec.tasks[0].requirementIds = ["R2"]; },
    (spec: ReturnType<typeof sampleSpecification>) => { spec.tasks[0].dependsOn = ["T2"]; },
    (spec: ReturnType<typeof sampleSpecification>) => { spec.tasks[0].dependsOn = ["T1"]; },
    (spec: ReturnType<typeof sampleSpecification>) => { spec.tasks[0].ownedFiles = ["..\\host.ts"]; },
    (spec: ReturnType<typeof sampleSpecification>) => { spec.requirements.push({ ...spec.requirements[0], id: "R2" }); },
  ];
  for (const mutate of mutations) {
    const spec = sampleSpecification();
    mutate(spec);
    assert.throws(() => validateSpecification(spec, pkg.sources));
  }
});

test("CLI discussion, draft and approval export specs without starting any factory", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "devr-cli-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const driver = new WingmanDriver();
  let text = "";
  const output = new Writable({ write(chunk, _encoding, done) { text += chunk.toString(); done(); } });
  await runWingmanCli(
    ["--out", path.join(root, "specs")],
    driver,
    Readable.from(["Build a validated JSON service\n/spec\n/approve\n"]),
    output,
    root,
    new AbortController().signal,
  );
  assert.match(text, /DRAFT \(not approved\)/);
  assert.match(text, /Factory execution has NOT started/);
  assert.equal(driver.calls.length, 2);
  assert.ok(driver.calls.every((call) => call.role === "architecture wingman" && !call.tools.length));
  assert.equal(JSON.parse(await readFile(path.join(root, "specs", "manifest.json"), "utf8")).approval, "human");
});

test("intake rejects unsupported documents and never overwrites existing spec directories", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "devr-intake-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(path.join(root, "notes.pdf"), "not a supported text export");
  await assert.rejects(() => loadInput(path.join(root, "notes.pdf"), "I1"), /export PDF\/Word/);
  await assert.rejects(() => exportSpecifications(samplePackage(), root), /EEXIST/);
  assert.equal(await readFile(path.join(root, "notes.pdf"), "utf8"), "not a supported text export");
});
