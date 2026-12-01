import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { z } from "zod";
import { CopilotDriver } from "../server/agents.js";
import { Workspace } from "../server/workspace.js";
import { chromium } from "playwright";
import { WingmanSession } from "../wingman/session.js";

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
    model: process.env.DEVR_TEST_MODEL ?? "",
    signal,
    log: () => {},
  });
  assert.equal(result.value, "devr-sdk-smoke");
});

test("live wingman interprets a process picture and produces an agent-ready specification", { timeout: 180000 }, async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "devr-wingman-sdk-"));
  const driver = new CopilotDriver();
  const browser = await chromium.launch({ headless: true, ...(process.platform === "win32" ? { channel: "msedge" } : {}) });
  t.after(async () => { await browser.close(); await driver.close(); await rm(root, { recursive: true, force: true }); });
  const page = await browser.newPage({ viewport: { width: 850, height: 220 } });
  await page.setContent(`<body style="font:24px Arial;padding:20px;background:white;color:black"><h3>Submission flow</h3><p>Customer -> POST /submissions -> Validate value -> Return submission</p><p>Domain: Submission { value: nonempty string }</p></body>`);
  await page.screenshot({ path: path.join(root, "process.png") });
  const session = new WingmanSession(driver, root, process.env.DEVR_TEST_MODEL ?? "");
  await session.addFile(path.join(root, "process.png"));
  session.addConstraint("Node.js/TypeScript; 25 minutes; single-user local demonstration; no auth, database, or external services.");
  const signal = AbortSignal.timeout(150000);
  const discussion = await session.discuss("Use the pictured flow. Build POST /submissions accepting JSON {value:string}, length 1-100. Return 201 with {value}; malformed input returns 400; request body limit 4 KB. No state needs to survive requests. Use node:test and a real build script, plus startup instructions. Do not add endpoints. Latency target is unspecified; per-request work must be bounded. All constraints are confirmed; generate only when I request specs.", signal);
  assert.equal(discussion.specification, null);
  await session.specify(signal);
  assert.ok(session.draft?.contracts.some((contract) => contract.operation.includes("/submissions")));
  assert.ok(session.draft?.requirements.some((requirement) => requirement.sourceIds.includes("I1")));
  assert.ok(session.draft?.tasks.length);
});
