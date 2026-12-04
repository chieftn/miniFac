import { createHash } from "node:crypto";
import { z } from "zod";

const id = z.string().regex(/^[a-z][a-z0-9-]*$/);
export const criterionSchema = z.object({
  id,
  description: z.string().min(1),
}).strict();
export const caseSchema = z.object({
  id,
  title: z.string().min(1),
  turns: z.array(z.string().min(1)).min(1),
  criteria: z.array(criterionSchema).min(1),
}).strict().superRefine((value, ctx) => {
  if (new Set(value.criteria.map((item) => item.id)).size !== value.criteria.length) {
    ctx.addIssue({ code: "custom", message: "Duplicate criterion IDs" });
  }
});
export const suiteSchema = z.object({
  version: z.literal(1),
  id,
  cases: z.array(caseSchema).min(1),
}).strict().superRefine((value, ctx) => {
  if (new Set(value.cases.map((item) => item.id)).size !== value.cases.length) {
    ctx.addIssue({ code: "custom", message: "Duplicate case IDs" });
  }
});
export type EvalCase = z.infer<typeof caseSchema>;
export type EvalSuite = z.infer<typeof suiteSchema>;

export const judgmentSchema = z.object({
  criteria: z.array(z.object({
    id,
    passed: z.boolean(),
    rationale: z.string().min(1),
    evidence: z.array(z.string().min(1)).min(1),
  }).strict()).min(1),
}).strict();
export type Judgment = z.infer<typeof judgmentSchema>;

const traceSchema = z.object({
  tool: z.string(),
  arguments: z.unknown(),
}).strict();
export const executionSchema = z.object({
  responses: z.array(z.string()),
  messages: z.array(z.string()),
  tools: z.array(traceSchema),
  observedModels: z.array(z.string()),
}).strict();
export type Execution = z.infer<typeof executionSchema>;
export class ExecutionError extends Error {
  constructor(message: string, public readonly execution: Execution) {
    super(message);
  }
}
export type Subject = (turns: string[]) => Promise<Execution>;
export type Judge = (item: EvalCase, execution: Execution) => Promise<{ judgment: unknown; execution: Execution }>;

export const trialSchema = z.object({
  caseId: id,
  trial: z.number().int().positive(),
  status: z.enum(["passed", "failed", "needs-review", "error"]),
  phase: z.enum(["subject", "judge"]).optional(),
  durationMs: z.number().nonnegative(),
  execution: executionSchema.optional(),
  judgeExecution: executionSchema.optional(),
  judgment: judgmentSchema.optional(),
  error: z.string().optional(),
}).strict();
export type Trial = z.infer<typeof trialSchema>;
export const reportSchema = z.object({
  format: z.literal("minifac-eval"),
  version: z.literal(1),
  startedAt: z.string().datetime(),
  adapter: z.literal("architecture-sdk-read-only"),
  suite: suiteSchema,
  suiteHash: z.string(),
  instructionsHash: z.string(),
  harnessHash: z.string(),
  judgeInstructionsHash: z.string(),
  model: z.string().min(1),
  judgeModel: z.string().min(1).nullable(),
  trials: z.number().int().positive(),
  timeoutSeconds: z.number().positive(),
  results: z.array(trialSchema),
}).strict();
export type Report = z.infer<typeof reportSchema>;

