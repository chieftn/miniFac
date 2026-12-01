import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, mkdir, rm, symlink, writeFile, readFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { Workspace, runNpm } from "../server/workspace.js";

test("project tools reject escapes, symlinks, secrets and dependency metadata", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "devr-workspace-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const project = path.join(root, "project");
  const outside = path.join(root, "outside");
  await mkdir(project); await mkdir(outside);
  const workspace = new Workspace(project);
  await workspace.write("src\\service.ts", "export const ready = true;");
  assert.equal(await workspace.read("src\\service.ts"), "export const ready = true;");
  for (const file of ["..\\outside\\secret", "../outside/secret", "C:\\Windows\\file", "node_modules\\x", ".git\\config", ".env", "config\\.env.local", "service.ts:stream"]) {
    await assert.rejects(() => workspace.write(file, "no"));
  }
  await symlink(outside, path.join(project, "linked"), process.platform === "win32" ? "junction" : "dir");
  await assert.rejects(() => workspace.write("linked\\secret", "no"), /Symbolic links/);
  assert.deepEqual(await workspace.list(), [path.join("src", "service.ts")]);
  await assert.rejects(() => workspace.write("large.txt", "x".repeat(120001)), /120 KB/);
});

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
