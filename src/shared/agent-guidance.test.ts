import assert from "node:assert/strict";
import { test } from "node:test";
import { agentGuidance } from "./agent-guidance.js";

test("guidance interpolation preserves supplied context without interpreting nested placeholders", () => {
  const problem = "Keep {{focus}}, $& and ${instructions} literal.\nInspect actual evidence.";
  const prompt = agentGuidance("review", {
    problem, approvedDesign: "Approved design", clarifications: "Human clarification",
    acceptanceCriteria: '["Reject malformed input"]', validation: "Recorded validation",
    focus: agentGuidance("security"),
  });
  assert.ok(prompt.includes(`Problem: ${problem}\nApproved architecture: Approved design`));
  assert.ok(!prompt.includes("Focus: {{focus}}"));
  assert.ok(prompt.includes("Acceptance criteria: [\"Reject malformed input\"]"));
});

test("guidance rendering rejects missing and unused bindings instead of silently changing a request", () => {
  assert.throws(() => agentGuidance("sdk", { role: "implementation" }), /Missing sdk guidance binding: instructions/);
  assert.throws(() => agentGuidance("sdk", {
    role: "implementation", instructions: "", unexpected: "Unused context",
  }), /Unused sdk guidance binding: unexpected/);
});

test("catalog metadata is excluded from role instructions supplied to the runtime", () => {
  for (const role of [
    "bridge", "implementation", "security", "performance", "correctness", "maintainability", "documentationCorrection",
  ] as const) {
    assert.doesNotMatch(agentGuidance(role), /^---$|^(?:name|description|runtime):/m);
  }
});
