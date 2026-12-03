import { z } from "zod";
import type { SpecPackage } from "./specifications.js";

export const reviewers = ["security", "performance", "correctness", "maintainability"] as const;
export type Reviewer = (typeof reviewers)[number];
export type Architecture = {
  summary: string; design: string; acceptanceCriteria: string[]; risks: string[]; questions: string[];
};
export const findingSchema = z.object({
  severity: z.enum(["critical", "high", "medium", "low"]),
  title: z.string().min(1),
  file: z.string().min(1),
  line: z.number().int().positive(),
  evidence: z.string().min(1),
  recommendation: z.string().min(1),
});
export const reviewSchema = z.object({
  summary: z.string().min(1),
  findings: z.array(findingSchema).max(40),
});
export type Review = z.infer<typeof reviewSchema>;
export type ReviewRound = { round: number; reports: Partial<Record<Reviewer, Review>>; projectRevision?: string; observer?: "agent"; at?: string };
export type Status = "architecting" | "awaiting_approval" | "awaiting_remediation" | "implementing" | "reviewing" | "remediating" | "completed" | "blocked" | "failed" | "cancelled" | "interrupted";
export type Check = { command: string; exitCode: number; output: string; round: number; at: string; projectRevision?: string; observer?: "factory" };
export type RunEvent = { at: string; agent: string; message: string };
export type Run = {
  id: string;
  brief: string;
  model: string;
  maxRounds: number;
  status: Status;
  createdAt: string;
  updatedAt: string;
  projectPath: string;
  architecture?: Architecture;
  specification?: SpecPackage;
  approvedDesign?: string;
  approvalNotes?: string;
  approvedAt?: string;
  executionConsent?: boolean;
  execution?: { mode: "manual" | "yolo"; maxMinutes: number; objective: string; repairFocus?: string };
  continuationOf?: string;
  runInstructions?: string;
  snapshots?: { id: string; at: string; label: string; revision: string; directory: string }[];
  stopReason?: string;
  round: number;
  reviews: ReviewRound[];
  checks: Check[];
  events: RunEvent[];
  error?: string;
};
export const activeStatuses: Status[] = ["architecting", "implementing", "reviewing", "remediating"];
export function blockingFindings(reports: Partial<Record<Reviewer, Review>>) {
  return Object.values(reports).flatMap((report) => report?.findings ?? []).filter((finding) => finding.severity !== "low");
}
