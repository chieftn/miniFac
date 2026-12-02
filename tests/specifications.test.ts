import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { validateSpecification, validateSpecPackage } from "../shared/specifications.js";
import { exportSpecifications } from "../shared/specification-export.js";
import { samplePackage, sampleSpecification } from "./spec-fixture.js";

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

test("canonical specification export produces the handoff documents and never overwrites existing output", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "devr-specifications-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const target = path.join(root, "approved");
  await exportSpecifications(samplePackage(), target);
  const saved = validateSpecPackage(JSON.parse(await readFile(path.join(target, "manifest.json"), "utf8")));
  assert.equal(saved.approval, "human");
  assert.equal((await readdir(target)).length, 8);
  assert.match(await readFile(path.join(target, "tasks.md"), "utf8"), /T1.*Implement/);
  await writeFile(path.join(target, "requirements.md"), "A human refinement");
  await assert.rejects(exportSpecifications(samplePackage(), target), /EEXIST/);
  assert.equal(await readFile(path.join(target, "requirements.md"), "utf8"), "A human refinement");
  assert.deepEqual(await readdir(root), ["approved"], "staging files are cleaned after refusal");
});
