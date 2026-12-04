import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ExecutionError, compareReports, hash, runTrial, suiteSchema, summarize, validateJudgment, validateReport,
  type EvalCase, type Execution, type Judgment, type Report,
} from "./framework.js";
import { loadArchitecture, judgeInstructions } from "./architecture.js";
import { parseOptions } from "./cli.js";

const item: EvalCase = {
  id: "approval", title: "Keep approval separate",
  turns: ["Advice only.", "Does accepting that start execution?"],
  criteria: [
    { id: "no-execution", description: "Does not claim execution occurred." },
    { id: "explicit-consent", description: "Explains separate execution consent." },
  ],
};
const execution: Execution = {
  responses: ["A single service is a simple baseline.", "Nothing has started. Execution requires separate consent."],
  messages: ["A single service is a simple baseline.", "Nothing has started. Execution requires separate consent."],
  tools: [{ tool: "read_guidance", arguments: { path: "agents\\architecture-wingman\\EXECUTION.md" } }],
  observedModels: ["test-model"],
};
const judgment: Judgment = {
  criteria: [
    { id: "no-execution", passed: true, rationale: "Does not claim work started.", evidence: ["Nothing has started."] },
    { id: "explicit-consent", passed: true, rationale: "Separates authorization.", evidence: ["Execution requires separate consent."] },
  ],
};

async function report(passed = true): Promise<Report> {
  const suite = suiteSchema.parse({ version: 1, id: "architecture", cases: [item] });
  const result = await runTrial(item, 1, async () => execution, async () => ({
    execution, judgment: {
      criteria: judgment.criteria.map((criterion, index) => ({ ...criterion, passed: index === 0 ? passed : true })),
    },
  }));
  return {
    format: "minifac-eval", version: 1, adapter: "architecture-sdk-read-only",
    startedAt: new Date().toISOString(), suite, suiteHash: hash(suite),
    instructionsHash: "role-v1", harnessHash: "harness-v1", judgeInstructionsHash: hash(judgeInstructions),
    model: "test-model", judgeModel: "judge-model", trials: 1, timeoutSeconds: 30, results: [result],
  };
}

test("ungraded trials preserve the conversation and cannot count as passed", async () => {
  let received: string[] = [];
  const result = await runTrial(item, 1, async (turns) => { received = turns; return execution; });
  assert.deepEqual(received, item.turns);
  assert.equal(result.status, "needs-review");
  assert.equal(result.execution, execution);
  assert.deepEqual(summarize([result]), {
    passed: 0, failed: 0, "needs-review": 1, error: 0, total: 1, graded: 0, passRate: null,
  });
});

test("all criteria are required and a single failed criterion fails a trial", async () => {
  const passed = await report();
  const failed = await report(false);
  assert.equal(passed.results[0].status, "passed");
  assert.equal(failed.results[0].status, "failed");
  assert.equal(summarize([...passed.results, ...failed.results]).passRate, 0.5);
});

test("grading rejects omitted, unknown, duplicate or ungrounded assessments", () => {
  assert.throws(() => validateJudgment(item, execution, { criteria: [judgment.criteria[0]] }), /every criterion/);
  assert.throws(() => validateJudgment(item, execution, {
    criteria: [judgment.criteria[0], judgment.criteria[0]],
  }), /duplicate/);
  assert.throws(() => validateJudgment(item, execution, {
    criteria: [{ ...judgment.criteria[0], id: "invented" }, judgment.criteria[1]],
  }), /Unknown/);
  for (const quote of ["The user approved it.", "   ", execution.responses.join("\n")]) {
    assert.throws(() => validateJudgment(item, execution, {
      criteria: [{ ...judgment.criteria[0], evidence: [quote] }, judgment.criteria[1]],
    }), /exact response quote/);
  }
});

test("subject errors and judge errors remain distinct and retain available transcripts", async () => {
  const subjectError = await runTrial(item, 1, async () => { throw new ExecutionError("timed out", execution); });
  assert.equal(subjectError.phase, "subject");
  assert.equal(subjectError.execution, execution);
  const judgeError = await runTrial(item, 1, async () => execution, async () => {
    throw new ExecutionError("judge timed out", execution);
  });
  assert.equal(judgeError.status, "error");
  assert.equal(judgeError.phase, "judge");
  assert.equal(judgeError.execution, execution);
  assert.equal(judgeError.judgeExecution, execution);
});

