import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { runNpm } from "../../src/server/workspace.js";

test("validation executes real npm scripts, preserves failures, and skips lifecycle hooks", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "devr-command-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(path.join(root, "package.json"), JSON.stringify({
    name: "devr-fixture", version: "1.0.0",
    scripts: {
      postinstall: 'node -e "process.exit(88)"',
      pretest: 'node -e "process.exit(89)"',
      test: 'node -e "require(\'node:fs\').writeFileSync(\'executed.txt\', \'real assertion\')"',
      build: 'node -e "process.exit(7)"',
    },
  }));
  const signal = new AbortController().signal;
  assert.equal((await runNpm(root, "install", signal)).exitCode, 0);
  assert.equal((await runNpm(root, "test", signal)).exitCode, 0);
  assert.equal(await readFile(path.join(root, "executed.txt"), "utf8"), "real assertion");
  assert.equal((await runNpm(root, "build", signal)).exitCode, 7);
});
