import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ElicitRequestFormParams } from "@modelcontextprotocol/sdk/types.js";
import { setTimeout as delay } from "node:timers/promises";
import type { BridgeIntent, BridgeState } from "../src/shared/bridge.js";
import { workflowStatus } from "../src/shared/workflow.js";
import { activeStatuses } from "../src/shared/types.js";

type Form = ElicitRequestFormParams["requestedSchema"];
export function registerWorkflow(server: McpServer, options: {
  read: () => Promise<BridgeState>;
  write: (body: unknown, signal?: AbortSignal) => Promise<BridgeState>;
  post: (path: string, body: unknown, signal: AbortSignal) => Promise<unknown>;
}) {
  const result = (value: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(value) }] });
  const reportInstruction = "Report the handoff title and message now: implementation/repair passes attempted, complete review rounds, check results, remaining blockers and advisories, evidence limitations and stop reason. Use latestFindings to identify outstanding items and recommendations; qualify historical or unverified evidence. Distinguish no blockers from all issues resolved. If already in Evaluate, present its human assessment step without asking permission to enter it. Automated completion is not human acceptance. Stop active-run monitoring; no unsolicited idle-CLI delivery is promised.";
  async function form(message: string, requestedSchema: Form, signal: AbortSignal) {
    if (!server.server.getClientCapabilities()?.elicitation) {
      throw new Error("This CLI connection does not support native MCP elicitation. No approval was inferred. Reconnect with an interactive elicitation-capable client.");
    }
    const response = await server.server.elicitInput({ mode: "form", message, requestedSchema }, { signal, timeout: 600000 });
    signal.throwIfAborted();
    return response.action === "accept" ? response.content : undefined;
  }
  async function choose(message: string, choices: { id: string; label: string }[], signal: AbortSignal, confirmation = false) {
    choices = [...choices].sort((a, b) => a.id === "pause" ? -1 : b.id === "pause" ? 1 : 0);
    const content = await form(message, {
      type: "object", properties: { choice: { type: "string", title: confirmation ? "Decision (default: Pause)" : "Selection only (default: Pause)",
        enum: choices.map((item) => item.id), enumNames: choices.map((item) => item.label), default: "pause" } },
      required: ["choice"],
    }, signal);
    if (!content) return "pause";
    if (typeof content.choice !== "string" || !choices.some((item) => item.id === content.choice)) {
      throw new Error("Choose one of the displayed actions. No action was executed.");
    }
    return content.choice;
  }
  async function decide(requestId: string, decision: "approve" | "reject", signal: AbortSignal) {
    signal.throwIfAborted();
    await options.post(`/bridge-requests/${requestId}/decision`,
      decision === "approve" ? { decision: "approve", confirm: true } : { decision: "reject" }, signal);
    const after = await options.read();
    const workflow = workflowStatus(after.session);
    const action = after.session.copilot?.requests.find((item) => item.id === requestId)?.action;
    const followRun = decision === "approve" && !!action && ["build", "remediate"].includes(action.type);
    const continueMonitoring = followRun && !!after.session.run && activeStatuses.includes(after.session.run.status);
    return { outcome: decision === "approve" ? "approved" : "rejected", requestId,
      workflow, continueMonitoring,
      instruction: followRun
        ? continueMonitoring
          ? "Build/repair was authorized, not completed. Call factory_workflow status with waitSeconds 15 now and keep monitoring until the run stops or the human pauses monitoring. Announce implementation-to-Align progress and report the full handoff summary when it stops. Do not return to idle with only a startup acknowledgment."
          : reportInstruction
        : "Report the saved result and next step. A started job is not completed work. Read current evidence before further decisions." };
  }
  async function confirm(requestId: string, signal: AbortSignal) {
    const state = await options.read();
    const request = state.session.copilot?.requests.find((item) => item.id === requestId && item.status === "pending");
    if (!request) throw new Error("Choose a pending request from factory_session.");
    const stale = request.basis !== state.version;
    const contract = state.session.revisions.find((item) => request.action.type === "approve_spec" && item.number === request.action.revision);
    const proposal = request.action.type === "adopt_improvement"
      ? state.session.improvements.find((item) => item.id === (request.action as { proposalId: string }).proposalId) : undefined;
    const host = ["build", "remediate", "start_project"].includes(request.action.type);
    const flow = workflowStatus(state.session);
    const choice = await choose(
      (flow.decisionNotice ? `${flow.decisionNotice}\n\n` : "") +
      `Current state: ${state.session.title}\nStage: ${state.session.stage}; cycle ${state.session.cycles.at(-1)?.number}\n` +
      `Cycle objective: ${state.session.cycles.at(-1)?.objective}\n` +
      `Suggested next step (not a selection or approval): ${flow.next}\n` +
      `Request: ${request.id}\nState binding: ${request.basis}\nProject revision: ${request.projectRevision ?? "No project yet"}\nRun: ${request.runId ?? "None"}\n` +
      `Proposal rationale: ${request.reason}\nSelected action (not yet authorized):\n${JSON.stringify(request.action, null, 2)}\n` +
      (request.action.type === "approve_spec" ? `Complete contract to review:\n${JSON.stringify(contract?.draft)}\n` : "") +
      (proposal ? `Complete improvement proposal:\n${JSON.stringify(proposal)}\n` : "") +
      (host ? "HOST EXECUTION: not a sandbox. This may write project files, install dependencies, or run generated code on this host. Use a disposable environment for untrusted input.\n" : "") +
      (request.action.type === "build" && state.session.run ? "CONTINUATION: this authorizes a NEW bounded run on the SAME project using the approved contract. Previous findings inform the worker; prior evidence remains historical. This is not a silent extension of the previous run's limits.\n" : "") +
      (request.action.type === "inspect_run" ? "HUMAN REVIEW: Evaluate is your review of the findings and product. Entering it does not accept the result or restart automation.\n" : "") +
      (request.action.type === "correct_documentation" ? "DOCUMENTATION CORRECTION: writes only the exact existing documentation files above, for at most two minutes. No commands, dependency changes, spec changes, rebuild or fresh review pass is authorized. Original evidence and adoption decisions stay unchanged.\n" : "") +
      (request.action.type === "verify_readiness" ? "HTTP CHECK: one bounded loopback request, no redirects. A matching response is point-in-time factory evidence, not human acceptance.\n" : "") +
      (request.action.type === "assess" ? "ATTESTATION: approve only if these commands and observations reflect your actual execution. This does not run the commands.\n" : "") +
      (request.action.type === "acknowledge_project_stopped" ? "This only records your attestation. Stop the interrupted process yourself before confirming.\n" : "") +
      (stale ? "EXPIRED: the source state changed. Approval is unavailable. Reject this request or return to chat to re-propose.\n" : "") +
      "Select Approve to authorize only this exact action. The default is Pause. Ask, pause, or dismiss leaves it pending without execution.",
      [...(stale ? [] : [{ id: "approve", label: "I approve this exact action and the displayed bounds" }]),
        { id: "reject", label: "Reject this request; do not execute it" },
        { id: "ask", label: "Ask a question first; do not execute it" },
        { id: "pause", label: "Pause without deciding or executing" }], signal, !stale);
    if (choice === "ask" || choice === "pause") return {
      outcome: choice, requestId, workflow: workflowStatus(state.session),
      instruction: choice === "ask" ? "Return to conversation and invite the human's question. Do not execute or re-open a form until requested." : "Stop here. Nothing was approved; any existing work continues.",
    };
    return decide(requestId, choice === "approve" ? "approve" : "reject", signal);
  }
  async function saveRequest(state: BridgeState, action: BridgeIntent, signal: AbortSignal) {
    const saved = await options.write({ type: "request", expectedVersion: state.version,
      reason: `Human selected ${action.type} in the CLI workflow.`, action }, signal);
    const request = saved.session.copilot?.requests.find((item) =>
      item.status === "pending" && item.basis === state.version && JSON.stringify(item.action) === JSON.stringify(action));
    if (!request) throw new Error("The requested action was not saved.");
    return request;
  }
  async function propose(state: BridgeState, action: BridgeIntent, signal: AbortSignal) {
    return confirm((await saveRequest(state, action, signal)).id, signal);
  }
  async function setupBuild(state: BridgeState, signal: AbortSignal) {
    const flow = workflowStatus(state.session);
    const cycle = state.session.cycles.at(-1)!;
    const retry = cycle.runIds.length > 0;
    const content = await form((flow.decisionNotice ? `${flow.decisionNotice}\n\n` : "") +
      `Cycle ${cycle.number} objective (carried forward from specification approval): ${cycle.objective}\n` +
      (retry
        ? "NEW ATTEMPT: keep this objective and choose fresh repair and time limits. Optionally narrow the repair focus within the approved scope; this cannot change requirements or extend the stopped run."
        : "Choose execution mode and limits for the approved specification; the cycle objective is already established in Frame/Specify or the preceding Reflect.") +
      "\nThis is not execution consent; you will review and confirm the exact build next.", {
      type: "object", properties: {
        mode: { type: "string", title: "Execution mode", enum: ["manual", "yolo"], enumNames: ["Pause for remediation consent", "Allow bounded remediation"], default: "manual" },
        maxRounds: { type: "integer", title: "Maximum repair rounds", minimum: 0, maximum: 3, default: 1 },
        maxMinutes: { type: "integer", title: "Time budget in minutes", minimum: 1, maximum: 60, default: 15 },
        ...(retry ? { repairFocus: { type: "string" as const, title: "Optional repair focus (within approved scope)", maxLength: 12000 } } : {}),
      }, required: ["mode", "maxRounds", "maxMinutes"],
    }, signal);
    if (!content) return {
      outcome: "pause", workflow: workflowStatus((await options.read()).session),
      instruction: "Build setup paused. The specification remains approved; no new build was authorized. Stop prompting until the human asks to resume.",
    };
    const { bridgeIntentSchema } = await import("../src/shared/bridge.js");
    const repairFocus = retry ? z.string().trim().max(12000).optional().parse(content.repairFocus) : undefined;
    return propose(state, bridgeIntentSchema.parse({
      type: "build", objective: cycle.objective,
      mode: content.mode, maxRounds: content.maxRounds, maxMinutes: content.maxMinutes,
      ...(repairFocus ? { repairFocus } : {}),
    }), signal);
  }
  async function afterDecision(decision: Awaited<ReturnType<typeof confirm>>, signal: AbortSignal) {
    if (decision.outcome !== "approved") return decision;
    const state = await options.read();
    const request = state.session.copilot?.requests.find((item) => item.id === decision.requestId);
    if (request?.action.type !== "approve_spec" ||
        state.session.revisions.at(-1)?.number !== request.action.revision ||
        !workflowStatus(state.session).choices.some((item) => item.id === "build")) return decision;
    try {
      const nextAction = await setupBuild(state, signal);
      return { ...decision, workflow: nextAction.workflow, nextAction,
        continueMonitoring: "continueMonitoring" in nextAction ? nextAction.continueMonitoring : false,
        instruction: `Specification revision ${request.action.revision} is approved. ${nextAction.instruction}` };
    } catch (error) {
      if (signal.aborted) throw error;
      throw new Error(`Specification revision ${request.action.revision} is approved, but Build setup could not finish: ${error instanceof Error ? error.message : String(error)}. Read current factory state before continuing.`);
    }
  }
  server.registerTool("factory_confirm_action", {
    description: "Present a pending, state-bound factory request to the HUMAN through native MCP elicitation. Only a genuine accepted approval response executes it. Specification approval opens Build setup directly; execution still requires separate confirmation. Ask/pause/dismiss never grant consent. No model-supplied approval parameter exists.",
    inputSchema: z.object({ requestId: z.string().uuid() }).strict(),
    annotations: { openWorldHint: false },
  }, async ({ requestId }, extra) => result(await afterDecision(await confirm(requestId, extra.signal), extra.signal)));

  server.registerTool("factory_workflow", {
    description: "Guide the human through this session in the CLI. next presents stage-appropriate choices, Ask returns to conversation, status reports evidence (optionally waiting up to 15 seconds), cancel offers to stop current work. All actions require real human confirmation; dismissing a form never cancels work. Call at startup and when the human requests the next step.",
    inputSchema: z.object({ mode: z.enum(["next", "status", "ask", "cancel"]).default("next"),
      waitSeconds: z.number().int().min(0).max(15).default(0) }).strict(),
    annotations: { openWorldHint: false },
  }, async ({ mode, waitSeconds }, extra) => {
    let state = await options.read();
    if (mode === "status") {
      const before = JSON.stringify(workflowStatus(state.session));
      const deadline = Date.now() + waitSeconds * 1000;
      while (Date.now() < deadline && (state.session.operation || state.session.run && activeStatuses.includes(state.session.run.status))) {
        await delay(Math.min(500, deadline - Date.now()), undefined, { signal: extra.signal });
        state = await options.read();
        if (JSON.stringify(workflowStatus(state.session)) !== before) break;
      }
      const workflow = workflowStatus(state.session);
      const continueMonitoring = !!(state.session.operation || state.session.run && activeStatuses.includes(state.session.run.status));
      return result({ outcome: "status", workflow, continueMonitoring,
        instruction: workflow.handoff
          ? reportInstruction
          : continueMonitoring
            ? "Report meaningful evidence-backed changes. If monitoring this run for the human, continue factory_workflow status with waitSeconds 15 until it stops or the human pauses monitoring; a one-off status question does not request continued monitoring. Do not claim completion from startup or partial checks."
            : "Report evidence-backed results and the next human decision. Stop active-run monitoring; no human acceptance is inferred. No unsolicited idle-CLI delivery is promised." });
    }
    const flow = workflowStatus(state.session);
    const approval = mode === "next" && flow.choices.some((item) => item.id === "approve_spec")
      ? state.session.revisions.at(-1) : undefined;
    const choice = mode === "ask" ? "ask" : await choose(
      (flow.decisionNotice ? `${flow.decisionNotice}\n\n` : "") +
      `Current state: ${state.session.title} · ${flow.stageName}\nEngine: ${flow.engine}; application: ${flow.application}; human assessment: ${flow.humanAssessment}\n` +
      `Cycle ${flow.cycle} objective: ${flow.cycleObjective}\n` +
      `Suggested next step (not preselected): ${flow.next}\nCurrent selection: Pause.\n` +
      (approval
        ? `Specification revision: ${approval.number}\nState binding: ${state.version}\n` +
          `Project revision: ${state.session.projectRevision ?? "No project yet"}\nRun: ${state.session.run?.id ?? "None"}\n` +
          `Complete contract to review:\n${JSON.stringify(approval.draft)}\n` +
          `Select "Approve specification and continue to Build setup" to approve revision ${approval.number} and open its execution settings. This does not authorize a build or host execution. All other choices leave the contract unapproved.`
        : "Select a step to discuss or inspect; this menu never authorizes an action."),
      mode === "cancel" ? flow.choices.filter((item) => ["cancel_build", "cancel_operation", "stop_project", "ask", "pause"].includes(item.id)) : flow.choices,
      extra.signal, !!approval);
    if (["ask", "pause", "discuss", "draft", "improvement"].includes(choice)) return result({
      outcome: choice, workflow: flow, requestedByHuman: choice,
      instruction: choice === "ask" || choice === "discuss" ? "Return to ordinary chat. Invite and answer the human's question; do not immediately re-open the menu. Record actual exchanges, not invented answers."
        : choice === "draft" ? "The human requested specification drafting in this CLI conversation. Read the architecture guide, record actual consultation, begin drafting and publish an unapproved draft. Do not start a separate SDK architect or infer approval."
          : choice === "improvement" ? "The human requested an improvement draft here. Read evidence and publish a proposal, not adoption."
            : "Stop prompting. Session and any active work remain unchanged. Resume only when the human asks.",
    });
    if (choice === "cancel_operation") {
      const decision = await choose(`Stop factory operation ${state.session.operation} in session ${state.session.title}? Saved history is retained. Cancellation is a request until the worker stops.`,
        [{ id: "approve", label: "Request cancellation of this operation" }, { id: "pause", label: "Leave it running" }], extra.signal, true);
      if (decision === "approve") await options.post("/cancel-operation", { expectedVersion: state.version, operation: state.session.operation }, extra.signal);
      return result({ outcome: decision === "approve" ? "cancellation_requested" : "pause",
        workflow: workflowStatus((await options.read()).session) });
    }
    if (choice === "review_request") {
      const pending = state.session.copilot!.requests.filter((item) => item.status === "pending");
      const content = await form("Select a saved request to inspect. Expired requests can be rejected, never rebound to new state.", {
        type: "object", properties: { requestId: { type: "string", enum: pending.map((item) => item.id),
          enumNames: pending.map((item) => `${item.action.type} · ${item.id.slice(0, 8)}${item.basis !== state.version ? " · expired" : ""}`) } }, required: ["requestId"],
      }, extra.signal);
      if (!content) return result({ outcome: "pause", instruction: "No decision was made. Return to chat." });
      if (!pending.some((item) => item.id === content.requestId)) throw new Error("Select a displayed request.");
      return result(await afterDecision(await confirm(String(content.requestId), extra.signal), extra.signal));
    }
    if (choice === "approve_spec" && approval) {
      const request = await saveRequest(state, { type: "approve_spec", revision: approval.number }, extra.signal);
      return result(await afterDecision(await decide(request.id, "approve", extra.signal), extra.signal));
    }
    if (choice === "build") return result(await setupBuild(state, extra.signal));
    const assessmentOutcome = choice === "accept_result" ? "accepted" : choice === "request_changes" ? "changes_requested" : undefined;
    let action: BridgeIntent;
    if (["cancel_build", "inspect_run", "start_project", "stop_project", "acknowledge_project_stopped"].includes(choice)) action = { type: choice } as BridgeIntent;
    else {
      const properties: Form["properties"] = {};
      if (assessmentOutcome) {
        properties.commands = { type: "string", title: "Hands-on commands actually executed (factory-managed or your own project shell)", minLength: 1, maxLength: 12000 };
        properties.observations = { type: "string", title: "Findings reviewed, actual product behavior and limitations observed", minLength: 1, maxLength: 12000 };
      } else if (choice === "correct_documentation") {
        properties.objective = { type: "string", title: "Exact documentation correction", minLength: 1, maxLength: 12000 };
        properties.files = { type: "string", title: "Existing README or docs paths, one per line or comma-separated (no agent instructions)", minLength: 1, maxLength: 2400 };
      } else if (choice === "verify_readiness") {
        properties.url = { type: "string", title: "Exact loopback HTTP(S) URL (no credentials, query or fragment)", minLength: 1, maxLength: 2048 };
        properties.expectedStatus = { type: "integer", title: "Agreed HTTP status", minimum: 100, maximum: 599, default: 200 };
        properties.expectedBody = { type: "string", title: "Optional expected response text (blank: status only)", maxLength: 2000 };
      } else if (choice === "adopt_improvement") {
        const proposals = state.session.improvements.filter((item) => item.status === "proposed" && item.cycle === state.session.cycles.at(-1)?.number);
        properties.proposalId = { type: "string", title: "Proposal to review", enum: proposals.map((item) => item.id), enumNames: proposals.map((item) => item.title) };
      } else {
        const field = choice === "remediate" ? "notes" : choice === "reopen_spec" ? "reason" : "objective";
        properties[field] = { type: "string", title: choice === "remediate" ? "Exact repair scope" : choice === "reopen_spec" ? "Reason to reopen the contract" : "Next cycle objective from Evaluate / Reflect", minLength: 1, maxLength: 12000 };
      }
      const content = await form(assessmentOutcome
        ? `${assessmentOutcome === "accepted" ? "Accept result" : "Request changes"}: record your review of the findings and product, including actual hands-on execution and observations. Factory-managed startup is not required. These commands will not be run by this form; you will confirm this assessment next.`
        : `Provide ${choice.replaceAll("_", " ")} details. This is not execution consent; you will review the exact action next.`, {
        type: "object", properties, required: Object.keys(properties).filter((key) => key !== "expectedBody"),
      }, extra.signal);
      if (!content) return result({ outcome: "pause", instruction: "No action was proposed or executed. Return to chat." });
      const { bridgeIntentSchema } = await import("../src/shared/bridge.js");
      if (choice === "correct_documentation" && typeof content.files === "string") content.files = content.files.split(/[,\r\n]+/).map((file) => file.trim()).filter(Boolean);
      if (choice === "verify_readiness" && content.expectedBody === "") delete content.expectedBody;
      action = bridgeIntentSchema.parse({ ...content, type: assessmentOutcome ? "assess" : choice,
        ...(assessmentOutcome ? { outcome: assessmentOutcome } : {}) });
    }
    return result(await propose(state, action, extra.signal));
  });
}
