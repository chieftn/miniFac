import assert from "node:assert/strict";
import { test } from "node:test";
import type { SessionView } from "./sessions.js";
import { reviewers } from "./types.js";
import { workflowStatus } from "./workflow.js";

function alignedSession(): SessionView {
  const at = "2026-12-02T00:00:00.000Z";
  return {
    id: "session", title: "Handoff fixture", notes: "", model: "", stage: "workbench_review", createdAt: at, updatedAt: at,
    projectPath: "fixture", projectRevision: "source-a", revisions: [],
    cycles: [{ number: 1, startedAt: at, objective: "Evaluate the project", runIds: ["run"] }],
    messages: [], improvements: [], guidance: [], application: { status: "stopped", output: "" },
    run: {
      id: "run", brief: "Fixture", model: "", maxRounds: 0, status: "completed", createdAt: at, updatedAt: at,
      projectPath: "fixture", round: 0, events: [],
      checks: ["npm install --ignore-scripts", "npm run test", "npm run build"].map((command) =>
        ({ command, exitCode: 0, output: "Passed", round: 0, at, observer: "factory" as const, projectRevision: "source-a" })),
      reviews: [{ round: 0, observer: "agent", at, projectRevision: "source-a",
        reports: Object.fromEntries(reviewers.map((reviewer) => [reviewer, { summary: "Inspected fixture", findings: [] }])) }],
    },
  };
}

test("Align hands current successful automation to the human without accepting or changing stages", () => {
  const session = alignedSession();
  session.run!.reviews[0].reports.security!.findings.push({
    severity: "low", title: "Advisory fixture", file: "service.ts", line: 1,
    evidence: "Observed fixture", recommendation: "Consider the advisory",
  });
  const flow = workflowStatus(session);
  assert.equal(flow.handoff?.kind, "ready");
  assert.match(flow.next, /Align complete/);
  assert.match(flow.next, /1 advisory finding/);
  assert.match(flow.next, /No human acceptance/);
  assert.equal(flow.humanAssessment, "not_assessed");
  assert.equal(flow.handoff!.allIssuesResolved, false);
  assert.deepEqual(flow.handoff!.findings, { blocking: 0, advisory: 1 });
  assert.equal(session.stage, "workbench_review");
  assert.equal(session.cycles[0].assessment, undefined);
});

test("completed status alone cannot turn missing, failed, stale or unbound evidence into a ready handoff", () => {
  const changes: [string, (session: SessionView) => void][] = [
    ["changed source", (session) => { session.projectRevision = "source-b"; }],
    ["unknown current source", (session) => { delete session.projectRevision; }],
    ["unbound review", (session) => { delete session.run!.reviews[0].projectRevision; }],
    ["missing reviewer", (session) => { delete session.run!.reviews[0].reports.security; }],
    ["missing check", (session) => { session.run!.checks.pop(); }],
    ["failed check", (session) => { session.run!.checks[0].exitCode = 1; }],
    ["historical check", (session) => { session.run!.checks[0].projectRevision = "older-source"; }],
    ["wrong review round", (session) => { session.run!.reviews[0].round = 1; }],
    ["blocking finding", (session) => { session.run!.reviews[0].reports.security!.findings.push({
      severity: "medium", title: "Blocking fixture", file: "service.ts", line: 1,
      evidence: "Observed fixture", recommendation: "Repair the defect",
    }); }],
  ];
  for (const [label, change] of changes) {
    const session = alignedSession();
    change(session);
    const flow = workflowStatus(session);
    assert.equal(flow.handoff?.kind, "needs_attention", label);
    assert.equal(flow.handoff?.allIssuesResolved, false, label);
    assert.doesNotMatch(flow.next, /Align complete/, label);
  }
});

test("unsuccessful Align stops ask for attention instead of claiming readiness", () => {
  for (const status of ["blocked", "failed", "cancelled", "interrupted", "awaiting_remediation"] as const) {
    const session = alignedSession();
    session.run!.status = status;
    session.run!.stopReason = "Preserved stop reason.";
    const flow = workflowStatus(session);
    assert.equal(flow.handoff?.kind, "needs_attention", status);
    assert.match(flow.next, /not a successful handoff/);
    assert.match(flow.next, /Preserved stop reason/);
    if (status === "blocked") {
      assert.match(flow.decisionNotice!, /^AUTOMATED ATTEMPT STOPPED/);
      assert.match(flow.decisionNotice!, /Preserved stop reason/);
      assert.match(flow.decisionNotice!, /No automatic continuation, limit reset or human acceptance/);
    } else assert.equal(flow.decisionNotice, undefined);
  }
});

test("active work and assessment suppress readiness, while Evaluate retains the alignment report", () => {
  const session = alignedSession();
  session.run!.status = "reviewing";
  assert.equal(workflowStatus(session).handoff, undefined);
  assert.match(workflowStatus(session).next, /validation and specialist reviews are underway in Align/);
  session.run!.status = "completed";
  session.operation = "documentation_correction";
  assert.equal(workflowStatus(session).handoff, undefined);
  delete session.operation;
  session.stage = "run_assess";
  assert.equal(workflowStatus(session).handoff?.kind, "ready");
  assert.match(workflowStatus(session).next, /You are in Evaluate/);
  session.stage = "workbench_review";
  session.run!.status = "blocked";
  session.cycles[0].assessment = { at: session.updatedAt, commands: "Human fixture", observations: "Human fixture",
    projectRevision: "source-a", outcome: "accepted" };
  assert.equal(workflowStatus(session).handoff, undefined);
  assert.equal(workflowStatus(session).decisionNotice, undefined);
});

test("the alignment report counts attempted repairs and final findings rather than resolved historical blockers", () => {
  const session = alignedSession();
  const run = session.run!;
  const finalReview = structuredClone(run.reviews[0]);
  run.reviews[0].reports.security!.findings.push({ severity: "high", title: "Previous defect", file: "service.ts", line: 1,
    evidence: "Old finding", recommendation: "Repair it" });
  run.round = 1;
  finalReview.round = 1;
  run.reviews.push(finalReview);
  run.checks.push(...run.checks.map((check) => ({ ...check, round: 1 })));
  const report = workflowStatus(session).handoff!;
  assert.equal(report.implementationPassesAttempted, 2);
  assert.equal(report.repairPassesAttempted, 1);
  assert.equal(report.completedReviewRounds, 2);
  assert.deepEqual(report.checks, { passed: 3, failed: 0, missing: [] });
  assert.deepEqual(report.findings, { blocking: 0, advisory: 0 });
  assert.equal(report.allIssuesResolved, true);
  assert.match(report.message, /All recorded alignment issues are resolved/);
});
