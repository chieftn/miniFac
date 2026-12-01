import { z } from "zod";
import type { SpecDraft } from "./specifications.js";
import type { Run } from "./types.js";
import type { BridgeRequest } from "./bridge.js";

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
export const sessionActionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("intake"), notes: z.string().trim().min(1).max(20000) }),
  z.object({ type: z.literal("generate"), feedback: z.string().trim().max(12000).default("") }),
  z.object({ type: z.literal("approve_spec"), revision: z.number().int().positive() }),
  z.object({
    type: z.literal("build"), executionConsent: z.literal(true),
    mode: z.enum(["manual", "yolo"]), maxRounds: z.number().int().min(0).max(3),
    maxMinutes: z.number().int().min(1).max(60), objective: text,
    expectedRevision: z.string().optional(),
  }),
  z.object({ type: z.literal("remediate"), executionConsent: z.literal(true), notes: text, expectedRevision: z.string() }),
  z.object({ type: z.literal("reopen_spec"), reason: text }),
  z.object({ type: z.literal("cancel_build") }),
  z.object({ type: z.literal("inspect_run") }),
  z.object({ type: z.literal("start_project"), executionConsent: z.literal(true), expectedRevision: z.string() }),
  z.object({ type: z.literal("stop_project") }),
  z.object({ type: z.literal("acknowledge_project_stopped") }),
  z.object({
    type: z.literal("assess"), observations: text, outcome: z.enum(["accepted", "changes_requested"]),
    commands: text,
  }),
  z.object({ type: z.literal("discuss"), message: text }),
  z.object({ type: z.literal("draft_improvement"), request: text }),
  z.object({ type: z.literal("adopt_improvement"), proposalId: z.string() }),
  z.object({ type: z.literal("next_cycle"), objective: text }),
]);
export type SessionAction = z.infer<typeof sessionActionSchema>;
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
  status: "stopped" | "starting" | "running" | "exited" | "interrupted";
  output: string; startedAt?: string; exitCode?: number;
};
export type FactorySession = {
  id: string; title: string; notes: string; model: string; stage: SessionStage;
  createdAt: string; updatedAt: string; projectPath?: string;
  revisions: SpecRevision[]; cycles: Cycle[]; messages: SessionMessage[]; improvements: Improvement[];
  operation?: string; error?: string; application: ProjectApplication;
  copilot?: { lastSeenAt: string; requests: BridgeRequest[] };
};
export type SessionView = FactorySession & {
  run?: Run; projectRevision?: string; projectRevisionError?: string;
  guidance: { id: string; title: string; guidance: string; adoptedAt: string }[];
  bridgeVersion?: string;
};
