import assert from "node:assert/strict";
import { test } from "node:test";
import { validateSpecification } from "./specifications.js";
import { samplePackage, sampleSpecification } from "../../tests/fixtures/spec-fixture.js";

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