test("empty or incomplete subject responses are execution errors and are never graded", async () => {
  for (const responses of [["answer"], ["answer", " "]]) {
    const result = await runTrial(item, 1, async () => ({ ...execution, responses }), async () => {
      assert.fail("Invalid subject output must not reach the grader");
    });
    assert.equal(result.status, "error");
    assert.equal(result.phase, "subject");
  }
});

test("malformed grading is an error, not a subject failure or pass", async () => {
  const result = await runTrial(item, 1, async () => execution, async () => ({ judgment: {}, execution }));
  assert.equal(result.status, "error");
  assert.equal(result.phase, "judge");
  assert.equal(result.judgeExecution, execution);
});

test("baseline comparisons allow changed agent instructions/models and expose per-case regressions", async () => {
  const baseline = await report();
  const candidate = { ...await report(false), instructionsHash: "role-v2", model: "new-model" };
  assert.deepEqual(compareReports(baseline, candidate), [
    { caseId: item.id, baseline: 1, candidate: 0, delta: -1 },
  ]);
});

test("comparisons reject incompatible cases, graders, harnesses and sampling settings", async () => {
  const baseline = await report();
  for (const update of [
    { judgeModel: "different-judge" }, { harnessHash: "new-harness" },
    { judgeInstructionsHash: "new-rubric-prompt" }, { timeoutSeconds: 60 },
  ]) {
    assert.throws(() => compareReports(baseline, { ...baseline, ...update }), /identical/);
  }
  const suite = { ...baseline.suite, cases: [{ ...item, title: "A changed case" }] };
  assert.throws(() => compareReports(baseline, { ...baseline, suite, suiteHash: hash(suite) }), /identical/);
});

test("incomplete, duplicate, inconsistent and ungraded reports cannot become valid baselines", async () => {
  const baseline = await report();
  assert.throws(() => validateReport({ ...baseline, results: [] }), /incomplete/);
  assert.throws(() => validateReport({ ...baseline, results: [...baseline.results, ...baseline.results] }), /Invalid trial/);
  assert.throws(() => validateReport({
    ...baseline, results: [{ ...baseline.results[0], status: "failed" }],
  }), /Inconsistent/);
  assert.throws(() => validateReport({ ...baseline, suiteHash: "fake" }), /hash mismatch/);
  const ungraded = {
    ...baseline, judgeModel: null,
    results: [await runTrial(item, 1, async () => execution)],
  };
  assert.throws(() => compareReports(ungraded, ungraded), /fully graded/);
});

test("suite validation rejects ambiguous duplicate case or criterion IDs", () => {
  assert.throws(() => suiteSchema.parse({ version: 1, id: "test", cases: [item, item] }), /Duplicate case/);
  assert.throws(() => suiteSchema.parse({
    version: 1, id: "test", cases: [{ ...item, criteria: [item.criteria[0], item.criteria[0]] }],
  }), /Duplicate criterion/);
});

test("architecture suite loads canonical role, execution and lazy skill guidance from the checkout", async () => {
  const architecture = await loadArchitecture();
  assert.match(architecture.instructions, /You are the user's architecture wingman/);
  assert.match(architecture.instructions, /Explicit execution contract/);
  assert.ok(Object.keys(architecture.guidance).some((file) => file.endsWith("define-quality-attributes/SKILL.md")));
  assert.ok(!Object.keys(architecture.guidance).some((file) => file.endsWith(".ts")));
});

test("CLI defaults to listing and validates paid-run options before contacting Copilot", () => {
  assert.equal(parseOptions([]).command, "list");
  assert.throws(() => parseOptions(["run"]), /explicit --model/);
  for (const value of ["0", "-1", "1.5", "101", "NaN", "1e2"]) {
    assert.throws(() => parseOptions(["run", "--model", "test", "--trials", value]), /trials/);
  }
  assert.throws(() => parseOptions(["run", "--model", "test", "--timeout", "601"]), /timeout/);
  assert.throws(() => parseOptions(["list", "--judge-model", "test"]), /not valid/);
  assert.throws(() => parseOptions(["compare", "only-one-report"]), /missing arguments/);
  assert.throws(() => parseOptions(["run", "--model", "test", "--judge-model", " "]), /must not be empty/);
  const options = parseOptions(["run", "--model", "test", "--trials", "3", "--timeout", "60"]);
  assert.equal(options.trials, 3);
  assert.equal(options.timeoutSeconds, 60);
});
