import { z } from "zod";

export const documentationFilesSchema = z.array(z.string().trim().min(1).max(240).transform((file) => file.replaceAll("\\", "/"))
  .refine((file) => {
    const parts = file.split("/");
    return parts.every((part) => part && part !== "." && !part.startsWith(".") && !part.includes(":")) &&
      (/^readme\.(md|txt|rst)$/i.test(file) || /^docs\/.+\.(md|txt|rst)$/i.test(file)) &&
      !parts.some((part) => /^(agents?|skills?|prompts?|instructions)$/i.test(part) ||
        /^(agents?|skill|claude|gemini|factory|copilot-instructions|instructions)(?:\.[^.]+)*\.(md|txt|rst)$/i.test(part) ||
        /\.(agent|skill|prompt|instructions)\.md$/i.test(part));
  }, "Choose a root README or a file under docs; agent instructions, source and configuration are not documentation corrections."))
  .min(1).max(10).refine((files) => new Set(files.map((file) => file.toLowerCase())).size === files.length, "Choose distinct files.");

export const readinessSchema = z.object({
  url: z.string().max(2048).refine((value) => {
    try {
      const url = new URL(value);
      return ["http:", "https:"].includes(url.protocol) &&
        ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) &&
        !url.username && !url.password && !url.hash && !url.search;
    } catch { return false; }
  }, "Use an explicit loopback HTTP(S) URL without credentials, query or fragment."),
  expectedStatus: z.number().int().min(100).max(599),
  expectedBody: z.string().min(1).max(2000).optional(),
}).strict();

export type RuntimeEvidence = {
  id: string; kind: "readiness" | "shutdown"; observer: "factory"; at: string;
  projectRevision?: string; startedAt?: string; pid?: number;
  outcome: "verified" | "failed" | "unconfirmed"; details: string;
  url?: string; expectedStatus?: number; expectedBody?: string; observedStatus?: number; bodyExcerpt?: string;
  processExited?: boolean; endpointUnavailable?: boolean;
};
export type DocumentationCorrection = {
  id: string; runId: string; at: string; finishedAt?: string; objective: string; files: string[];
  status: "running" | "completed" | "failed" | "cancelled" | "interrupted";
  beforeRevision: string; afterRevision?: string; summary?: string; error?: string;
  verification?: { observer: "factory"; at: string; projectRevision: string; changedFiles: string[]; details: string };
  snapshots: { id: string; at: string; label: string; revision: string; directory: string }[];
};

export function evidenceBinding(revision?: string, current?: string) {
  return !revision ? "unbound: source revision unknown" : !current ? "historical: current source not compared"
    : revision === current ? "current source revision" : "historical: source has changed";
}
