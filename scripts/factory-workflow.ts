import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ElicitRequestFormParams } from "@modelcontextprotocol/sdk/types.js";
import { setTimeout as delay } from "node:timers/promises";
import type { BridgeIntent, BridgeState } from "../src/shared/bridge.js";
import { workflowStatus } from "../src/shared/workflow.js";

type Form = ElicitRequestFormParams["requestedSchema"];
export function registerWorkflow(server: McpServer, options: {
  read: () => Promise<BridgeState>;
  write: (body: unknown, signal?: AbortSignal) => Promise<BridgeState>;
  post: (path: string, body: unknown, signal: AbortSignal) => Promise<unknown>;
}) {
  const result = (value: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(value) }] });
  async function form(message: string, requestedSchema: Form, signal: AbortSignal) {
    if (!server.server.getClientCapabilities()?.elicitation) {
      throw new Error("This CLI connection does not support native MCP elicitation. No approval was inferred. Reconnect with an interactive elicitation-capable client.");
    }
    const response = await server.server.elicitInput({ mode: "form", message, requestedSchema }, { signal, timeout: 600000 });
    signal.throwIfAborted();
    return response.action === "accept" ? response.content : undefined;
  }
  async function choose(message: string, choices: { id: string; label: string }[], signal: AbortSignal, authorization = false) {
    choices = [...choices].sort((a, b) => a.id === "pause" ? -1 : b.id === "pause" ? 1 : 0);
    const content = await form(message, {
      type: "object", properties: { choice: { type: "string", title: authorization ? "Decision (default: Pause)" : "Selection only (default: Pause)",
        enum: choices.map((item) => item.id), enumNames: choices.map((item) => item.label), default: "pause" },
        ...(authorization ? { authorize: { type: "boolean" as const, title: "I explicitly authorize the exact action shown above", default: false } } : {}) },
      required: ["choice"],
    }, signal);
    if (!content) return "pause";
    if (typeof content.choice !== "string" || !choices.some((item) => item.id === content.choice)) {
      throw new Error("Choose one of the displayed actions. No action was executed.");
    }
    return content.choice === "approve" && content.authorize !== true ? "pause" : content.choice;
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
    const choice = await choose(
      `Current state: ${state.session.title}\nStage: ${state.session.stage}; cycle ${state.session.cycles.at(-1)?.number}\n` +
      `Suggested next step (not a selection or approval): ${workflowStatus(state.session).next}\n` +
      `Request: ${request.id}\nState binding: ${request.basis}\nProject revision: ${request.projectRevision ?? "No project yet"}\nRun: ${request.runId ?? "None"}\n` +
      `Proposal rationale: ${request.reason}\nSelected action (not yet authorized):\n${JSON.stringify(request.action, null, 2)}\n` +
      (request.action.type === "approve_spec" ? `Complete contract to review:\n${JSON.stringify(contract?.draft)}\n` : "") +
      (proposal ? `Complete improvement proposal:\n${JSON.stringify(proposal)}\n` : "") +
      (host ? "HOST EXECUTION: not a sandbox. This may write project files, install dependencies, or run generated code on this host. Use a disposable environment for untrusted input.\n" : "") +
      (request.action.type === "build" && state.session.run ? "CONTINUATION: this authorizes a NEW bounded run on the SAME project using the approved contract. Previous findings inform the worker; prior evidence remains historical. This is not a silent extension of the previous run's limits.\n" : "") +
      (request.action.type === "correct_documentation" ? "DOCUMENTATION CORRECTION: writes only the exact existing documentation files above, for at most two minutes. No commands, dependency changes, spec changes, rebuild or fresh review pass is authorized. Original evidence and adoption decisions stay unchanged.\n" : "") +
      (request.action.type === "verify_readiness" ? "HTTP CHECK: one bounded loopback request, no redirects. A matching response is point-in-time factory evidence, not human acceptance.\n" : "") +
      (request.action.type === "assess" ? "ATTESTATION: approve only if these commands and observations reflect your actual execution. This does not run the commands.\n" : "") +
      (request.action.type === "acknowledge_project_stopped" ? "This only records your attestation. Stop the interrupted process yourself before confirming.\n" : "") +
      (stale ? "EXPIRED: the source state changed. Approval is unavailable. Reject this request or return to chat to re-propose.\n" : "") +
      "Authorization: select Approve AND explicitly check the authorization box to authorize only this exact action. The default is Pause with authorization unchecked. Ask, pause, or dismiss leaves it pending without execution.",
      [...(stale ? [] : [{ id: "approve", label: "I approve this exact action and the displayed bounds" }]),
        { id: "reject", label: "Reject this request; do not execute it" },
        { id: "ask", label: "Ask a question first; do not execute it" },
        { id: "pause", label: "Pause without deciding or executing" }], signal, !stale);
    if (choice === "ask" || choice === "pause") return {
      outcome: choice, requestId, workflow: workflowStatus(state.session),
      instruction: choice === "ask" ? "Return to conversation and invite the human's question. Do not execute or re-open a form until requested." : "Stop here. Nothing was approved; any existing work continues.",
    };
    signal.throwIfAborted();
    await options.post(`/bridge-requests/${requestId}/decision`,
      choice === "approve" ? { decision: "approve", confirm: true } : { decision: "reject" }, signal);
    const after = await options.read();
    return { outcome: choice === "approve" ? "approved" : "rejected", requestId,
      workflow: workflowStatus(after.session), instruction: "Report the saved result and next step. A started job is not completed work. Read current evidence before further decisions." };
  }
  async function propose(state: BridgeState, action: BridgeIntent, signal: AbortSignal) {
    const saved = await options.write({ type: "request", expectedVersion: state.version,
      reason: `Human selected ${action.type} in the CLI workflow. Review the exact intent before confirming.`, action }, signal);
    const request = saved.session.copilot?.requests.find((item) =>
      item.status === "pending" && item.basis === state.version && JSON.stringify(item.action) === JSON.stringify(action));
    if (!request) throw new Error("The requested action was not saved.");
    return confirm(request.id, signal);
  }
  server.registerTool("factory_confirm_action", {
    description: "Present a pending, state-bound factory request to the HUMAN through native MCP elicitation. Only a genuine accepted approval response executes it. Ask/pause/dismiss never grant consent. No model-supplied approval parameter exists.",
    inputSchema: z.object({ requestId: z.string().uuid() }).strict(),
    annotations: { openWorldHint: false },
  }, async ({ requestId }, extra) => result(await confirm(requestId, extra.signal)));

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
      while (Date.now() < deadline && (state.session.operation || state.session.run && ["architecting", "implementing", "validating", "reviewing", "remediating"].includes(state.session.run.status))) {
        await delay(Math.min(500, deadline - Date.now()), undefined, { signal: extra.signal });
        state = await options.read();
        if (JSON.stringify(workflowStatus(state.session)) !== before) break;
      }
      return result({ outcome: "status", workflow: workflowStatus(state.session),
        instruction: "Report evidence-backed milestones, blockers, and the next decision. Do not claim completion from process startup or passing checks alone. No unsolicited idle-CLI delivery is promised." });
    }
    const flow = workflowStatus(state.session);
    const choice = mode === "ask" ? "ask" : await choose(
      `Current state: ${state.session.title} · ${flow.stageName}\nEngine: ${flow.engine}; application: ${flow.application}; human assessment: ${flow.humanAssessment}\n` +
      `Suggested next step (not preselected): ${flow.next}\nCurrent selection: Pause. Select a step to discuss or inspect; this menu never authorizes an action.`,
      mode === "cancel" ? flow.choices.filter((item) => ["cancel_build", "cancel_operation", "stop_project", "ask", "pause"].includes(item.id)) : flow.choices,
      extra.signal);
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
      return result(await confirm(String(content.requestId), extra.signal));
    }
    let action: BridgeIntent;
    if (choice === "approve_spec") action = { type: "approve_spec", revision: state.session.revisions.at(-1)!.number };
    else if (["cancel_build", "inspect_run", "start_project", "stop_project", "acknowledge_project_stopped"].includes(choice)) action = { type: choice } as BridgeIntent;
    else {
      const properties: Form["properties"] = {};
      if (choice === "build") {
        properties.objective = { type: "string", title: "Exact build objective", minLength: 1, maxLength: 12000 };
        properties.mode = { type: "string", title: "Execution mode", enum: ["manual", "yolo"], enumNames: ["Pause for remediation consent", "Allow bounded remediation"], default: "manual" };
        properties.maxRounds = { type: "integer", title: "Maximum repair rounds", minimum: 0, maximum: 3, default: 1 };
        properties.maxMinutes = { type: "integer", title: "Time budget in minutes", minimum: 1, maximum: 60, default: 15 };
      } else if (choice === "assess") {
        properties.commands = { type: "string", title: "Commands actually executed or observed", minLength: 1, maxLength: 12000 };
        properties.observations = { type: "string", title: "Actual observed results and limitations", minLength: 1, maxLength: 12000 };
        properties.outcome = { type: "string", title: "Human assessment", enum: ["changes_requested", "accepted"] };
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
        properties[field] = { type: "string", title: choice === "remediate" ? "Exact repair scope" : choice === "reopen_spec" ? "Reason to reopen the contract" : "Next cycle objective", minLength: 1, maxLength: 12000 };
      }
      const content = await form(`Provide ${choice.replaceAll("_", " ")} details. This is not execution consent; you will review the exact action next.`, {
        type: "object", properties, required: Object.keys(properties).filter((key) => key !== "expectedBody"),
      }, extra.signal);
      if (!content) return result({ outcome: "pause", instruction: "No action was proposed or executed. Return to chat." });
      const { bridgeIntentSchema } = await import("../src/shared/bridge.js");
      if (choice === "correct_documentation" && typeof content.files === "string") content.files = content.files.split(/[,\r\n]+/).map((file) => file.trim()).filter(Boolean);
      if (choice === "verify_readiness" && content.expectedBody === "") delete content.expectedBody;
      action = bridgeIntentSchema.parse({ ...content, type: choice });
    }
    return result(await propose(state, action, extra.signal));
  });
}
