import { bridgeIntentSchema } from "../../src/shared/bridge.js";
import type { Specification } from "../../src/shared/specifications.js";
import type { Sessions } from "../../src/server/sessions.js";

export async function publishSpecification(sessions: Sessions, id: string, specification: Specification) {
  const state = await sessions.bridge(id);
  return (await sessions.bridgeCommand(id, { type: "specification", expectedVersion: state.version, specification })).session;
}

export async function recordExchange(sessions: Sessions, id: string, userMessage: string, assistantMessage: string, consultation?: string) {
  const state = await sessions.bridge(id);
  return (await sessions.bridgeCommand(id, { type: "exchange", expectedVersion: state.version,
    userMessage, assistantMessage, ...(consultation === undefined ? {} : { consultation }) })).session;
}

export async function publishImprovement(sessions: Sessions, id: string) {
  const state = await sessions.bridge(id);
  return (await sessions.bridgeCommand(id, { type: "improvement", expectedVersion: state.version,
    proposal: { title: "Check rejection criteria", target: "factory", evidence: "Cycle review and human exercise exposed missing validation.",
      lesson: "Success-only criteria miss invalid inputs.", guidance: "Require explicit invalid-input acceptance criteria when applicable; compare future review findings against this cycle." } })).session;
}

// Simulate the native client's confirmed decision while exercising the same backend proposal and binding gates.
export async function confirmAction(sessions: Sessions, id: string, value: Record<string, unknown>) {
  const { executionConsent, expectedRevision, ...intent } = value;
  if ("executionConsent" in value && executionConsent !== true) throw new Error("Explicit executionConsent must be true.");
  const state = await sessions.bridge(id);
  if (expectedRevision !== undefined && expectedRevision !== state.session.projectRevision) throw new Error("Project changed. Inspect the current revision.");
  const action = bridgeIntentSchema.parse(intent);
  const saved = await sessions.bridgeCommand(id, { type: "request", expectedVersion: state.version,
    reason: "Deterministic native-confirmation fixture; not a real human approval.", action });
  const request = saved.session.copilot!.requests.find((item) => item.status === "pending" && item.basis === state.version &&
    JSON.stringify(item.action) === JSON.stringify(action))!;
  return sessions.bridgeDecision(id, request.id, { decision: "approve", confirm: true });
}
