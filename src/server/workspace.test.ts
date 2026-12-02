import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, mkdir, rm, symlink } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { Workspace } from "./workspace.js";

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
