import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { z } from "zod";
import { CopilotDriver } from "../../src/server/agents.js";
import { Workspace } from "../../src/server/workspace.js";

test("live SDK uses the restricted project tool and returns a validated result", { timeout: 90000 }, async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "devr-sdk-"));
  const driver = new CopilotDriver();
  t.after(async () => { await driver.close(); await rm(root, { recursive: true, force: true }); });
  const workspace = new Workspace(root);
  await workspace.write("brief.txt", "devr-sdk-smoke");
  const signal = AbortSignal.timeout(60000);
  const result = await driver.execute({
    role: "SDK smoke test",
    prompt: "Read brief.txt using project_read, then call submit_result with { value: <exact contents> }. Do not guess the contents. Do not write files. Be concise.",
    schema: z.object({ value: z.literal("devr-sdk-smoke") }),
    tools: workspace.readTools(signal),
    workspace: root,
    model: process.env.MINIFAC_TEST_MODEL ?? process.env.DEVR_TEST_MODEL ?? "",
    signal,
    log: () => {},
  });
  assert.equal(result.value, "devr-sdk-smoke");
});
