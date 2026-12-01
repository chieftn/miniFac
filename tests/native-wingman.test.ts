import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import path from "node:path";
import os from "node:os";
import { validateRecords, validateWorkspace } from "../agents/architecture-wingman/scripts/records.js";
import { samplePackage } from "./spec-fixture.js";
import { collectAgentAdapters } from "../scripts/sync-agents.js";

const scenario = {
  id: "Q1", attribute: "Input validation", driverIds: ["DRV1"],
  stimulusSource: "Customer", stimulus: "Submit malformed JSON", environment: "Local demonstration",
  artifact: "Submission endpoint", response: "Return HTTP 400",
  responseMeasure: { metric: "HTTP status", comparison: "eq", target: 400, unit: "status code" },
  sourceIds: ["D1"], status: "confirmed",
};
const driver = {
  id: "DRV1", kind: "functional", statement: "Reject malformed input", stakeholders: ["Customer"],
  priority: "must", rationale: "Preserve the domain invariant", acceptanceCriteria: ["Return 400 for malformed input"],
  sourceIds: ["D1"], status: "confirmed",
};
const fitness = {
  id: "FF1", description: "Validate malformed-request response", driverIds: ["DRV1"], scenarioIds: ["Q1"],
  criterion: { metric: "HTTP status", comparison: "eq", target: 400, unit: "status code" },
  measurement: { method: "test", procedure: "Submit malformed input and assert HTTP 400", command: "npm run test" },
  cadence: "per-change", owner: "implementation agent", sourceIds: ["D1"], status: "planned",
};
const decision = {
  id: "ADR1", title: "Use a bounded single service", status: "proposed", driverIds: ["DRV1"],
  alternatives: [
    { option: "Single service", benefits: ["Less operational work"], liabilities: ["One deployment unit"] },
    { option: "Split services", benefits: ["Independent deployments"], liabilities: ["Distributed complexity"] },
  ],
  selectedOption: "Single service", rationale: "Interview scope", consequences: ["Deployment is coupled"],
  fitnessFunctionIds: ["FF1"], reviewTrigger: "Independent deployment becomes necessary",
  sourceIds: ["D1"], acceptanceSourceIds: [], supersedes: null,
};
const risk = {
  id: "RISK1", description: "Unbounded bodies could consume memory", category: "technical", driverIds: ["DRV1"],
  likelihood: "unknown", impact: "medium", assessmentRationale: "No workload supplied", mitigation: "Bound request bodies",
  owner: "implementation agent", reviewTrigger: "Input size constraints change", residualRisk: "Needs validation",
  sourceIds: ["D1"], status: "open",
};
function draft() {
  const pkg = samplePackage();
  return { format: "devr-spec-draft", version: 1, sources: pkg.sources, specification: pkg.specification };
}
function command(script: string, ...args: string[]) {
  return spawnSync(process.execPath, ["--import", "tsx", path.join("agents", "architecture-wingman", "scripts", script), ...args], { encoding: "utf8" });
}

test("architecture schemas validate records and reject invented confirmation and malformed choices", async () => {
  for (const [kind, value] of [
    ["architectural-driver", driver], ["quality-scenario", scenario], ["decision", decision],
    ["risk", risk], ["fitness-function", fitness],
  ] as const) {
    assert.equal((await validateRecords(kind, value)).length, 1);
    await assert.rejects(() => validateRecords(kind, { ...value, unexpected: true }));
  }
  await assert.rejects(() => validateRecords("quality-scenario", { ...scenario, responseMeasure: { ...scenario.responseMeasure, target: null } }));
  assert.equal((await validateRecords("quality-scenario", { ...scenario, status: "proposed", responseMeasure: { ...scenario.responseMeasure, target: null } })).length, 1);
  await assert.rejects(() => validateRecords("decision", { ...decision, status: "accepted" }));
  await assert.rejects(() => validateRecords("decision", { ...decision, selectedOption: "Undocumented third choice" }));
  await assert.rejects(() => validateRecords("fitness-function", { ...fitness, criterion: { ...fitness.criterion, target: null } }));
  await assert.rejects(() => validateRecords("risk", [risk, risk]), /Duplicate/);
});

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

test("agent catalog discovers multiple roles and rejects colliding skill names", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "devr-agent-catalog-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const role of ["architecture-wingman", "delivery-reviewer"]) {
    const directory = path.join(root, "agents", role);
    await mkdir(path.join(directory, "skills", `${role}-check`), { recursive: true });
    await writeFile(path.join(directory, "AGENT.md"), `---\nname: ${role}\ndescription: Test role\ntools: ["read"]\n---\nRole instructions.`);
    await writeFile(path.join(directory, "skills", `${role}-check`, "SKILL.md"), `---\nname: ${role}-check\ndescription: Test procedure\n---\nSkill instructions.`);
  }
  const assets = await collectAgentAdapters(root);
  assert.equal(assets.size, 4);
  assert.match(assets.get(path.join(".github", "agents", "delivery-reviewer.agent.md"))!, /agents\\delivery-reviewer\\AGENT.md/);
  const collision = path.join(root, "agents", "delivery-reviewer", "skills", "architecture-wingman-check");
  await mkdir(collision);
  await writeFile(path.join(collision, "SKILL.md"), "---\nname: architecture-wingman-check\ndescription: Collision\n---\nInstructions.");
  await assert.rejects(() => collectAgentAdapters(root), /Skill name collision/);
});
