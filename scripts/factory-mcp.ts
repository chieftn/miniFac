import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { bridgeCommandSchema, bridgeIntentSchema, type BridgeState } from "../shared/bridge.js";
import { specificationSchema } from "../shared/specifications.js";
import { improvementSchema } from "../shared/sessions.js";
import { wingmanInstructions } from "../agents/architecture-wingman/guide.js";
import { localBase } from "./wave.js";
import { registerWorkflow } from "./factory-workflow.js";
import { workflowProtocol, workflowStatus } from "../shared/workflow.js";
import { evidenceBinding } from "../shared/process-evidence.js";

export const bridgeInstructions = `You are the human's conversational interface to a live devr factory session.
Use factory_session at the start of work, after approvals, and before a mutation. It returns the stage, current version, evidence, and pending decisions.
The same real CLI conversation spans consultation, specification negotiation, workbench review, human Run & Assess, and collaborative kaizen.
At startup call factory_workflow next. Use native prompt forms for clarification, one useful question at a time. The graphical companion is read-only.
Ask returns to normal conversation; answer the question before offering to resume. Pause or dismissed forms leave state and active work unchanged.
Report stage changes, real results, blockers and next decisions. During a requested active run use factory_workflow status with bounded waits for updates, not invented progress.
Capture meaningful user/assistant exchanges with factory_record_exchange. These are tool-reported records, not an automatically captured exact transcript.
Record only user statements actually supplied, never invent consent, execution evidence, acceptance or discussion. Capture concise summaries honestly.
During consultation, maintain consultation as a complete evolving summary of confirmed inputs, assumptions and unresolved questions, not just the last message.
When explicitly asked to generate or revise a spec, read factory_architecture_guide, call factory_begin_specification to update the guided stage, reason here in this conversation, and use factory_publish_specification.
Do not delegate to a separate SDK chat by default. Published specs are unapproved drafts. Use sourceIds ["D1"]; the server binds actual evidence hashes.
Use expectedVersion from the most recent response for every write. Stale versions must be refreshed, not bypassed.
Record discussion BEFORE requesting an action; subsequent exchanges can invalidate a pending approval.
factory_request_action only queues a proposal; it NEVER executes or grants approval. Call factory_confirm_action with its request ID for genuine native human confirmation.
For specification approval, buildout, remediation, reopening contracts, Run & Assess, adopting guidance and next cycle, use factory_workflow or exact proposals followed by factory_confirm_action. Never substitute a model-supplied approved flag or an ordinary chat answer for this confirmation.
Use factory_workflow cancel to offer cancellation of active factory work or stopping its managed application. Cancelling a prompt alone does neither.
Never use shell/HTTP/file tools to bypass the factory's decision controls. Do not edit session JSON, silently overwrite approved contracts, or mutate the project during factory buildout.
Read review evidence and discuss findings here. The factory engine owns isolated implementation/review turns; terminal conversation owns collaboration.
Leaving workbench review for Run & Assess does not close the repair path. Before human assessment, use remediate for a paused run with remaining repair rounds. For completed, blocked, failed, cancelled or interrupted runs, use build to authorize a NEW bounded continuation on the same project and approved contract; collect fresh objective, repair and time limits. Prior findings carry forward as historical context, not fresh passes. Stop the application first. After a recorded assessment, use the existing next-cycle process instead. Reopen the contract only when requirements need changing.
Human Run & Assess is distinct from checks passing. Never fabricate a human observation or imply a process is healthy merely because it started.
For completed-run documentation fixes, propose correct_documentation with the exact existing README/docs files and objective, then obtain native confirmation. Do not reopen the spec, bypass repair bounds, edit instructions, or claim historical reviews became fresh passes.
For readiness, agree an explicit loopback HTTP(S) URL, expected status and optional body text with the human, then propose verify_readiness. Never guess a port or substitute startup for responsiveness. Report the actual observed check, mismatch, failure, or unconfirmed shutdown.
Evidence provenance matters: factory command/runtime observations, agent reviews, human acceptance and documentation-only verification are distinct. Compare evidence revisions with current source; legacy evidence without a revision is unbound, never a fresh pass.
Kaizen requires a recorded human assessment, then discussion, then an explicitly requested improvement draft. Publishing a proposal does not adopt it.
Guidance applies only after human adoption. Distinguish project-specific lessons from reusable factory rules.`;

