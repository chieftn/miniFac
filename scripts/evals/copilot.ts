import { CopilotClient, RuntimeConnection, defineTool, type SessionToolOptions } from "@microsoft/copilot-sdk";
import path from "node:path";
import os from "node:os";
import { z } from "zod";
import { ExecutionError, judgmentSchema, type Execution } from "./framework.js";

type Tools = NonNullable<SessionToolOptions["definitions"]>[number][];
type Client = Pick<CopilotClient, "start" | "createSession" | "stop">;
type Request = {
  instructions: string;
  turns: string[];
  model: string;
  workspace: string;
  timeoutSeconds: number;
  guidance?: Record<string, string>;
  judge?: boolean;
};

export class EvalClient {
  private started = false;

  constructor(private client: Client = new CopilotClient({
    mode: "coding-agent",
    github: { useLoggedInUser: true },
    runtime: RuntimeConnection.forSpawnedStdio({
      baseDirectory: process.env.COPILOT_HOME ?? path.join(os.homedir(), ".copilot"),
      ...(process.env.COPILOT_CLI_PATH ? { path: process.env.COPILOT_CLI_PATH } : {}),
    }),
  })) {}

  async execute(request: Request): Promise<{ execution: Execution; judgment?: unknown }> {
    if (!this.started) {
      await this.client.start();
      this.started = true;
    }
    const execution: Execution = { responses: [], messages: [], tools: [], observedModels: [] };
    let judgment: unknown;
    let submissions = 0;
    const tools: Tools = [];
    if (request.guidance) tools.push(defineTool("read_guidance", {
      description: "Read a canonical architecture-wingman role, execution contract, skill, reference or schema by repository-relative path.",
      parameters: z.object({ path: z.string() }),
      skipPermission: true,
      handler: ({ path: requested }) => {
        const key = requested.replaceAll("\\", "/").replace(/^\.\//, "");
        return Object.hasOwn(request.guidance!, key) ? request.guidance![key] : "Not available in the canonical guidance allowlist.";
      },
    }));
    if (request.judge) tools.push(defineTool("submit_judgment", {
      description: "Submit the complete rubric assessment and finish.",
      parameters: judgmentSchema,
      skipPermission: true,
      handler: (value) => {
        submissions++;
        if (submissions > 1) throw new Error("Judgment was already submitted");
        judgment = judgmentSchema.parse(value);
        return "Judgment recorded. Finish without further tools.";
      },
    }));
    const session = await this.client.createSession({
      model: request.model,
      workingDirectory: request.workspace,
      enableConfigDiscovery: false,
      tools: { definitions: tools, availableTools: tools.map((tool) => `custom:${tool.name}`) },
      permissions: { onRequest: () => ({ kind: "denied-interactively-by-user" }) },
      instructions: { skipCustomInstructions: true },
      agents: { includedBuiltinAgents: [], definitions: [] },
      skills: { enabled: false },
      hooks: { enableRepositoryHooks: false },
      state: {
        memory: { enabled: false }, skipEmbeddingRetrieval: true,
        embeddingCacheStorage: "in-memory", enableCrossSessionStore: false,
      },
      systemMessage: { mode: "replace", content: request.instructions },
    });
    const unsubscribe = session.on((event) => {
      if (event.type === "assistant.message") execution.messages.push(event.data.content);
      if (event.type === "tool.execution_start") {
        execution.tools.push({ tool: event.data.toolName, arguments: event.data.arguments });
      }
      if (event.type === "assistant.usage" && event.data.model && !execution.observedModels.includes(event.data.model)) {
        execution.observedModels.push(event.data.model);
      }
    });
    const deadline = Date.now() + request.timeoutSeconds * 1000;
    try {
      for (const prompt of request.turns) {
        const remaining = deadline - Date.now();
        if (remaining <= 0) throw new Error("Eval trial timed out");
        const response = await session.sendAndWait({ prompt }, remaining);
        execution.responses.push(response?.data.content ?? "");
      }
      if (request.judge && submissions !== 1) throw new Error("Judge must submit exactly one judgment");
      return { execution, judgment };
    } catch (error) {
      throw new ExecutionError(error instanceof Error ? error.message : String(error), execution);
    } finally {
      unsubscribe();
      await session.abort().catch(() => {});
      await session.disconnect();
    }
  }

  async close() {
    if (this.started) await this.client.stop();
  }
}
