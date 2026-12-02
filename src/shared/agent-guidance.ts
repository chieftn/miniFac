import { readFileSync } from "node:fs";

const sources = {
  sdk: "sdk-worker.md",
  bridge: "factory-companion.md",
  architecture: "architecture-wingman/FACTORY.md",
  implementation: "implementation.md",
  implementationTask: "implementation-task.md",
  remediation: "remediation.md",
  continuation: "continuation.md",
  review: "review.md",
  security: "security-reviewer.md",
  performance: "performance-reviewer.md",
  correctness: "correctness-reviewer.md",
  maintainability: "maintainability-reviewer.md",
  documentationCorrection: "documentation-correction.md",
  documentationTask: "documentation-correction-task.md",
  adoptedGuidance: "adopted-guidance.md",
} as const;
type GuidanceName = keyof typeof sources;

const templates = new Map(Object.entries(sources).map(([name, file]) => {
  const content = readFileSync(new URL(`../../agents/${file}`, import.meta.url), "utf8").replace(/\r\n/g, "\n").trimEnd();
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
