import assert from "node:assert/strict";
import { test } from "node:test";
import type { CopilotClient, CreateSessionOptions, SessionEvent } from "@microsoft/copilot-sdk";
import { EvalClient } from "./copilot.js";
import { ExecutionError } from "./framework.js";

type Session = Awaited<ReturnType<CopilotClient["createSession"]>>;

function fakeRuntime(onSend?: (config: CreateSessionOptions, emit: (type: string, data: unknown) => void) => Promise<void>) {
  const configs: CreateSessionOptions[] = [];
  const state = { started: 0, stopped: 0, aborted: 0, disconnected: 0 };
  const client = {
    start: async () => { state.started++; },
    stop: async () => { state.stopped++; return []; },
    createSession: async (config: CreateSessionOptions) => {
      configs.push(config);
      let listener: ((event: SessionEvent) => void) | undefined;
      const emit = (type: string, data: unknown) => listener?.({ type, data } as SessionEvent);
      return {
        on: (handler: (event: SessionEvent) => void) => { listener = handler; return () => { listener = undefined; }; },
        sendAndWait: async ({ prompt }: { prompt: string }) => {
          await onSend?.(config, emit);
          emit("assistant.message", { content: `Response: ${prompt}` });
          emit("assistant.usage", { model: "resolved-model" });
          return { data: { content: `Response: ${prompt}` } };
        },
        abort: async () => { state.aborted++; },
        disconnect: async () => { state.disconnected++; },
      } as unknown as Session;
    },
  };
  return { client, configs, state };
}

const request = {
  instructions: "Canonical instructions.", turns: ["first", "second"],
  model: "requested-model", workspace: process.cwd(), timeoutSeconds: 30,
};

test("SDK eval sessions expose only allowlisted guidance and disable inherited capabilities", async () => {
  const runtime = fakeRuntime(async (config, emit) => {
    const tools = config.tools!.definitions!;
    assert.deepEqual(tools.map((tool) => tool.name), ["read_guidance"]);
    const context = { sessionId: "test", toolCallId: "test", toolName: "read_guidance", arguments: {} };
    const read = tools[0].handler!;
    assert.equal(await read({ path: "agents\\architecture-wingman\\AGENT.md" }, context), "Canonical role");
    assert.match(String(await read({ path: "..\\..\\.env" }, context)), /Not available/);
    emit("tool.execution_start", { toolName: "read_guidance", arguments: { path: "agents\\architecture-wingman\\AGENT.md" } });
  });
  const driver = new EvalClient(runtime.client);
  const first = await driver.execute({
    ...request, guidance: { "agents/architecture-wingman/AGENT.md": "Canonical role" },
  });
  await driver.execute({
    ...request, turns: ["new trial"], guidance: { "agents/architecture-wingman/AGENT.md": "Canonical role" },
  });
  await driver.close();
  assert.equal(runtime.configs.length, 2);
  assert.deepEqual(first.execution.responses, ["Response: first", "Response: second"]);
  assert.equal(first.execution.tools.length, 2);
  assert.deepEqual(first.execution.observedModels, ["resolved-model"]);
  const config = runtime.configs[0];
  assert.equal(config.enableConfigDiscovery, false);
  assert.deepEqual(config.tools!.availableTools, ["custom:read_guidance"]);
  assert.deepEqual(config.instructions, { skipCustomInstructions: true });
  assert.deepEqual(config.skills, { enabled: false });
  assert.deepEqual(config.hooks, { enableRepositoryHooks: false });
  assert.deepEqual(config.agents, { includedBuiltinAgents: [], definitions: [] });
  assert.equal(config.state!.memory!.enabled, false);
  assert.equal(config.state!.enableCrossSessionStore, false);
  assert.deepEqual(await config.permissions!.onRequest!({} as never, {} as never), { kind: "denied-interactively-by-user" });
  assert.deepEqual(runtime.state, { started: 1, stopped: 1, aborted: 2, disconnected: 2 });
});

test("SDK eval failures preserve partial messages and still abort/disconnect", async () => {
  const runtime = fakeRuntime(async (_config, emit) => {
    emit("assistant.message", { content: "Partial response before failure." });
    throw new Error("Runtime unavailable");
  });
  const driver = new EvalClient(runtime.client);
  await assert.rejects(driver.execute(request), (error: unknown) => {
    assert.ok(error instanceof ExecutionError);
    assert.match(error.message, /Runtime unavailable/);
    assert.deepEqual(error.execution.messages, ["Partial response before failure."]);
    return true;
  });
  await driver.close();
  assert.equal(runtime.state.aborted, 1);
  assert.equal(runtime.state.disconnected, 1);
});

test("judges cannot omit or submit multiple judgments even if tool errors are recovered", async () => {
  const value = { criteria: [{ id: "criterion", passed: true, rationale: "Reason", evidence: ["Response"] }] };
  for (const count of [0, 1, 2]) {
    const runtime = fakeRuntime(async (config) => {
      const tool = config.tools!.definitions![0];
      assert.equal(tool.name, "submit_judgment");
      for (let index = 0; index < count; index++) {
        try {
          await tool.handler!(value, { sessionId: "test", toolCallId: "test", toolName: tool.name, arguments: {} });
        } catch { /* Simulate a model continuing after a tool error. */ }
      }
    });
    const driver = new EvalClient(runtime.client);
    const pending = driver.execute({ ...request, turns: ["grade"], judge: true });
    if (count === 1) assert.deepEqual((await pending).judgment, value);
    else await assert.rejects(pending, /exactly one judgment/);
    await driver.close();
  }
});
