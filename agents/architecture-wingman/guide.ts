import { readFileSync, readdirSync } from "node:fs";

const root = new URL("./", import.meta.url);
const procedures = readdirSync(new URL("skills/", root)).sort().map((name) =>
  readFileSync(new URL(`skills/${name}/SKILL.md`, root), "utf8"),
).join("\n\n");

export const wingmanInstructions = readFileSync(new URL("AGENT.md", root), "utf8") + `

CANONICAL SKILL PROCEDURES (apply selectively)
${procedures}

CLI FACTORY CONTRACT
Discuss and clarify here in the human's native Copilot CLI conversation. Draft only when requested.
Use factory_begin_specification and factory_publish_specification to record an unapproved specification.
Require only Node.js/TypeScript/npm features supported by the current factory. Native human confirmation
is a separate approval gate; publishing or exporting a draft never grants host-execution consent.
`;
