import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { link, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { projectRevision, snapshotProject } from "../server/project-history.js";
import { Workspace } from "../server/workspace.js";

async function fixture(t: TestContext) {
  const root = await mkdtemp(path.join(process.cwd(), ".devr-history-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const project = path.join(root, "project");
  await mkdir(project);
  return { root, project };
}

test("source revisions are deterministic, support empty projects, and exclude output, secrets and dependencies", async (t) => {
  const { root, project } = await fixture(t);
  const empty = await projectRevision(project);
  assert.match(empty, /^[a-f0-9]{64}$/);
  const other = path.join(root, "other");
  await mkdir(other);
  await writeFile(path.join(project, "b.ts"), "b");
  await writeFile(path.join(project, "a.ts"), "a");
  await writeFile(path.join(other, "a.ts"), "a");
  await writeFile(path.join(other, "b.ts"), "b");
  const revision = await projectRevision(project);
  assert.notEqual(revision, empty);
  assert.equal(revision, await projectRevision(other));
  for (const name of ["node_modules", "dist", ".git"]) {
    await mkdir(path.join(project, name));
    await writeFile(path.join(project, name, "ignored"), "x".repeat(120001));
  }
  await writeFile(path.join(project, ".env.local"), "secret");
  assert.equal(await projectRevision(project), revision);
  await writeFile(path.join(project, "a.ts"), "changed");
  assert.notEqual(await projectRevision(project), revision);
});

test("history preserves immutable source versions and refuses recursive or stale snapshots", async (t) => {
  const { root, project } = await fixture(t);
  const history = path.join(root, "history");
  await writeFile(path.join(project, "manual.txt"), "first");
  const first = await snapshotProject(project, history, "Before build", 1, await projectRevision(project));
  await writeFile(path.join(project, "manual.txt"), "second");
  const second = await snapshotProject(project, history, "After manual edits", 2);
  assert.notEqual(first.directory, second.directory);
  assert.equal(await readFile(path.join(first.directory, "manual.txt"), "utf8"), "first");
  assert.equal(await readFile(path.join(second.directory, "manual.txt"), "utf8"), "second");
  assert.equal(await projectRevision(first.directory), first.revision);
  await assert.rejects(snapshotProject(project, history, "Stale", 3, first.revision), /conflict/);
  assert.equal((await readdir(history)).length, 2);
  await assert.rejects(snapshotProject(project, path.join(project, "history"), "Recursive", 3), /outside/);
});

test("revision hashing refuses source symlinks, oversized files, excess depth and file count instead of truncating", async (t) => {
  for (const kind of ["symlink", "hardlink", "size", "depth", "count"] as const) {
    const { root, project } = await fixture(t);
    if (kind === "symlink") {
      await mkdir(path.join(root, "outside"));
      await symlink(path.join(root, "outside"), path.join(project, "linked"), process.platform === "win32" ? "junction" : "dir");
    }
    if (kind === "size") await writeFile(path.join(project, "large.ts"), "x".repeat(120001));
    if (kind === "hardlink") {
      await writeFile(path.join(root, "outside.txt"), "not source");
      await link(path.join(root, "outside.txt"), path.join(project, "linked.txt"));
    }
    if (kind === "depth") await mkdir(path.join(project, ...Array.from({ length: 9 }, () => "deep")), { recursive: true });
    if (kind === "count") {
      for (let index = 0; index < 501; index++) await writeFile(path.join(project, `${index}.ts`), "");
    }
    await assert.rejects(projectRevision(project), /Symbolic links|hardlinked|limit/);
  }
});

test("guarded workspace serializes own writes but refuses external edits; legacy writes remain unrestricted", async (t) => {
  const { project } = await fixture(t);
  const workspace = new Workspace(project, await projectRevision(project));
  await Promise.all([workspace.write("a.ts", "a"), workspace.write("b.ts", "b")]);
  await workspace.assertUnchanged();
  await writeFile(path.join(project, "a.ts"), "manual edit");
  await assert.rejects(workspace.write("a.ts", "overwrite"), /conflict/);
  assert.equal(await readFile(path.join(project, "a.ts"), "utf8"), "manual edit");
  await new Workspace(project).write("a.ts", "legacy");
  assert.equal(await readFile(path.join(project, "a.ts"), "utf8"), "legacy");
});
