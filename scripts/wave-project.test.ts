import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { watchProjectFolder } from "./wave-project.js";

async function temporary(t: TestContext) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "miniFac-unit-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

test("project explorer retries transient failures and stops watching when the CLI exits", async (t) => {
  const directory = await temporary(t);
  const warnings: string[] = [];
  const controller = new AbortController();
  let reads = 0;
  let attempts = 0;
  await watchProjectFolder({
    signal: controller.signal, pollMs: 1, warn: (message) => warnings.push(message),
    projectPath: async () => { if (++reads === 1) throw new Error("Factory restarting"); return directory; },
    open: async () => { if (++attempts === 1) throw new Error("Wave not ready"); },
  });
  assert.equal(attempts, 2);
  assert.equal(warnings.length, 1);
  const waiting = watchProjectFolder({
    signal: controller.signal, pollMs: 10000, warn: assert.fail,
    projectPath: async () => undefined, open: async () => assert.fail("no project exists"),
  });
  controller.abort();
  await waiting;
});
