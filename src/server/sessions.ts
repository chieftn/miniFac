import { createHash, randomUUID } from "node:crypto";
import path from "node:path";
import { z } from "zod";
import {
  type FactorySession, type SessionAction, type SessionView,
  createSessionSchema,
} from "../shared/sessions.js";
import { activeStatuses, type Run } from "../shared/types.js";
import { validateSpecDraft, validateSpecPackage } from "../shared/specifications.js";
import type { AgentDriver } from "./agents.js";
import { SessionStore } from "./session-store.js";
import type { Orchestrator } from "./orchestrator.js";
import { FactoryGuidance } from "./factory-guidance.js";
import { ProjectRunner } from "./project-runner.js";
import { projectRevision, projectSource, snapshotProject } from "./project-history.js";
import { correctDocumentation } from "./documentation-correction.js";
import { probeHttp } from "./runtime-evidence.js";
import { Workspace } from "./workspace.js";
import { workflowProtocol, workflowStatus } from "../shared/workflow.js";
import {
  bridgeCommandSchema, bridgeDecisionSchema, type BridgeIntent, type BridgeRequest, type BridgeState,
} from "../shared/bridge.js";

const now = () => new Date().toISOString();
const running = (session: FactorySession) => ["starting", "running", "interrupted", "stopping", "stop_unconfirmed"].includes(session.application.status);

