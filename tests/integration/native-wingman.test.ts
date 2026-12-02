import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import path from "node:path";
import os from "node:os";
import { validateWorkspace } from "../../agents/architecture-wingman/scripts/records.js";
import { samplePackage } from "../fixtures/spec-fixture.js";
import { driver, scenario, decision, risk, fitness } from "../fixtures/architecture-fixture.js";

function draft() {
  const pkg = samplePackage();
  return { format: "devr-spec-draft", version: 1, sources: pkg.sources, specification: pkg.specification };
}
function command(script: string, ...args: string[]) {
  return spawnSync(process.execPath, ["--import", "tsx", path.join("agents", "architecture-wingman", "scripts", script), ...args], { encoding: "utf8" });
}

test("architecture workspace validates evidence and driver/scenario/decision/fitness references", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "devr-native-records-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const [file, value] of Object.entries({
    "draft.json": draft(), "drivers.json": [driver], "quality-scenarios.json": [scenario],
    "decisions.json": [decision], "risks.json": [risk], "fitness-functions.json": [fitness],
  })) await writeFile(path.join(root, file), JSON.stringify(value));
  assert.equal((await validateWorkspace(root)).specification.title, samplePackage().specification.title);
  await writeFile(path.join(root, "fitness-functions.json"), JSON.stringify([{ ...fitness, scenarioIds: ["Q404"] }]));
  await assert.rejects(() => validateWorkspace(root), /unknown scenario Q404/);
});

test("native export requires explicit approval and saves a factory package without running code", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "devr-native-export-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const file = path.join(root, "draft.json");
  const out = path.join(root, "approved");
  await writeFile(file, JSON.stringify(draft()));
  const denied = command("specs.ts", "export", "--draft", file, "--out", out);
  assert.notEqual(denied.status, 0);
  assert.match(denied.stderr, /Explicit human approval/);
  assert.deepEqual(await readdir(root), ["draft.json"]);
  const validation = command("specs.ts", "validate", file);
  assert.equal(validation.status, 0, validation.stderr);
  const exported = command("specs.ts", "export", "--draft", file, "--out", out, "--approve");
  assert.equal(exported.status, 0, exported.stderr);
  assert.match(exported.stdout, /Factory execution has NOT started/);
  const pkg = JSON.parse(await readFile(path.join(out, "manifest.json"), "utf8"));
  assert.equal(pkg.approval, "human");
  assert.equal(pkg.format, "devr-spec");
  assert.deepEqual(pkg.specification, draft().specification);
});

test("native helpers expose evidence hashes and adapters stay synchronized", () => {
  const source = command("source.ts", "--text", "Persistence is out of scope", "--id", "D1");
  assert.equal(source.status, 0, source.stderr);
  assert.match(JSON.parse(source.stdout).sha256, /^[a-f0-9]{64}$/);
  const sync = spawnSync(process.execPath, ["--import", "tsx", path.join("scripts", "sync-agents.ts"), "--check"], { encoding: "utf8" });
  assert.equal(sync.status, 0, sync.stderr);
});
