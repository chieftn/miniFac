import { z } from "zod";
import type { SpecDraft } from "./specifications.js";
import type { Run } from "./types.js";
import type { BridgeIntent, BridgeRequest } from "./bridge.js";
import type { DocumentationCorrection, RuntimeEvidence } from "./process-evidence.js";

export const sessionStages = [
  "consultation", "generation", "architecture_review", "buildout",
  "workbench_review", "run_assess", "kaizen",
] as const;
export type SessionStage = (typeof sessionStages)[number];
export const stageNames: Record<SessionStage, string> = {
  consultation: "Consultation", generation: "Generation", architecture_review: "Architecture review",
  buildout: "Buildout", workbench_review: "Workbench review", run_assess: "Run & assess", kaizen: "Kaizen",
};
const text = z.string().trim().min(1).max(12000);
export const createSessionSchema = z.object({
  title: z.string().trim().min(1).max(160),
  notes: z.string().trim().max(20000).default(""),
  model: z.string().trim().max(100).default(""),
});
type Authorized<T> = T extends { type: "build" } ? T & { executionConsent: true; expectedRevision?: string }
  : T extends { type: "remediate" | "correct_documentation" | "start_project" } ? T & { executionConsent: true; expectedRevision: string }
    : T;
export type SessionAction = Authorized<BridgeIntent>;
export type SessionMessage = { at: string; author: "human" | "architect" | "kaizen" | "copilot" | "system"; text: string; origin?: "copilot" };
export type SpecRevision = { number: number; at: string; draft: SpecDraft; approvedAt?: string; stale?: boolean };
export type Assessment = { at: string; observations: string; outcome: "accepted" | "changes_requested"; commands: string; projectRevision: string };
export type Cycle = {
  number: number; objective: string; startedAt: string; specificationRevision?: number; runIds: string[];
  assessment?: Assessment; closedAt?: string;
};
export const improvementSchema = z.object({
  title: text, evidence: text, lesson: text, guidance: text, target: z.enum(["factory", "specification"]),
});
export type Improvement = z.infer<typeof improvementSchema> & {
  id: string; at: string; cycle: number; status: "proposed" | "adopted"; adoptedAt?: string;
};
export type ProjectApplication = {
  status: "stopped" | "starting" | "running" | "exited" | "interrupted" | "stopping" | "stop_unconfirmed";
  output: string; startedAt?: string; exitCode?: number; projectRevision?: string;
};
export type FactorySession = {
  id: string; title: string; notes: string; model: string; stage: SessionStage;
  createdAt: string; updatedAt: string; projectPath?: string;
  revisions: SpecRevision[]; cycles: Cycle[]; messages: SessionMessage[]; improvements: Improvement[];
  operation?: string; error?: string; application: ProjectApplication;
  copilot?: { lastSeenAt: string; requests: BridgeRequest[] };
  corrections?: DocumentationCorrection[];
  runtimeEvidence?: RuntimeEvidence[];
};
export type SessionView = FactorySession & {
  run?: Run; projectRevision?: string; projectRevisionError?: string;
  guidance: { id: string; title: string; guidance: string; adoptedAt: string }[];
  bridgeVersion?: string;
};
