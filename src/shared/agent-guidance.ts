import { readFileSync } from "node:fs";

const sources = {
  sdk: "shared/SDK.md",
  bridge: "factory-companion/AGENT.md",
  architecture: "architecture-wingman/FACTORY.md",
  implementation: "implementation/AGENT.md",
  implementationTask: "implementation/TASK.md",
  remediation: "implementation/REMEDIATION.md",
  continuation: "implementation/CONTINUATION.md",
  review: "shared/REVIEW.md",
  security: "security-reviewer/AGENT.md",
  performance: "performance-reviewer/AGENT.md",
  correctness: "correctness-reviewer/AGENT.md",
  maintainability: "maintainability-reviewer/AGENT.md",
  documentationCorrection: "documentation-correction/AGENT.md",
  documentationTask: "documentation-correction/TASK.md",
  adoptedGuidance: "shared/ADOPTED-GUIDANCE.md",
} as const;
type GuidanceName = keyof typeof sources;

const templates = new Map(Object.entries(sources).map(([name, file]) => {
  const content = readFileSync(new URL(`../../agents/${file}`, import.meta.url), "utf8")
    .replace(/\r\n/g, "\n").replace(/^---\n[\s\S]*?\n---\n+/, "").trimEnd();
  if (!content.trim()) throw new Error(`Empty agent guidance: ${file}`);
  return [name, content];
}));

export function agentGuidance(name: GuidanceName, bindings: Record<string, unknown> = {}): string {
  const template = templates.get(name);
  if (template === undefined) throw new Error(`Unknown agent guidance: ${name}`);
  const used = new Set<string>();
  const result = template.replace(/\{\{([a-zA-Z][a-zA-Z0-9_]*)\}\}/g, (_, key: string) => {
    if (!Object.hasOwn(bindings, key)) throw new Error(`Missing ${name} guidance binding: ${key}`);
    used.add(key);
    return String(bindings[key]);
  });
  for (const key of Object.keys(bindings)) {
    if (!used.has(key)) throw new Error(`Unused ${name} guidance binding: ${key}`);
  }
  return result;
}
