import { z } from "zod";
import { specificationSchema } from "./specifications.js";
import { improvementSchema, type SessionView } from "./sessions.js";
import { documentationFilesSchema, readinessSchema } from "./process-evidence.js";

const text = z.string().trim().min(1).max(12000);
export const bridgeIntentSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("approve_spec"), revision: z.number().int().positive() }).strict(),
  z.object({
    type: z.literal("build"), mode: z.enum(["manual", "yolo"]),
    maxRounds: z.number().int().min(0).max(3), maxMinutes: z.number().int().min(1).max(60), objective: text,
    repairFocus: text.optional(),
  }).strict(),
  z.object({ type: z.literal("remediate"), notes: text }).strict(),
  z.object({ type: z.literal("correct_documentation"), objective: text, files: documentationFilesSchema }).strict(),
  z.object({ type: z.literal("reopen_spec"), reason: text }).strict(),
  z.object({ type: z.literal("inspect_run") }).strict(),
  z.object({ type: z.literal("start_project") }).strict(),
  z.object({ type: z.literal("stop_project") }).strict(),
  z.object({ type: z.literal("verify_readiness"), ...readinessSchema.shape }).strict(),
  z.object({ type: z.literal("acknowledge_project_stopped") }).strict(),
  z.object({
    type: z.literal("assess"), observations: text, commands: text,
    outcome: z.enum(["accepted", "changes_requested"]),
  }).strict(),
  z.object({ type: z.literal("adopt_improvement"), proposalId: z.string().uuid() }).strict(),
  z.object({ type: z.literal("next_cycle"), objective: text }).strict(),
  z.object({ type: z.literal("cancel_build") }).strict(),
]);
export type BridgeIntent = z.infer<typeof bridgeIntentSchema>;
const version = z.string().regex(/^[a-f0-9]{64}$/);
export const bridgeCommandSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("exchange"), expectedVersion: version,
    userMessage: text, assistantMessage: text,
    consultation: z.string().trim().min(1).max(20000).optional(),
    cycleObjective: text.optional(),
  }).strict(),
  z.object({ type: z.literal("specification"), expectedVersion: version, specification: specificationSchema }).strict(),
  z.object({ type: z.literal("improvement"), expectedVersion: version, proposal: improvementSchema }).strict(),
  z.object({ type: z.literal("request"), expectedVersion: version, reason: text, action: bridgeIntentSchema }).strict(),
  z.object({ type: z.literal("begin_specification"), expectedVersion: version }).strict(),
]);
export type BridgeCommand = z.infer<typeof bridgeCommandSchema>;
export type BridgeRequest = {
  id: string; at: string; basis: string; reason: string; action: BridgeIntent;
  projectRevision?: string; runId?: string;
  status: "pending" | "approved" | "rejected" | "failed"; resolvedAt?: string; error?: string;
};
export const bridgeDecisionSchema = z.discriminatedUnion("decision", [
  z.object({ decision: z.literal("approve"), confirm: z.literal(true) }).strict(),
  z.object({ decision: z.literal("reject") }).strict(),
]);
export type BridgeState = {
  version: string; session: SessionView; workflowProtocol: number;
};
