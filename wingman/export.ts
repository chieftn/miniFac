import { mkdir, rename, rm, rmdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { validateSpecPackage, type SpecPackage } from "../shared/specifications.js";

const bullets = (items: string[]) => items.length ? items.map((item) => `- ${item}`).join("\n") : "- None.";
export function renderSpecifications(pkg: SpecPackage): Record<string, string> {
  const spec = pkg.specification;
  return {
    "FACTORY.md": `# ${spec.title}\n\nRead manifest.json as the authoritative machine-readable specification. This package was approved for handoff, not for code execution.\n\nRead requirements.md, architecture.md, domain-model.md, contracts.md, tasks.md and validation.md. Execute the task DAG in manifest.json, respect owned files, and verify acceptance criteria. Do not add scope. Stop and report conflicting requirements.\n\nThe factory requires explicit host-execution consent. Use Node.js/TypeScript and npm with real test and build scripts. Keep security, performance, correctness and maintainability review independent.\n`,
    "requirements.md": `# Requirements\n\n${spec.problem}\n\n## In scope\n${bullets(spec.inScope)}\n\n## Out of scope\n${bullets(spec.outOfScope)}\n\n## Constraints\n${bullets(spec.constraints)}\n\n${spec.requirements.map((requirement) => `## ${requirement.id}: ${requirement.description}\nSources: ${requirement.sourceIds.join(", ")}\n\n${bullets(requirement.acceptanceCriteria)}`).join("\n\n")}\n`,
    "architecture.md": `# Architecture\n\n## C4 context\n${spec.architecture.context}\n\n## Containers and responsibilities\n${spec.architecture.containers}\n\n## Decisions\n${spec.architecture.decisions.map((decision) => `### ${decision.decision}\n${decision.rationale}\n\nAlternatives:\n${bullets(decision.alternatives)}`).join("\n\n")}\n\n## Assumptions\n${bullets(spec.assumptions.map((assumption) => `${assumption.statement} Consequence: ${assumption.consequence}`))}\n\n## Open questions\n${bullets(spec.openQuestions.map((question) => `${question.blocking ? "BLOCKING" : "Deferred"}: ${question.question}`))}\n`,
    "domain-model.md": `# Domain model\n\n${spec.domain.entities.map((entity) => `## ${entity.name}\n### Attributes\n${bullets(entity.attributes)}\n### Invariants\n${bullets(entity.invariants)}`).join("\n\n")}\n\n## Relationships\n${bullets(spec.domain.relationships)}\n\n## Workflows\n${spec.domain.workflows.map((workflow) => `### ${workflow.name}\n${workflow.steps.map((step, index) => `${index + 1}. ${step}`).join("\n")}\n\nFailure cases:\n${bullets(workflow.failureCases)}`).join("\n\n")}\n`,
    "contracts.md": `# Contracts\n\n${spec.contracts.map((contract) => `## ${contract.name}\n**${contract.protocol}:** ${contract.operation}\n\n### Input\n${contract.input}\n\n### Output\n${contract.output}\n\n### Errors\n${bullets(contract.errors)}`).join("\n\n")}\n`,
    "tasks.md": `# Agent implementation tasks\n\nExecute dependencies before dependents. No additional features are authorized.\n\n${spec.tasks.map((task) => `## ${task.id}: ${task.title}\n${task.goal}\n\nDependencies: ${task.dependsOn.join(", ") || "None"}\nRequirements: ${task.requirementIds.join(", ")}\n\n### Owned files\n${bullets(task.ownedFiles)}\n\n### Verification\n${bullets(task.verification)}`).join("\n\n")}\n`,
    "validation.md": `# Quality and validation\n\n## Testing\n${bullets(spec.quality.testing)}\n\n## Security\n${bullets(spec.quality.security)}\n\n## Performance\n${bullets(spec.quality.performance)}\n\n## Operations and deployment\n${bullets(spec.quality.operations)}\n`,
    "manifest.json": JSON.stringify(pkg, null, 2) + "\n",
  };
}

export async function exportSpecifications(value: unknown, directory: string) {
  const pkg = validateSpecPackage(value);
  const target = path.resolve(directory);
  await mkdir(path.dirname(target), { recursive: true });
  const stage = path.join(path.dirname(target), `.wingman-${randomUUID()}`);
  await mkdir(stage);
  try {
    for (const [name, content] of Object.entries(renderSpecifications(pkg))) {
      await writeFile(path.join(stage, name), content, { encoding: "utf8", mode: 0o600, flag: "wx" });
    }
    // mkdir with no recursive flag refuses existing output, including symlinks.
    await mkdir(target);
    const moved: string[] = [];
    try {
      for (const name of Object.keys(renderSpecifications(pkg))) {
        await rename(path.join(stage, name), path.join(target, name));
        moved.push(name);
      }
    } catch (error) {
      for (const name of moved) await rm(path.join(target, name), { force: true });
      await rmdir(target).catch(() => {});
      throw error;
    }
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
  return target;
}
