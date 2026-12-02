import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { validateSpecPackage } from "../../src/shared/specifications.js";
import { exportSpecifications } from "../../src/shared/specification-export.js";
import { samplePackage } from "../fixtures/spec-fixture.js";

test("canonical specification export produces the handoff documents and never overwrites existing output", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "devr-specifications-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const target = path.join(root, "approved");
  await exportSpecifications(samplePackage(), target);
  const saved = validateSpecPackage(JSON.parse(await readFile(path.join(target, "manifest.json"), "utf8")));
  assert.equal(saved.approval, "human");
  assert.equal((await readdir(target)).length, 8);
  assert.match(await readFile(path.join(target, "tasks.md"), "utf8"), /T1.*Implement/);
  await writeFile(path.join(target, "requirements.md"), "A human refinement");
  await assert.rejects(exportSpecifications(samplePackage(), target), /EEXIST/);
  assert.equal(await readFile(path.join(target, "requirements.md"), "utf8"), "A human refinement");
  assert.deepEqual(await readdir(root), ["approved"], "staging files are cleaned after refusal");
});