export function createFactoryMcp(baseUrl: string, sessionId: string) {
  const base = localBase(baseUrl);
  if (!z.string().uuid().safeParse(sessionId).success) throw new Error("A valid factory session ID is required.");
  const endpoint = `${base}/api/sessions/${sessionId}/bridge`;
  const server = new McpServer({ name: "devr-factory", version: "1.0.0" }, { instructions: bridgeInstructions });
  async function post(suffix: string, body: unknown, signal?: AbortSignal) {
    const response = await fetch(`${base}/api/sessions/${sessionId}${suffix}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      signal: AbortSignal.any([AbortSignal.timeout(15000), ...(signal ? [signal] : [])]), redirect: "error",
    });
    const value = await response.json();
    if (!response.ok) throw new Error(value.error ?? `Factory returned ${response.status}`);
    return value;
  }
  async function request(body?: unknown, signal?: AbortSignal): Promise<BridgeState> {
    if (body !== undefined) return post("/bridge", body, signal);
    const response = await fetch(endpoint, {
      signal: AbortSignal.timeout(15000), redirect: "error",
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error ?? `Factory returned ${response.status}`);
    if (result.workflowProtocol !== workflowProtocol) throw new Error("The running factory predates the CLI workflow. Stop any managed application and restart that factory before reconnecting; nothing was approved.");
    return result;
  }
  const result = (value: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(value) }] });
  const writeResult = async (value: unknown) => {
    const state = await request(bridgeCommandSchema.parse(value));
    return result({ version: state.version, stage: state.session.stage, pendingRequests: state.session.copilot?.requests,
      specificationRevision: state.session.revisions.at(-1)?.number, message: "Saved to the session. No human approval was inferred and no action was executed. Read factory_session for current evidence." });
  };
  registerWorkflow(server, { read: () => request(), write: (body, signal) => request(bridgeCommandSchema.parse(body), signal),
    post });
  server.registerTool("factory_session", {
    description: "Read this session's live guided stage, specification, findings, observations, adopted guidance and pending decisions. Call before work and after human approval; no context copying is needed.",
    inputSchema: z.object({}),
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, async () => {
    const state = await request();
    const session = state.session;
    return result({
      version: state.version, id: session.id, title: session.title, stage: session.stage,
      workflow: workflowStatus(session),
      cycle: session.cycles.at(-1), consultation: session.notes,
      specification: session.revisions.at(-1), projectPath: session.projectPath,
      projectRevision: session.projectRevision, projectRevisionError: session.projectRevisionError,
      build: session.run && {
        id: session.run.id, status: session.run.status, stopReason: session.run.stopReason,
        execution: session.run.execution,
        checks: session.run.checks.slice(-6).map((check) => ({ ...check, binding: evidenceBinding(check.projectRevision, session.projectRevision) })),
        reviews: session.run.reviews.slice(-1).map((round) => ({ ...round, binding: evidenceBinding(round.projectRevision, session.projectRevision) })),
        runInstructions: session.run.runInstructions,
      },
      application: session.application, improvements: session.improvements, guidance: session.guidance,
      corrections: session.corrections, runtimeEvidence: session.runtimeEvidence?.map((item) => ({
        ...item, binding: evidenceBinding(item.projectRevision, session.projectRevision),
        applicationBinding: item.startedAt === session.application.startedAt ? "latest application launch" : "historical application launch",
      })),
      recentDiscussion: session.messages.slice(-12), requests: session.copilot?.requests,
      note: "Evidence excerpts show only the latest review round and six checks. Use factory_run_evidence for the full selected cycle's reports.",
    });
  });
  server.registerTool("factory_architecture_guide", {
    description: "Read the canonical architecture agent/skill procedures and specification schema before drafting in this CLI conversation. Not a separate model call.",
    inputSchema: z.object({}), annotations: { readOnlyHint: true, openWorldHint: false },
  }, async () => result({
    instructions: wingmanInstructions, schema: z.toJSONSchema(specificationSchema), sourceIds: ["D1"],
    note: "Use applicable skill procedures selectively. Publish only when the human requests a specification; do not approve it.",
  }));
  server.registerTool("factory_record_exchange", {
    description: "Record an actual human/Copilot discussion exchange in the live session; optionally replace consultation with its complete updated summary. Does not advance or approve stages. Record BEFORE proposing a human-gated action.",
    inputSchema: bridgeCommandSchema.options[0].omit({ type: true }),
    annotations: { destructiveHint: false, openWorldHint: false },
  }, async (input) => writeResult({ ...input, type: "exchange" }));
  server.registerTool("factory_begin_specification", {
    description: "When the human explicitly requests specification drafting, mark the guided session as Generation while you draft here. Does not launch another model or lock the UI; publishing requires the current version.",
    inputSchema: z.object({ expectedVersion: z.string() }),
    annotations: { destructiveHint: false, openWorldHint: false },
  }, async (input) => writeResult({ ...input, type: "begin_specification" }));
  server.registerTool("factory_publish_specification", {
    description: "Publish the spec drafted in this CLI conversation as a versioned UNAPPROVED draft and move the guided panel to Architecture review. Requires fresh version and prior consultation. Cannot override an approved contract.",
    inputSchema: z.object({ expectedVersion: z.string(), specification: specificationSchema }),
    annotations: { destructiveHint: false, openWorldHint: false },
  }, async (input) => writeResult({ ...input, type: "specification" }));
  server.registerTool("factory_publish_improvement", {
    description: "After human Run & Assess, kaizen discussion, and an explicit drafting request, publish one improvement PROPOSAL from this conversation. It cannot adopt guidance or edit the factory.",
    inputSchema: z.object({ expectedVersion: z.string(), proposal: improvementSchema }),
    annotations: { destructiveHint: false, openWorldHint: false },
  }, async (input) => writeResult({ ...input, type: "improvement" }));
  server.registerTool("factory_request_action", {
    description: "Save an exact proposed action, not approval or execution. Include human-supplied scope and bounds. Then use factory_confirm_action with the returned pending request ID for real human confirmation in the CLI.",
    inputSchema: z.object({ expectedVersion: z.string(), reason: z.string().min(1).max(12000), action: bridgeIntentSchema }),
    annotations: { destructiveHint: false, openWorldHint: false },
  }, async (input) => writeResult({ ...input, type: "request" }));
  server.registerTool("factory_run_evidence", {
    description: "Read full saved review/check evidence for a run belonging to this session. Omitting runId selects the most recent run across all cycles.",
    inputSchema: z.object({ runId: z.string().uuid().optional() }),
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, async ({ runId }) => {
    const state = await request();
    const allowed = state.session.cycles.flatMap((cycle) => cycle.runIds);
    const id = runId ?? allowed.at(-1);
    if (!id || !allowed.includes(id)) throw new Error("Choose a run belonging to this factory session.");
    const response = await fetch(`${base}/api/runs/${id}`, { signal: AbortSignal.timeout(15000), redirect: "error" });
    if (!response.ok) throw new Error(`Evidence request failed: ${response.status}`);
    const run = await response.json();
    return result({ id: run.id, status: run.status, specification: run.specification,
      checks: run.checks.map((check: { projectRevision?: string }) => ({ ...check, binding: evidenceBinding(check.projectRevision, state.session.projectRevision) })),
      reviews: run.reviews.map((round: { projectRevision?: string }) => ({ ...round, binding: evidenceBinding(round.projectRevision, state.session.projectRevision) })),
      snapshots: run.snapshots, stopReason: run.stopReason, error: run.error });
  });
  return server;
}

async function main() {
  const { values } = parseArgs({ options: { url: { type: "string" }, session: { type: "string" } } });
  if (!values.url || !values.session) throw new Error("Usage: factory-mcp --url <loopback-url> --session <id>");
  const server = createFactoryMcp(values.url, values.session);
  await server.connect(new StdioServerTransport());
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error: unknown) => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
}
