import { activeStatuses, blockingFindings, reviewers, type Review, type Reviewer } from "./types.js";
import { stageNames, type SessionView } from "./sessions.js";
import { evidenceBinding } from "./process-evidence.js";

export const workflowProtocol = 6;
type AlignmentHandoff = {
  runId: string; kind: "ready" | "needs_attention"; title: string; message: string;
  implementationPassesAttempted: number; repairPassesAttempted: number; completedReviewRounds: number;
  checks: { passed: number; failed: number; missing: string[] };
  findings: { blocking: number; advisory: number };
  latestFindings: (Review["findings"][number] & { reviewer: Reviewer })[];
  evidenceVerified: boolean; allIssuesResolved: boolean;
};

function alignmentHandoff(session: SessionView): AlignmentHandoff | undefined {
  const run = session.run;
  if (!run || session.operation || session.cycles.at(-1)?.assessment ||
      !["buildout", "workbench_review", "run_assess"].includes(session.stage) || activeStatuses.includes(run.status)) return;
  const round = run.reviews.at(-1);
  const checks = run.checks.filter((check) => check.round === run.round);
  const missing = ["npm install --ignore-scripts", "npm run test", "npm run build"].filter((command) => !checks.some((check) => check.command === command));
  const blocking = blockingFindings(round?.reports ?? {}).length;
  const advisory = Object.values(round?.reports ?? {}).flatMap((report) => report?.findings ?? []).length - blocking;
  const evidenceVerified = !!session.projectRevision && !session.projectRevisionError &&
    round?.round === run.round && round.observer === "agent" && round.projectRevision === session.projectRevision &&
    reviewers.every((reviewer) => !!round.reports[reviewer]) && !missing.length &&
    checks.every((check) => check.observer === "factory" && check.projectRevision === session.projectRevision);
  const ready = run.status === "completed" && evidenceVerified && !blocking && checks.every((check) => check.exitCode === 0);
  const report = {
    runId: run.id, implementationPassesAttempted: run.round + 1, repairPassesAttempted: run.round,
    completedReviewRounds: run.reviews.filter((review) => reviewers.every((reviewer) => !!review.reports[reviewer])).length,
    checks: { passed: checks.filter((check) => check.exitCode === 0).length, failed: checks.filter((check) => check.exitCode !== 0).length, missing },
    findings: { blocking, advisory },
    latestFindings: reviewers.flatMap((reviewer) => (round?.reports[reviewer]?.findings ?? []).map((finding) => ({ ...finding, reviewer }))),
    evidenceVerified, allIssuesResolved: ready && !advisory,
  };
  const summary = `Implementation passes attempted: ${report.implementationPassesAttempted} (initial build + ${run.round} repair pass(es)). ` +
    `Complete review rounds recorded: ${report.completedReviewRounds}. ` +
    `Latest-round checks: ${report.checks.passed} passed, ${report.checks.failed} failed, ${missing.length} missing. ` +
    `Latest recorded findings: ${blocking} blocking, ${advisory} advisory. `;
  if (ready) {
    return { ...report, kind: "ready", title: "Ready for your evaluation",
      message: summary + "Align complete: test and build checks passed; all four specialist reviews reported no blocking findings." +
        (advisory ? ` ${advisory} advisory finding(s) remain visible; not all issues are resolved.` : " All recorded alignment issues are resolved.") +
        (session.stage === "run_assess" ? " You are in Evaluate." : " Ready to enter Evaluate.") +
        " Review the findings and product, including hands-on assessment. No human acceptance has been recorded." };
  }
  if (run.status === "completed") {
    return { ...report, kind: "needs_attention", title: "Alignment evidence needs attention",
      message: summary + "The run is marked completed, but successful nonblocking evidence is not verified against the current source. Issues are not verified resolved. Inspect missing, unsuccessful or historical checks and reviews before relying on that result." };
  }
  if (["blocked", "failed", "cancelled", "interrupted", "awaiting_remediation"].includes(run.status)) {
    return { ...report, kind: "needs_attention", title: "Align needs your attention",
      message: summary + `Automated alignment stopped (${run.status.replaceAll("_", " ")}), not a successful handoff. Issues are not verified resolved. ${run.stopReason || run.error || "Inspect the preserved checks and review findings."}` };
  }
}

