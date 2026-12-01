import { z } from "zod";

const text = z.string().trim().min(1).max(12000);
const id = z.string().regex(/^[A-Za-z][A-Za-z0-9-]{0,49}$/);
export const evidenceSchema = z.object({
  id,
  label: z.string().min(1).max(200),
  kind: z.enum(["text", "image", "discussion", "constraint"]),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
});
export type Evidence = z.infer<typeof evidenceSchema>;
export const specificationSchema = z.object({
  title: text,
  problem: text,
  inScope: z.array(text).min(1).max(30),
  outOfScope: z.array(text).max(30),
  constraints: z.array(text).max(30),
  requirements: z.array(z.object({
    id,
    description: text,
    acceptanceCriteria: z.array(text).min(1).max(15),
    sourceIds: z.array(id).min(1).max(30),
  })).min(1).max(40),
  assumptions: z.array(z.object({ statement: text, consequence: text })).max(30),
  openQuestions: z.array(z.object({ question: text, blocking: z.boolean() })).max(20),
  architecture: z.object({
    context: text.describe("C4 system context: actors, external systems, boundaries, and interactions."),
    containers: text.describe("Minimal components and their responsibilities; distinguish implemented from deferred."),
    decisions: z.array(z.object({
      decision: text, rationale: text, alternatives: z.array(text).min(1).max(5),
    })).min(1).max(20),
  }),
  domain: z.object({
    entities: z.array(z.object({
      name: text, attributes: z.array(text).max(30), invariants: z.array(text).max(20),
    })).max(30),
    relationships: z.array(text).max(30),
    workflows: z.array(z.object({ name: text, steps: z.array(text).min(1).max(20), failureCases: z.array(text).max(15) })).min(1).max(20),
  }),
  contracts: z.array(z.object({
    name: text,
    protocol: z.enum(["HTTP", "event", "internal"]),
    operation: text.describe("Concrete method/path, event name, or interface signature."),
    input: text.describe("Fields, types, validation, and example payload."),
    output: text.describe("Fields, types, statuses, and example payload."),
    errors: z.array(text).max(15),
  })).min(1).max(30),
  tasks: z.array(z.object({
    id, title: text, goal: text,
    dependsOn: z.array(id).max(30),
    requirementIds: z.array(id).min(1).max(40),
    ownedFiles: z.array(text).min(1).max(30),
    verification: z.array(text).min(1).max(15),
  })).min(1).max(40),
  quality: z.object({
    testing: z.array(text).min(1).max(20),
    security: z.array(text).min(1).max(20),
    performance: z.array(text).min(1).max(20),
    operations: z.array(text).min(1).max(20),
  }),
});
export type Specification = z.infer<typeof specificationSchema>;
export const specPackageSchema = z.object({
  format: z.literal("devr-spec"),
  version: z.literal(1),
  approvedAt: z.string().datetime(),
  approval: z.literal("human"),
  sources: z.array(evidenceSchema).max(100),
  specification: specificationSchema,
});
export type SpecPackage = z.infer<typeof specPackageSchema>;
export const specDraftSchema = z.object({
  format: z.literal("devr-spec-draft"),
  version: z.literal(1),
  sources: z.array(evidenceSchema).max(100),
  specification: specificationSchema,
}).strict();
export type SpecDraft = z.infer<typeof specDraftSchema>;

export function validateSpecDraft(value: unknown): SpecDraft {
  const draft = specDraftSchema.parse(value);
  validateSpecification(draft.specification, draft.sources);
  return draft;
}

export function validateSpecification(value: unknown, sources: Evidence[]): Specification {
  const spec = specificationSchema.parse(value);
  if (Buffer.byteLength(JSON.stringify(spec), "utf8") > 32000) throw new Error("Specification exceeds the 32 KB factory handoff budget. Reduce scope or verbosity.");
  const requireUnique = (ids: string[], label: string) => {
    if (new Set(ids).size !== ids.length) throw new Error(`Duplicate ${label} IDs`);
  };
  requireUnique(sources.map((source) => source.id), "source");
  requireUnique(spec.requirements.map((requirement) => requirement.id), "requirement");
  requireUnique(spec.tasks.map((task) => task.id), "task");
  const sourceIds = new Set(sources.map((source) => source.id));
  const requirementIds = new Set(spec.requirements.map((requirement) => requirement.id));
  const tasks = new Map(spec.tasks.map((task) => [task.id, task]));
  for (const requirement of spec.requirements) {
    for (const source of requirement.sourceIds) {
      if (!sourceIds.has(source)) throw new Error(`Requirement ${requirement.id} references unknown source ${source}`);
    }
  }
  const covered = new Set<string>();
  for (const task of spec.tasks) {
    for (const requirement of task.requirementIds) {
      if (!requirementIds.has(requirement)) throw new Error(`Task ${task.id} references unknown requirement ${requirement}`);
      covered.add(requirement);
    }
    for (const dependency of task.dependsOn) {
      if (!tasks.has(dependency)) throw new Error(`Task ${task.id} references unknown dependency ${dependency}`);
    }
    for (const file of task.ownedFiles) {
      const parts = file.split(/[\\/]/);
      if (/^[\\/]|^[a-z]:/i.test(file) || parts.some((part) => part === ".." || part === ".git" || part === "node_modules" || part.startsWith(".env") || part.includes(":"))) {
        throw new Error(`Task ${task.id} owns an unsafe project path: ${file}`);
      }
    }
  }
  for (const requirement of requirementIds) {
    if (!covered.has(requirement)) throw new Error(`Requirement ${requirement} has no implementation task`);
  }
  const visiting = new Set<string>();
  const done = new Set<string>();
  const visit = (taskId: string) => {
    if (visiting.has(taskId)) throw new Error("Implementation task dependencies contain a cycle");
    if (done.has(taskId)) return;
    visiting.add(taskId);
    for (const dependency of tasks.get(taskId)!.dependsOn) visit(dependency);
    visiting.delete(taskId);
    done.add(taskId);
  };
  for (const taskId of tasks.keys()) visit(taskId);
  return spec;
}

export function validateSpecPackage(value: unknown): SpecPackage {
  const pkg = specPackageSchema.parse(value);
  validateSpecification(pkg.specification, pkg.sources);
  if (pkg.specification.openQuestions.some((question) => question.blocking)) {
    throw new Error("Resolve blocking questions before approving a factory handoff.");
  }
  if (Buffer.byteLength(JSON.stringify(pkg), "utf8") > 64000) throw new Error("Specification package exceeds 64 KB.");
  return pkg;
}

export function factoryDesign(pkg: SpecPackage) {
  const formatted = JSON.stringify(pkg.specification, null, 2);
  return `# Approved architecture wingman specification\n\nFollow this specification as the authoritative contract. Do not expand scope or invent missing requirements.\nExecute tasks in dependency order; preserve acceptance criteria and declared file ownership. Report contradictions instead of guessing.\n\n${formatted.length < 38000 ? formatted : JSON.stringify(pkg.specification)}`;
}
