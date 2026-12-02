import { activeStatuses } from "./types.js";
import { stageNames, type SessionView } from "./sessions.js";

export const workflowProtocol = 1;
export function workflowStatus(session: SessionView) {
  const revision = session.revisions.at(-1);
  const cycle = session.cycles.at(-1);
  const run = session.run;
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
        if (run?.status === "awaiting_remediation" && run.round < run.maxRounds) add("remediate", "Set an explicit repair scope");
        if (run && !["awaiting_approval", ...activeStatuses].includes(run.status)) add("inspect_run", "Continue to human Run & Assess");
        if (revision?.approvedAt && !cycle?.assessment) add("reopen_spec", "Reopen the contract instead of changing it implicitly");
        break;
      case "run_assess":
        next = "Exercise the actual project and record only commands and outcomes you observed. Starting a process is not proof of responsiveness.";
        add("discuss", "Ask about running or assessing the project");
        if (session.application.status === "interrupted") add("acknowledge_project_stopped", "Confirm the interrupted application was stopped externally");
        else if (["starting", "running"].includes(session.application.status)) add("stop_project", "Stop the managed application");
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
  if (!session.operation && ["starting", "running"].includes(session.application.status) && !choices.some((item) => item.id === "stop_project")) {
    add("stop_project", "Stop the managed application");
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
    latestEvent: run?.events.at(-1), stopReason: run?.stopReason,
    error: session.error || run?.error || session.projectRevisionError,
    pendingRequests, next, choices,
  };
}
