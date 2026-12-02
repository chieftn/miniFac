import { defineTool } from "@microsoft/copilot-sdk";
import { z } from "zod";
import type { DocumentationCorrection } from "../shared/process-evidence.js";
import type { SpecPackage } from "../shared/specifications.js";
import type { AgentDriver } from "./agents.js";
import { projectSource, snapshotProject, sourceRevision } from "./project-history.js";
import { Workspace } from "./workspace.js";
import { agentGuidance } from "../shared/agent-guidance.js";

export async function correctDocumentation(options: {
  correction: DocumentationCorrection; root: string; history: string; model: string;
  approvedContract: SpecPackage | string | undefined;
  driver: AgentDriver; signal: AbortSignal; save: () => void;
}) {
  const { correction, root, history, driver, signal, model, save } = options;
  const workspace = new Workspace(root, correction.beforeRevision);
  const writes: Promise<unknown>[] = [];
  let closed = false;
  let denied: Error | undefined;
  let onAbort: (() => void) | undefined;
  try {
    signal.throwIfAborted();
    const before = await projectSource(root);
    await workspace.assertUnchanged();
    const schema = z.object({ summary: z.string().min(1).max(12000) });
    const execution = driver.execute({
      role: "documentation-correction", workspace: root, model, signal, schema, log: () => {},
      instructions: agentGuidance("documentationCorrection"),
      prompt: agentGuidance("documentationTask", {
        objective: correction.objective, files: JSON.stringify(correction.files),
        approvedContract: JSON.stringify(options.approvedContract),
      }),
      tools: [
        ...workspace.readTools(signal),
        defineTool("project_write", {
          description: "Replace only an explicitly authorized existing documentation file.",
          parameters: z.object({ path: z.string(), content: z.string() }), skipPermission: true,
          handler: async ({ path: file, content }) => {
            signal.throwIfAborted();
            if (closed) throw new Error("This correction has ended.");
            if (!correction.files.includes(file.replaceAll("\\", "/"))) {
              denied = new Error(`Not an authorized documentation file: ${file}`);
              throw denied;
            }
            const write = workspace.write(file, content, signal);
            writes.push(write);
            return write;
          },
        }),
      ],
    });
    const response = await Promise.race([execution, new Promise<never>((_, reject) => {
      onAbort = () => reject(signal.reason);
      signal.addEventListener("abort", onAbort, { once: true });
      if (signal.aborted) onAbort();
    })]);
    closed = true;
    const results = await Promise.allSettled(writes);
    signal.throwIfAborted();
    if (denied) throw denied;
    const failure = results.find((result) => result.status === "rejected");
    if (failure?.status === "rejected") throw failure.reason;
    await workspace.assertUnchanged();
    const after = await projectSource(root);
    const changedFiles = [...new Set([...before.keys(), ...after.keys()])].filter((file) => {
      const left = before.get(file), right = after.get(file);
      return !left || !right || !left.equals(right);
    });
    if (changedFiles.some((file) => !correction.files.includes(file))) throw new Error("Files outside the authorized documentation changed. No fresh validation is claimed.");
    if (!changedFiles.length) throw new Error("No authorized documentation changes were made.");
    const revision = sourceRevision(after);
    const snapshot = await snapshotProject(root, history, "After documentation correction", 2, revision);
    await workspace.assertUnchanged();
    signal.throwIfAborted();
    correction.snapshots.push(snapshot);
    correction.afterRevision = revision;
    correction.summary = schema.parse(response).summary;
    correction.verification = { observer: "factory", at: new Date().toISOString(), projectRevision: revision, changedFiles,
      details: "Only authorized documentation changed. No install, build, tests or specialist reviews were rerun. Content summary is agent-reported, not human acceptance." };
    correction.status = "completed";
  } catch (error) {
    correction.status = signal.aborted && signal.reason?.name === "AbortError" ? "cancelled" : "failed";
    correction.error = error instanceof Error ? error.message : String(error);
  } finally {
    closed = true;
    if (onAbort) signal.removeEventListener("abort", onAbort);
    await Promise.allSettled(writes);
    if (correction.status !== "completed") {
      try {
        const snapshot = await snapshotProject(root, history, `After ${correction.status} correction (partial changes retained)`, 2);
        correction.snapshots.push(snapshot);
        correction.afterRevision = snapshot.revision;
      } catch (error) {
        correction.error = `${correction.error ?? ""}\nCould not capture final source: ${error instanceof Error ? error.message : String(error)}`;
      }
    }
    correction.finishedAt = new Date().toISOString();
    save();
  }
}