export function hash(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

export function validateJudgment(item: EvalCase, execution: Execution, value: unknown): Judgment {
  const judgment = judgmentSchema.parse(value);
  const expected = new Set(item.criteria.map((criterion) => criterion.id));
  const seen = new Set<string>();
  const messages = [...execution.messages, ...execution.responses];
  for (const criterion of judgment.criteria) {
    if (!expected.has(criterion.id) || seen.has(criterion.id)) {
      throw new Error(`Unknown or duplicate judgment criterion: ${criterion.id}`);
    }
    seen.add(criterion.id);
    for (const evidence of criterion.evidence) {
      if (!evidence.trim() || !messages.some((message) => message.includes(evidence))) {
        throw new Error(`Judgment evidence is not an exact response quote: ${criterion.id}`);
      }
    }
  }
  if (seen.size !== expected.size) throw new Error("Judgment must cover every criterion");
  return judgment;
}

export async function runTrial(item: EvalCase, trial: number, subject: Subject, judge?: Judge): Promise<Trial> {
  const started = Date.now();
  let execution: Execution | undefined;
  let judgeExecution: Execution | undefined;
  let phase: "subject" | "judge" = "subject";
  try {
    execution = await subject(item.turns);
    if (execution.responses.length !== item.turns.length || execution.responses.some((response) => !response.trim())) {
      throw new Error("Subject did not return a nonempty response for every turn");
    }
    if (!judge) return { caseId: item.id, trial, status: "needs-review", durationMs: Date.now() - started, execution };
    phase = "judge";
    const graded = await judge(item, execution);
    judgeExecution = graded.execution;
    const judgment = validateJudgment(item, execution, graded.judgment);
    return {
      caseId: item.id, trial, status: judgment.criteria.every((criterion) => criterion.passed) ? "passed" : "failed",
      durationMs: Date.now() - started, execution, judgeExecution, judgment,
    };
  } catch (error) {
    if (error instanceof ExecutionError) {
      if (phase === "subject") execution = error.execution;
      else judgeExecution = error.execution;
    }
    return {
      caseId: item.id, trial, status: "error", phase, durationMs: Date.now() - started,
      execution, judgeExecution, error: error instanceof Error ? error.message : String(error),
    };
  }
}

export function summarize(results: Trial[]) {
  const counts = { passed: 0, failed: 0, "needs-review": 0, error: 0 };
  for (const result of results) counts[result.status]++;
  const graded = counts.passed + counts.failed;
  return { ...counts, total: results.length, graded, passRate: graded ? counts.passed / graded : null };
}

export function validateReport(value: unknown): Report {
  const report = reportSchema.parse(value);
  if (report.suiteHash !== hash(report.suite)) throw new Error("Report suite hash mismatch");
  const expected = new Map(report.suite.cases.map((item) => [item.id, item]));
  const seen = new Set<string>();
  for (const result of report.results) {
    const item = expected.get(result.caseId);
    const key = `${result.caseId}:${result.trial}`;
    if (!item || result.trial > report.trials || seen.has(key)) throw new Error(`Invalid trial: ${key}`);
    seen.add(key);
    if (result.status !== "error"
      && (!result.execution || result.execution.responses.length !== item.turns.length
        || result.execution.responses.some((response) => !response.trim()))) {
      throw new Error(`Missing conversation responses: ${key}`);
    }
    if (result.status === "needs-review" && (report.judgeModel || result.judgment)) {
      throw new Error(`Inconsistent ungraded trial: ${key}`);
    }
    if (result.status === "error" && (!result.error || !result.phase)) throw new Error(`Missing error details: ${key}`);
    if (result.status === "passed" || result.status === "failed") {
      if (!report.judgeModel || !result.execution || !result.judgment || !result.judgeExecution) {
        throw new Error(`Ungraded trial: ${key}`);
      }
      const judgment = validateJudgment(item, result.execution, result.judgment);
      if (judgment.criteria.every((criterion) => criterion.passed) !== (result.status === "passed")) {
        throw new Error(`Inconsistent trial status: ${key}`);
      }
    }
  }
  if (seen.size !== report.trials * expected.size) throw new Error("Report is incomplete");
  return report;
}

export function compareReports(baselineValue: unknown, candidateValue: unknown) {
  const baseline = validateReport(baselineValue);
  const candidate = validateReport(candidateValue);
  if (baseline.suiteHash !== candidate.suiteHash
    || baseline.harnessHash !== candidate.harnessHash
    || baseline.judgeInstructionsHash !== candidate.judgeInstructionsHash
    || baseline.judgeModel !== candidate.judgeModel
    || baseline.timeoutSeconds !== candidate.timeoutSeconds
    || baseline.trials !== candidate.trials) {
    throw new Error("Comparison requires identical cases, harness, grader, timeout and trial counts");
  }
  if ([...baseline.results, ...candidate.results].some((result) => !["passed", "failed"].includes(result.status))) {
    throw new Error("Comparison requires fully graded reports without execution errors");
  }
  return baseline.suite.cases.map((item) => {
    const before = summarize(baseline.results.filter((result) => result.caseId === item.id));
    const after = summarize(candidate.results.filter((result) => result.caseId === item.id));
    return { caseId: item.id, baseline: before.passRate!, candidate: after.passRate!, delta: after.passRate! - before.passRate! };
  });
}
