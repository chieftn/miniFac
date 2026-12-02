import { readFileSync, readdirSync } from "node:fs";
import { agentGuidance } from "../../src/shared/agent-guidance.js";

const root = new URL("./", import.meta.url);
const procedures = readdirSync(new URL("skills/", root)).sort().map((name) =>
  readFileSync(new URL(`skills/${name}/SKILL.md`, root), "utf8"),
).join("\n\n");

export const wingmanInstructions = agentGuidance("architecture", {
  role: readFileSync(new URL("AGENT.md", root), "utf8"), procedures,
}) + "\n";