export class Sessions {
  private operations = new Map<string, AbortController>();
  private correctionJobs = new Map<string, Promise<void>>();
  private runner: ProjectRunner;
  constructor(
    readonly store: SessionStore, private manager: Orchestrator,
    private driver: AgentDriver, readonly guidance: FactoryGuidance,
  ) {
    this.runner = new ProjectRunner((session) => this.store.save(session));
  }
  get busy() { return this.operations.size > 0; }
  private cycle(session: FactorySession) { return session.cycles.at(-1)!; }
  private run(session: FactorySession): Run | undefined {
    const id = this.cycle(session).runIds.at(-1);
    return id ? this.manager.store.get(id) : undefined;
  }
  private message(session: FactorySession, author: FactorySession["messages"][number]["author"], text: string) {
    session.messages.push({ at: now(), author, text });
  }
  private reconcile(session: FactorySession) {
    const run = this.run(session);
    if (run && ["buildout", "workbench_review"].includes(session.stage)) {
      const stage = ["implementing", "remediating"].includes(run.status) ? "buildout" : "workbench_review";
      if (stage !== session.stage) { session.stage = stage; this.store.save(session); }
    }
  }
  list() {
    for (const session of this.store.list()) this.reconcile(session);
    return this.store.list();
  }
  async view(id: string): Promise<SessionView> {
    const session = this.store.get(id);
    this.reconcile(session);
    let revision: string | undefined;
    let revisionError: string | undefined;
    if (session.projectPath) {
      try { revision = await projectRevision(session.projectPath); }
      catch (error) { revisionError = error instanceof Error ? error.message : String(error); }
    }
    const view: SessionView = {
      ...session, run: this.run(session),
      projectRevision: revision, projectRevisionError: revisionError,
      guidance: this.guidance.list(),
    };
    const latest = session.revisions.at(-1);
    if (["buildout", "workbench_review"].includes(session.stage) &&
        latest?.approvedAt && !latest.stale && this.cycle(session).specificationRevision === latest.number &&
        workflowStatus(view).handoff?.kind === "ready") {
      session.stage = view.stage = "run_assess";
      this.message(session, "system", "Alignment has current successful checks and no blocking review findings. Entered Evaluate automatically; advisories remain visible. Hands-on assessment and acceptance are still human decisions.");
      this.store.save(session);
      view.updatedAt = session.updatedAt;
    }
    view.bridgeVersion = createHash("sha256").update(JSON.stringify({
      stage: view.stage, notes: view.notes, messages: view.messages.length,
      // Transport locks must not invalidate the request they are checking.
      operation: this.operations.has(id) ? view.operation : undefined,
      cycle: this.cycle(session), revision: view.revisions.at(-1), improvements: view.improvements,
      run: view.run && { id: view.run.id, status: view.run.status, round: view.run.round },
      application: { status: view.application.status, startedAt: view.application.startedAt },
      corrections: view.corrections, runtimeEvidence: view.runtimeEvidence,
      projectRevision: view.projectRevision, projectRevisionError: view.projectRevisionError,
      guidance: view.guidance,
    })).digest("hex");
    return view;
  }
  async bridge(id: string): Promise<BridgeState> {
    const session = this.store.get(id);
    session.copilot ??= { lastSeenAt: now(), requests: [] };
    session.copilot.lastSeenAt = now();
    this.store.save(session);
    const view = await this.view(id);
    return { version: view.bridgeVersion!, session: view, workflowProtocol };
  }
  private async requireBridgeVersion(id: string, version: string) {
    const view = await this.view(id);
    if (view.bridgeVersion !== version) throw new Error("Session changed. Read the live session again before publishing or proposing an action.");
    return view;
  }
  async bridgeCommand(id: string, value: unknown): Promise<BridgeState> {
    const command = bridgeCommandSchema.parse(value);
    const session = this.store.get(id);
    if (command.type === "request" && command.action.type === "cancel_build") {
      if (session.operation) throw new Error("A session operation is already running.");
    } else if (command.type === "exchange" && command.consultation === undefined && command.cycleObjective === undefined) {
      if (session.operation) throw new Error("A session operation is already running.");
    } else this.requireIdle(session);
    session.operation = "copilot";
    this.store.save(session);
    try {
      const current = await this.requireBridgeVersion(id, command.expectedVersion);
      session.copilot ??= { lastSeenAt: now(), requests: [] };
      session.copilot.lastSeenAt = now();
      switch (command.type) {
        case "begin_specification":
          this.requireSpecEditable(session);
          if (!session.notes.trim()) throw new Error("Record the consultation first.");
          if (session.revisions.at(-1)?.approvedAt) throw new Error("Reopen the approved contract before drafting.");
          session.stage = "generation";
          break;
        case "exchange": {
          if (command.consultation !== undefined || command.cycleObjective !== undefined) {
            this.requireSpecEditable(session);
            if (session.revisions.at(-1)?.approvedAt) throw new Error("Reopen architecture review before changing approved inputs.");
            const changed = command.consultation !== undefined && command.consultation !== session.notes ||
              command.cycleObjective !== undefined && command.cycleObjective !== this.cycle(session).objective;
            if (changed && session.revisions.length) session.revisions.at(-1)!.stale = true;
            if (command.consultation !== undefined) session.notes = command.consultation;
            if (command.cycleObjective !== undefined) this.cycle(session).objective = command.cycleObjective;
          }
          const author = session.stage === "kaizen" ? "kaizen" : ["consultation", "generation", "architecture_review"].includes(session.stage) ? "architect" : "copilot";
          session.messages.push(
            { at: now(), author: "human", text: command.userMessage, origin: "copilot" },
            { at: now(), author, text: command.assistantMessage, origin: "copilot" },
          );
          break;
        }
        case "specification": {
          this.requireSpecEditable(session);
          this.requireNoApplication(session);
          if (!session.notes.trim()) throw new Error("Record the consultation first.");
          if (session.revisions.at(-1)?.approvedAt) throw new Error("Reopen the approved contract before publishing another draft.");
          const draft = validateSpecDraft({
            format: "devr-spec-draft", version: 1, sources: this.evidence(session), specification: command.specification,
          });
          session.revisions.push({ number: session.revisions.length + 1, at: now(), draft });
          session.stage = "architecture_review";
          session.messages.push({ at: now(), author: "architect", origin: "copilot",
            text: `Copilot published specification revision ${session.revisions.length}. It is a draft, not approval or execution consent.` });
          break;
        }
        case "improvement": {
          this.requireAssessment(session);
          if (!session.messages.some((entry) => entry.author === "kaizen" && entry.at >= this.cycle(session).assessment!.at)) {
            throw new Error("Discuss lessons before publishing an improvement draft.");
          }
          session.improvements.push({ ...command.proposal, id: randomUUID(), at: now(),
            cycle: this.cycle(session).number, status: "proposed" });
          session.messages.push({ at: now(), author: "kaizen", origin: "copilot",
            text: `Copilot proposed an improvement: ${command.proposal.title}. No guidance was adopted.` });
          break;
        }
        case "request": {
          this.validateBridgeIntent(session, command.action);
          const existing = session.copilot.requests.find((item) => item.status === "pending" &&
            item.basis === command.expectedVersion && JSON.stringify(item.action) === JSON.stringify(command.action));
          if (!existing) {
            if (session.copilot.requests.filter((item) => item.status === "pending").length >= 10) throw new Error("Resolve pending Copilot requests before adding more.");
            session.copilot.requests.push({
              id: randomUUID(), at: now(), basis: command.expectedVersion, reason: command.reason,
              action: command.action, projectRevision: current.projectRevision, runId: current.run?.id, status: "pending",
            });
          }
          break;
        }
      }
      delete session.error;
    } finally {
      delete session.operation;
      this.store.save(session);
    }
    return this.bridge(id);
  }
  private validateBridgeIntent(session: FactorySession, action: BridgeIntent) {
    const stage = session.stage;
    const latest = session.revisions.at(-1);
    const run = this.run(session);
    switch (action.type) {
      case "approve_spec":
        if (stage !== "architecture_review" || !latest || latest.number !== action.revision || latest.stale || latest.approvedAt) throw new Error("Choose the latest fresh, unapproved specification.");
        if (latest.draft.specification.openQuestions.some((question) => question.blocking)) throw new Error("Resolve blocking questions before requesting approval.");
        break;
      case "build":
        if (!latest?.approvedAt || this.cycle(session).specificationRevision !== latest.number || this.cycle(session).assessment) throw new Error("Approve the current specification before requesting buildout.");
        if (run?.status === "awaiting_remediation") throw new Error("Use a scoped remediation pass within this run's remaining limits, not a new buildout.");
        break;
      case "remediate":
        if (run?.status !== "awaiting_remediation") throw new Error("Remediation requires a paused review.");
        if (!latest?.approvedAt || this.cycle(session).specificationRevision !== latest.number || this.cycle(session).assessment) throw new Error("Remediation requires the current approved contract and no recorded assessment. Begin a new cycle after assessment.");
        if (run.round >= run.maxRounds) throw new Error("Remediation limit reached. Authorize a separate bounded buildout instead.");
        break;
      case "correct_documentation":
        if (run?.status !== "completed" || !session.projectPath) throw new Error("A documentation correction requires a completed run.");
        this.requireNoApplication(session);
        break;
      case "reopen_spec":
        if (!latest?.approvedAt || this.cycle(session).assessment) throw new Error("An approved contract in the current cycle is required.");
        break;
      case "inspect_run":
        if (!run || !["buildout", "workbench_review", "run_assess"].includes(stage)) throw new Error("Inspect a stopped buildout first.");
        break;
      case "start_project": case "assess":
        if (stage !== "run_assess") throw new Error("This action belongs to Run & Assess.");
        break;
      case "verify_readiness":
        if (session.application.status !== "running" || !session.application.projectRevision) throw new Error("Start a revision-bound managed application before checking readiness.");
        break;
      case "adopt_improvement":
        this.requireAssessment(session);
        if (!session.improvements.some((item) => item.id === action.proposalId && item.status === "proposed" && item.cycle === this.cycle(session).number)) throw new Error("Choose a current-cycle improvement proposal.");
        break;
      case "next_cycle":
        this.requireAssessment(session);
        break;
      case "cancel_build":
        if (!run) throw new Error("No buildout exists.");
        break;
      case "acknowledge_project_stopped":
        if (!["interrupted", "stop_unconfirmed"].includes(session.application.status)) throw new Error("Only an interrupted or unconfirmed application needs external-stop confirmation.");
        break;
      case "stop_project": break;
    }
  }
  async bridgeDecision(id: string, requestId: string, value: unknown) {
    const decision = bridgeDecisionSchema.parse(value);
    const session = this.store.get(id);
    const request = session.copilot?.requests.find((item) => item.id === requestId);
    if (!request || request.status !== "pending") throw new Error("Choose a pending Copilot request.");
    if (session.operation) throw new Error("A session operation is already running.");
    if (decision.decision === "reject") {
      request.status = "rejected"; request.resolvedAt = now(); this.store.save(session);
      return this.view(id);
    }
    if (request.action.type !== "cancel_build") this.requireIdle(session);
    session.operation = "confirming_copilot_request";
    this.store.save(session);
    try {
      await this.requireBridgeVersion(id, request.basis);
      this.validateBridgeIntent(session, request.action);
      if (request.action.type === "cancel_build") {
        this.manager.cancel(request.runId!);
        await this.manager.wait(request.runId!);
      } else await this.apply(session, this.bridgeAction(request));
      request.status = "approved";
      delete request.error;
      this.message(session, "human", `Confirmed Copilot request ${request.id}: ${request.action.type}.`);
    } catch (error) {
      request.status = "failed";
      request.error = error instanceof Error ? error.message : String(error);
      throw error;
    } finally {
      request.resolvedAt = now();
      if (!this.operations.has(id)) delete session.operation;
      this.store.save(session);
    }
    return this.view(id);
  }
  private bridgeAction(request: BridgeRequest): SessionAction {
    switch (request.action.type) {
      case "build": return { ...request.action, executionConsent: true, expectedRevision: request.projectRevision };
      case "remediate": case "start_project": case "correct_documentation":
        if (!request.projectRevision) throw new Error("No inspected project revision is bound to this request.");
        return { ...request.action, executionConsent: true, expectedRevision: request.projectRevision };
      default: return request.action;
    }
  }
  async create(value: unknown) {
    const input = createSessionSchema.parse(value);
    const session: FactorySession = {
      ...input, id: randomUUID(), stage: "consultation", createdAt: now(), updatedAt: now(),
      revisions: [], cycles: [{ number: 1, objective: input.title, startedAt: now(), runIds: [] }],
      messages: [], improvements: [], application: { status: "stopped", output: "" },
    };
    if (input.notes) this.message(session, "human", input.notes);
    this.store.save(session);
    return this.view(session.id);
  }
  async cancelOperation(id: string, value: unknown) {
    const input = z.object({ expectedVersion: z.string(), operation: z.string() }).strict().parse(value);
    await this.requireBridgeVersion(id, input.expectedVersion);
    const session = this.store.get(id);
    const controller = this.operations.get(id);
    if (!controller || session.operation !== input.operation) throw new Error("The requested operation is no longer active. Read current status.");
    controller.abort();
    this.message(session, "human", `Requested cancellation of ${input.operation}. Saved history is retained.`);
    this.store.save(session);
    return this.view(id);
  }
  private requireIdle(session: FactorySession) {
    if (session.operation) throw new Error("A session operation is already running.");
    const run = this.run(session);
    if (run && activeStatuses.includes(run.status)) throw new Error("Wait for buildout to stop or cancel it first.");
  }
  private requireNoApplication(session: FactorySession) {
    if (running(session)) throw new Error("Stop the project application before changing the project or entering another cycle.");
  }
  private async revisionMatches(session: FactorySession, expected?: string) {
    if (!session.projectPath) throw new Error("No generated project exists yet.");
    const actual = await projectRevision(session.projectPath);
    if (!expected || expected !== actual) throw new Error("Project changed. Refresh and inspect the current revision before authorizing execution.");
    return actual;
  }
  private requireAssessment(session: FactorySession) {
    if (!this.cycle(session).assessment) throw new Error("Evaluate the project before entering Reflect.");
    if (session.stage !== "kaizen") throw new Error("Enter Reflect before discussing or adopting improvements.");
  }
  private evidence(session: FactorySession) {
    const content = `Cycle ${this.cycle(session).number} objective: ${this.cycle(session).objective}\n${session.notes}\n${session.messages.filter((message) => message.author === "human").map((message) => message.text).join("\n")}`;
    return [{ id: "D1", label: `Session ${session.title}: supplied design and human discussion`, kind: "discussion" as const,
      sha256: createHash("sha256").update(content).digest("hex") }];
  }
  private requireSpecEditable(session: FactorySession) {
    if (!["consultation", "generation", "architecture_review"].includes(session.stage)) {
      throw new Error("Explicitly reopen architecture review before changing the specification.");
    }
  }
  private async apply(session: FactorySession, action: SessionAction) {
    const cycle = this.cycle(session);
    switch (action.type) {
      case "approve_spec": {
        if (session.stage !== "architecture_review") throw new Error("Approve specifications in architecture review.");
        const revision = session.revisions.at(-1);
        if (!revision || action.revision !== revision.number) throw new Error("Only the latest specification revision may be approved.");
        if (revision.stale) throw new Error("Consultation inputs changed. Regenerate the specification before approval.");
        validateSpecPackage({
          ...revision.draft, format: "devr-spec", approval: "human", approvedAt: now(),
        });
        revision.approvedAt ??= now();
        cycle.specificationRevision = revision.number;
        this.message(session, "human", `Approved specification revision ${revision.number}. This is not host execution consent.`);
        return;
      }
      case "build": {
        this.validateBridgeIntent(session, action);
        this.requireNoApplication(session);
        if (this.operations.size) throw new Error("Another factory phase is running.");
        if (cycle.assessment) throw new Error("Begin a new cycle before another buildout.");
        const revision = session.revisions.at(-1);
        if (!revision?.approvedAt || cycle.specificationRevision !== revision.number) throw new Error("Approve the latest specification first.");
        const pkg = validateSpecPackage({ ...revision.draft, format: "devr-spec", approval: "human", approvedAt: revision.approvedAt });
        const priorRunId = session.cycles.flatMap((item) => item.runIds).at(-1);
        const run = await this.manager.startSessionBuild(pkg, {
          ...action, model: session.model, previousRunId: priorRunId,
        });
        session.projectPath = run.projectPath;
        cycle.runIds.push(run.id);
        session.stage = "buildout";
        this.message(session, "human", `Authorized ${action.mode} buildout: ${action.objective}. Limits: ${action.maxRounds} repair round(s), ${action.maxMinutes} minute(s).`);
        return;
      }
      case "remediate": {
        this.validateBridgeIntent(session, action);
        this.requireNoApplication(session);
        if (this.operations.size) throw new Error("Another factory phase is running.");
        const run = this.run(session);
        if (!run) throw new Error("No buildout exists.");
        await this.manager.resumeSessionBuild(run.id, action);
        session.stage = "buildout";
        this.message(session, "human", `Authorized remediation: ${action.notes}`);
        return;
      }
      case "correct_documentation": {
        this.validateBridgeIntent(session, action);
        if (this.manager.busy || this.operations.size) throw new Error("Another factory phase is running.");
        const controller = new AbortController();
        this.operations.set(session.id, controller);
        session.operation = "documentation-correction";
        let launched = false;
        try {
          const revision = await this.revisionMatches(session, action.expectedRevision);
          const source = await projectSource(session.projectPath!);
          if (action.files.some((file) => !source.has(file))) throw new Error("Choose existing documentation paths with their exact project spelling.");
          const history = path.join(this.store.directory, "..", "history", session.id, "corrections", randomUUID());
          const before = await snapshotProject(session.projectPath!, history, "Before authorized documentation correction", 1, revision);
          controller.signal.throwIfAborted();
          const correction = { id: randomUUID(), runId: this.run(session)!.id, at: now(), objective: action.objective,
            files: action.files, beforeRevision: revision, status: "running" as const, snapshots: [before] };
          (session.corrections ??= []).push(correction);
          this.message(session, "human", `Authorized documentation-only correction: ${action.objective}. Files: ${action.files.join(", ")}. Maximum two minutes; no commands or fresh build/review claims.`);
          this.store.save(session);
          const timer = setTimeout(() => controller.abort(new Error("Documentation correction exceeded its two-minute limit.")), 120000);
          const job = correctDocumentation({ correction, root: session.projectPath!, history, model: session.model,
            approvedContract: this.run(session)!.specification ?? this.run(session)!.approvedDesign,
            driver: this.driver, signal: controller.signal, save: () => this.store.save(session) })
            .finally(() => {
              clearTimeout(timer);
              this.operations.delete(session.id);
              this.correctionJobs.delete(session.id);
              delete session.operation;
              this.store.save(session);
            });
          this.correctionJobs.set(session.id, job);
          launched = true;
        } finally {
          if (!launched) { this.operations.delete(session.id); delete session.operation; }
        }
        return;
      }
      case "reopen_spec": {
        this.requireNoApplication(session);
        if (cycle.assessment) throw new Error("Begin the next cycle before reopening architecture.");
        const revision = session.revisions.at(-1);
        if (!revision) throw new Error("Generate a specification first.");
        if (!revision.approvedAt) throw new Error("Architecture review is already open. Revise the unapproved specification.");
        session.revisions.push({ number: session.revisions.length + 1, at: now(), draft: structuredClone(revision.draft) });
        delete cycle.specificationRevision;
        session.stage = "architecture_review";
        this.message(session, "human", `Reopened architecture review: ${action.reason}`);
        return;
      }
      case "inspect_run": {
        if (!this.run(session) || !["buildout", "workbench_review", "run_assess"].includes(session.stage)) throw new Error("A stopped buildout is required.");
        session.stage = "run_assess";
        return;
      }
      case "start_project":
        if (session.stage !== "run_assess") throw new Error("Launch the project from Run & Assess.");
        this.requireNoApplication(session);
        await this.revisionMatches(session, action.expectedRevision);
        await this.runner.start(session, action.expectedRevision);
        return;
      case "verify_readiness": {
        this.validateBridgeIntent(session, action);
        const revision = await this.revisionMatches(session, session.application.projectRevision);
        const { type: _type, ...criteria } = action;
        const startedAt = session.application.startedAt;
        const result = await probeHttp(criteria);
        if (await projectRevision(session.projectPath!) !== revision || session.application.status !== "running" || session.application.startedAt !== startedAt) {
          result.outcome = "failed";
          result.details = "Source or application changed during the HTTP check. No current readiness is established.";
        }
        (session.runtimeEvidence ??= []).push({ ...criteria, ...result, id: randomUUID(), at: now(),
          observer: "factory", kind: "readiness", projectRevision: revision, startedAt });
        return;
      }
      case "stop_project":
        await this.runner.stop(session);
        return;
      case "acknowledge_project_stopped":
        if (!["interrupted", "stop_unconfirmed"].includes(session.application.status)) throw new Error("Only an interrupted or unconfirmed application needs external-stop confirmation.");
        session.application.status = "stopped";
        session.application.output += "\nHuman confirmed that the previous application was stopped externally.\n";
        this.message(session, "human", "Confirmed the pre-restart project application was stopped externally.");
        return;
      case "assess": {
        if (session.stage !== "run_assess") throw new Error("Record hands-on observations in Run & Assess.");
        const revision = await projectRevision(session.projectPath!);
        cycle.assessment = { at: now(), observations: action.observations, outcome: action.outcome, commands: action.commands, projectRevision: revision };
        this.message(session, "human", `Run & Assess (${action.outcome}); commands: ${action.commands}\n${action.observations}`);
        session.stage = "kaizen";
        return;
      }
      case "adopt_improvement": {
        this.requireAssessment(session);
        const proposal = session.improvements.find((item) => item.id === action.proposalId && item.cycle === cycle.number);
        if (!proposal || proposal.status !== "proposed") throw new Error("Choose a proposed improvement from this cycle.");
        if (proposal.target === "factory") this.guidance.adopt(proposal, session.id);
        proposal.status = "adopted";
        proposal.adoptedAt = now();
        this.message(session, "human", proposal.target === "factory"
          ? `Adopted factory guidance for future agent requests: ${proposal.title}. Effectiveness remains unverified.`
          : `Accepted project-specific lesson for the next specification negotiation: ${proposal.title}. The current contract is unchanged.`);
        return;
      }
      case "next_cycle": {
        this.requireAssessment(session);
        this.requireNoApplication(session);
        if (!session.messages.some((message) => message.author === "kaizen" && message.at >= cycle.assessment!.at)) throw new Error("Discuss lessons in Reflect before beginning another cycle.");
        cycle.closedAt = now();
        session.cycles.push({ number: cycle.number + 1, objective: action.objective, startedAt: now(), runIds: [] });
        const last = session.revisions.at(-1);
        if (last) session.revisions.push({ number: session.revisions.length + 1, at: now(), draft: structuredClone(last.draft) });
        session.stage = "architecture_review";
        this.message(session, "human", `Cycle ${cycle.number + 1}: ${action.objective}. Review the specification before another buildout.`);
        return;
      }
      case "cancel_build": return;
    }
  }
  async files(id: string, file?: string) {
    const session = this.store.get(id);
    if (!session.projectPath) throw new Error("No generated project exists yet.");
    const workspace = new Workspace(session.projectPath);
    return file === undefined ? workspace.list() : { content: await workspace.read(file) };
  }
  async close() {
    for (const controller of this.operations.values()) controller.abort(new Error("Factory shutting down"));
    await Promise.allSettled(this.correctionJobs.values());
    await this.runner.close(this.store.list());
  }
}