export function workflowStatus(session: SessionView) {
  const revision = session.revisions.at(-1);
  const cycle = session.cycles.at(-1);
  const run = session.run;
  const runtime = session.runtimeEvidence?.at(-1);
  const correction = session.corrections?.at(-1);
  const handoff = alignmentHandoff(session);
  const decisionNotice = !session.operation && run?.status === "blocked" && !cycle?.assessment &&
    ["buildout", "workbench_review", "run_assess"].includes(session.stage)
    ? "AUTOMATED ATTEMPT STOPPED - HUMAN DECISION REQUIRED\n" +
      `Reason: ${run.stopReason || run.error || "Inspect the preserved run evidence."}\n` +
      `Recorded blocking findings: ${blockingFindings(run.reviews.findLast((round) => round.round === run.round)?.reports ?? {}).length}; ` +
      `failed checks in this round: ${run.checks.filter((check) => check.round === run.round && check.exitCode !== 0).length}. ` +
      `Repair passes used: ${run.round}/${run.maxRounds}.\n` +
      "No automatic continuation, limit reset or human acceptance. Review findings and product in Evaluate, or explicitly authorize a NEW bounded Build/Align attempt."
    : undefined;
  const choices: { id: string; label: string }[] = [];
  const add = (id: string, label: string) => choices.push({ id, label });
  let next = "";
  if (session.operation) {
    next = `Factory operation ${session.operation} is in progress. Ask for status or request cancellation.`;
    add("cancel_operation", "Request cancellation of the current factory operation");
  } else if (run && activeStatuses.includes(run.status)) {
    next = run.status === "reviewing"
      ? `Implementation pass ${run.round + 1} finished; validation and specialist reviews are underway in Align. This is not completion or human acceptance.`
      : `Engine ${run.status}. Ask about the evidence, wait for an update, or cancel this run.`;
    add("cancel_build", "Cancel the active build/review run");
  } else {
    switch (session.stage) {
      case "consultation": case "generation":
        next = "Clarify the cycle objective, users, constraints and open questions. Draft only when requested.";
        add("discuss", "Continue consultation in chat");
        if (session.notes.trim()) add("draft", "Request a specification draft in this conversation");
        break;
      case "architecture_review":
        if (revision?.approvedAt) {
          next = "The cycle objective and contract are approved, not execution. Choose execution mode and limits, or reopen the contract.";
          add("build", "Set execution mode and limits for the approved cycle objective");
          add("reopen_spec", "Reopen the approved contract");
        } else {
          next = revision?.stale ? "Inputs changed. Revise the draft before approval."
            : revision?.draft.specification.openQuestions.some((item) => item.blocking)
              ? "Resolve blocking questions and publish a revised draft before approval."
              : "Review the complete draft, ask questions, revise it, or explicitly approve this revision.";
          add("discuss", "Discuss the draft or its open questions");
          add("draft", "Request a revised specification in chat");
          if (revision && !revision.stale && !revision.draft.specification.openQuestions.some((item) => item.blocking)) {
            add("approve_spec", "Approve specification and continue to Build setup");
          }
        }
        break;
      case "buildout": case "workbench_review":
        next = handoff?.message || run?.stopReason || "Review recorded checks and specialist findings. Engine completion is not human acceptance.";
        add("discuss", "Discuss the recorded findings");
        if (run && !["awaiting_approval", ...activeStatuses].includes(run.status)) add("inspect_run", "Review findings and product in Evaluate (not acceptance)");
        if (revision?.approvedAt && !cycle?.assessment) add("reopen_spec", "Reopen the contract instead of changing it implicitly");
        break;
      case "run_assess":
        next = (handoff ? `${handoff.message}\n\n` : "") +
          "Review the automated findings and the actual product against the approved contract. After hands-on execution, choose Accept result or Request changes and record your actual commands and observations. Factory-managed npm start is optional; execution in your own project shell counts.";
        if (session.projectRevision) {
          add("accept_result", "Accept result: record my hands-on evidence");
          add("request_changes", "Request changes: record my hands-on evidence");
        }
        add("discuss", "Discuss the findings or product behavior");
        if (["interrupted", "stop_unconfirmed"].includes(session.application.status)) add("acknowledge_project_stopped", "Attest the interrupted/unconfirmed application was stopped externally");
        else if (["starting", "running", "stopping"].includes(session.application.status)) add("stop_project", "Stop the managed application and verify shutdown");
        else if (session.projectRevision) add("start_project", "Optional: authorize factory-managed npm start on this host");
        break;
      case "kaizen": {
        next = "Discuss evidence and root causes, then request an improvement proposal. Adoption and another cycle are separate decisions.";
        add("discuss", "Discuss lessons in chat");
        const discussed = session.messages.some((item) => item.author === "kaizen" && !!cycle?.assessment && item.at >= cycle.assessment.at);
        if (discussed) {
          add("improvement", "Request an improvement draft in this conversation");
          if (session.improvements.some((item) => item.cycle === cycle?.number && item.status === "proposed")) add("adopt_improvement", "Review an improvement proposal for adoption");
          add("next_cycle", "Set the objective for another cycle");
        }
        break;
      }
    }
  }
  if (!session.operation && ["starting", "running", "stop_unconfirmed"].includes(session.application.status) && !choices.some((item) => item.id === "stop_project")) {
    add("stop_project", "Stop the managed application");
  }
  if (!session.operation && ["interrupted", "stop_unconfirmed"].includes(session.application.status) && !choices.some((item) => item.id === "acknowledge_project_stopped")) {
    add("acknowledge_project_stopped", "Attest the interrupted/unconfirmed application was stopped externally");
  }
  if (["interrupted", "stop_unconfirmed"].includes(session.application.status)) {
    next += " Application shutdown is unconfirmed. Inspect and stop it externally before attesting; human acknowledgement is not factory verification.";
  }
  if (!session.operation && !(run && activeStatuses.includes(run.status))) {
    if (run && revision?.approvedAt && cycle?.specificationRevision === revision.number && !cycle.assessment &&
        ["buildout", "workbench_review", "run_assess"].includes(session.stage)) {
      const stopped = ["stopped", "exited"].includes(session.application.status);
      if (run.status === "awaiting_remediation" && run.round < run.maxRounds) {
        next += " You can return to buildout for one explicitly scoped repair pass within this run's remaining limits.";
        if (stopped) add("remediate", "Return to buildout: scope a repair within remaining limits");
      } else if (["completed", "blocked", "failed", "cancelled", "interrupted"].includes(run.status)) {
        if (handoff?.kind !== "ready") next += " You can authorize another bounded buildout on this same project, cycle objective and approved contract. Prior run evidence stays historical; fresh limits and any optional repair focus require confirmation.";
        if (stopped) add("build", run.status === "blocked"
          ? "New Build/Align attempt: set fresh limits and optional repair focus"
          : "Return to buildout: set new limits and optional repair focus");
      }
      if (!stopped) next += " Stop the application before returning to buildout.";
      if (session.stage === "run_assess" && stopped) add("reopen_spec", "Reopen the contract only if requirements must change");
    }
    if (run?.status === "completed" && session.projectRevision && ["stopped", "exited"].includes(session.application.status)) {
      add("correct_documentation", "Scope a documentation-only correction (keep original build evidence)");
    }
    if (session.application.status === "running" && session.application.projectRevision) {
      add("verify_readiness", "Check an explicitly agreed local HTTP response");
    }
  }
  const pendingRequests = session.copilot?.requests.filter((item) => item.status === "pending").length ?? 0;
  if (pendingRequests && !session.operation) add("review_request", `Review or reject saved pending requests (${pendingRequests})`);
  add("ask", "Ask a question in chat without changing stages");
  add("pause", "Pause here; leave the session and any active work unchanged");
  return {
    stage: session.stage, stageName: stageNames[session.stage], cycle: cycle?.number, cycleObjective: cycle?.objective,
    operation: session.operation, engine: run?.status ?? "not_started",
    application: session.application.status, contractRevision: revision?.number, contractApproved: !!revision?.approvedAt,
    humanAssessment: cycle?.assessment?.outcome ?? "not_assessed",
    humanAssessmentBinding: cycle?.assessment && evidenceBinding(cycle.assessment.projectRevision, session.projectRevision),
    handoff, decisionNotice,
    latestEvent: run?.events.at(-1), stopReason: run?.stopReason,
    latestCorrection: correction && { ...correction, binding: evidenceBinding(correction.afterRevision, session.projectRevision) },
    latestRuntimeEvidence: runtime && { ...runtime, binding: evidenceBinding(runtime.projectRevision, session.projectRevision),
      applicationBinding: runtime.startedAt === session.application.startedAt ? `latest launch; application ${session.application.status}` : "historical application launch" },
    error: session.error || run?.error || session.projectRevisionError,
    pendingRequests, next, choices,
  };
}
