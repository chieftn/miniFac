import { activeStatuses } from "./types.js";
import { stageNames, type SessionView } from "./sessions.js";
import { evidenceBinding } from "./process-evidence.js";

export const workflowProtocol = 4;
export function workflowStatus(session: SessionView) {
  const revision = session.revisions.at(-1);
  const cycle = session.cycles.at(-1);
  const run = session.run;
  const runtime = session.runtimeEvidence?.at(-1);
  const correction = session.corrections?.at(-1);
  const choices: { id: string; label: string }[] = [];
  const add = (id: string, label: string) => choices.push({ id, label });
  let next = "";
  if (session.operation) {
    next = `Factory operation ${session.operation} is in progress. Ask for status or request cancellation.`;
    add("cancel_operation", "Request cancellation of the current factory operation");
  } else if (run && activeStatuses.includes(run.status)) {
    next = `Engine ${run.status}. Ask about the evidence, wait for an update, or cancel this run.`;
    add("cancel_build", "Cancel the active build/review run");
  } else {
    switch (session.stage) {
      case "consultation": case "generation":
        next = "Clarify the intended users, outcome, constraints and open questions in Copilot. Draft only when you request it.";
        add("discuss", "Continue consultation in chat");
        if (session.notes.trim()) add("draft", "Request a specification draft in this conversation");
        break;
      case "architecture_review":
        if (revision?.approvedAt) {
          next = "The contract is approved, not execution. Choose build scope and limits, or reopen the contract.";
          add("build", "Set build scope and execution limits");
          add("reopen_spec", "Reopen the approved contract");
        } else {
          next = revision?.stale ? "Inputs changed. Revise the draft before approval."
            : revision?.draft.specification.openQuestions.some((item) => item.blocking)
              ? "Resolve blocking questions and publish a revised draft before approval."
              : "Review the complete draft, ask questions, revise it, or explicitly approve this revision.";
          add("discuss", "Discuss the draft or its open questions");
          add("draft", "Request a revised specification in chat");
          if (revision && !revision.stale && !revision.draft.specification.openQuestions.some((item) => item.blocking)) {
            add("approve_spec", `Review and approve specification revision ${revision.number}`);
          }
        }
        break;
      case "buildout": case "workbench_review":
        next = run?.stopReason || "Review recorded checks and specialist findings. Engine completion is not human acceptance.";
        add("discuss", "Discuss the recorded findings");
        if (run && !["awaiting_approval", ...activeStatuses].includes(run.status)) add("inspect_run", "Continue to Evaluate for human assessment");
        if (revision?.approvedAt && !cycle?.assessment) add("reopen_spec", "Reopen the contract instead of changing it implicitly");
        break;
      case "run_assess":
        next = "Exercise the actual project and record only commands and outcomes you observed. Starting a process is not proof of responsiveness.";
        add("discuss", "Ask about running or assessing the project");
        if (["interrupted", "stop_unconfirmed"].includes(session.application.status)) add("acknowledge_project_stopped", "Attest the interrupted/unconfirmed application was stopped externally");
        else if (["starting", "running", "stopping"].includes(session.application.status)) add("stop_project", "Stop the managed application and verify shutdown");
        else if (session.projectRevision) add("start_project", "Review and authorize npm start on this host");
        if (session.projectRevision) add("assess", "Record my actual execution evidence and assessment");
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
        next += " You can authorize another bounded buildout on this same project and approved contract. Prior run evidence stays historical; new scope and limits require confirmation.";
        if (stopped) add("build", "Return to buildout: set new scope and limits on this project");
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
    stage: session.stage, stageName: stageNames[session.stage], cycle: cycle?.number,
    operation: session.operation, engine: run?.status ?? "not_started",
    application: session.application.status, contractRevision: revision?.number, contractApproved: !!revision?.approvedAt,
    humanAssessment: cycle?.assessment?.outcome ?? "not_assessed",
    humanAssessmentBinding: cycle?.assessment && evidenceBinding(cycle.assessment.projectRevision, session.projectRevision),
    latestEvent: run?.events.at(-1), stopReason: run?.stopReason,
    latestCorrection: correction && { ...correction, binding: evidenceBinding(correction.afterRevision, session.projectRevision) },
    latestRuntimeEvidence: runtime && { ...runtime, binding: evidenceBinding(runtime.projectRevision, session.projectRevision),
      applicationBinding: runtime.startedAt === session.application.startedAt ? `latest launch; application ${session.application.status}` : "historical application launch" },
    error: session.error || run?.error || session.projectRevisionError,
    pendingRequests, next, choices,
  };
}
