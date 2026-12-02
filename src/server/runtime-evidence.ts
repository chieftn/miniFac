import { z } from "zod";
import { readinessSchema } from "../shared/process-evidence.js";

function refused(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const value = error as { code?: string; cause?: unknown; errors?: unknown[] };
  return value.code === "ECONNREFUSED" || !!value.cause && refused(value.cause) ||
    !!value.errors?.length && value.errors.every(refused);
}

export async function probeHttp(input: z.infer<typeof readinessSchema>, timeoutMs = 5000) {
  const criteria = readinessSchema.parse(input);
  try {
    const response = await fetch(criteria.url, { redirect: "error", signal: AbortSignal.timeout(timeoutMs), cache: "no-store" });
    let body = "";
    let bytes = 0;
    const reader = response.body?.getReader();
    try {
      const decoder = new TextDecoder();
      while (reader) {
        const next = await reader.read();
        if (next.done) { body += decoder.decode(); break; }
        bytes += next.value.byteLength;
        if (bytes > 65536) throw new Error("Response exceeds the 64 KB readiness evidence limit.");
        body += decoder.decode(next.value, { stream: true });
      }
    } finally { await reader?.cancel().catch(() => {}); }
    const matches = response.status === criteria.expectedStatus && (!criteria.expectedBody || body.includes(criteria.expectedBody));
    return { outcome: matches ? "verified" as const : "failed" as const, observedStatus: response.status,
      bodyExcerpt: body.slice(0, 4000), endpointUnavailable: false,
      details: matches ? "Observed the agreed HTTP status and body expectation. This is a point-in-time check, not human acceptance."
        : "The HTTP response did not match the agreed status or body expectation." };
  } catch (error) {
    return { outcome: "failed" as const, endpointUnavailable: refused(error),
      details: `HTTP check failed: ${error instanceof Error ? error.message : String(error)}` };
  }
}
