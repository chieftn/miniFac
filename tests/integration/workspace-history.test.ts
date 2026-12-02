import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { projectRevision } from "../../src/server/project-history.js";
import { Workspace } from "../../src/server/workspace.js";

test("guarded workspace serializes own writes but refuses external edits; legacy writes remain unrestricted", async (t) => {
  const root = await mkdtemp(path.join(process.cwd(), ".devr-history-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const project = path.join(root, "project");
  await mkdir(project);
  const workspace = new Workspace(project, await projectRevision(project));
  await Promise.all([workspace.write("a.ts", "a"), workspace.write("b.ts", "b")]);
  await workspace.assertUnchanged();
  await writeFile(path.join(project, "a.ts"), "manual edit");
  await assert.rejects(workspace.write("a.ts", "overwrite"), /conflict/);
  assert.equal(await readFile(path.join(project, "a.ts"), "utf8"), "manual edit");
  await new Workspace(project).write("a.ts", "legacy");
  assert.equal(await readFile(path.join(project, "a.ts"), "utf8"), "legacy");
});
