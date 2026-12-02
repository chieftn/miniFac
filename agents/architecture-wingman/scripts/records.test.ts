import assert from "node:assert/strict";
import { test } from "node:test";
import { validateRecords } from "./records.js";
import { driver, scenario, decision, risk, fitness } from "../../../tests/fixtures/architecture-fixture.js";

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
