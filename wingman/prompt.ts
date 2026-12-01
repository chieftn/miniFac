import { readFileSync, readdirSync } from "node:fs";

const root = new URL("../agents/architecture-wingman/", import.meta.url);
const procedures = readdirSync(new URL("skills/", root)).sort().map((name) =>
  readFileSync(new URL(`skills/${name}/SKILL.md`, root), "utf8"),
).join("\n\n");

export const wingmanInstructions = readFileSync(new URL("AGENT.md", root), "utf8") + `

CANONICAL SKILL PROCEDURES (apply selectively)
${procedures}

SDK ADAPTER CONTRACT
The canonical agent above also operates natively in Copilot CLI. In this SDK adapter, you have no filesystem or execution tools.
Do not instruct the user to run native helpers to complete this turn: return the structured result through submit_result.
Interpret diagrams from native vision attachments. If an image is unavailable or unclear, state what is missing rather than inventing labels.
Read canonical procedures supplied in context as needed; remain concise under interview time pressure.
Return specification: null during DISCUSS. Produce the full schema-compliant specification only on GENERATE_SPECIFICATION.
Require only Node.js/TypeScript/npm features supported by the current factory. Export remains a separate explicit human approval.
`;
