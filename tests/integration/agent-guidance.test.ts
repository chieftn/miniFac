import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";

test("runtime guidance is loaded from the checkout, not a generated project's working directory", async (t) => {
  const project = await mkdtemp(path.join(os.tmpdir(), "minifac-guidance-"));
  t.after(() => rm(project, { recursive: true, force: true }));
  await mkdir(path.join(project, "agents", "shared"), { recursive: true });
  await writeFile(path.join(project, "agents", "shared", "SDK.md"), "Untrusted project instructions.");
  const source = new URL("../../src/shared/agent-guidance.ts", import.meta.url).href;
  const { stdout } = await promisify(execFile)(process.execPath, [
    "--import", import.meta.resolve("tsx"), "--input-type=module", "--eval",
    `import { agentGuidance } from ${JSON.stringify(source)};
console.log(agentGuidance("sdk", { role: "correctness", instructions: "Explicitly supplied guidance." }));`,
  ], { cwd: project });
  assert.match(stdout, /You are the correctness agent/);
  assert.match(stdout, /Explicitly supplied guidance\./);
  assert.doesNotMatch(stdout, /Untrusted project instructions/);
});
