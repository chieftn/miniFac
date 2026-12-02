import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { collectAgentAdapters } from "./sync-agents.js";

test("agent catalog discovers multiple roles and rejects colliding skill names", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "devr-agent-catalog-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const role of ["architecture-wingman", "delivery-reviewer"]) {
    const directory = path.join(root, "agents", role);
    await mkdir(path.join(directory, "skills", `${role}-check`), { recursive: true });
    await writeFile(path.join(directory, "AGENT.md"), `---\nname: ${role}\ndescription: Test role\ntools: ["read"]\n---\nRole instructions.`);
    await writeFile(path.join(directory, "skills", `${role}-check`, "SKILL.md"), `---\nname: ${role}-check\ndescription: Test procedure\n---\nSkill instructions.`);
  }
  const assets = await collectAgentAdapters(root);
  assert.equal(assets.size, 4);
  assert.match(assets.get(path.join(".github", "agents", "delivery-reviewer.agent.md"))!, /agents\\delivery-reviewer\\AGENT.md/);
  const collision = path.join(root, "agents", "delivery-reviewer", "skills", "architecture-wingman-check");
  await mkdir(collision);
  await writeFile(path.join(collision, "SKILL.md"), "---\nname: architecture-wingman-check\ndescription: Collision\n---\nInstructions.");
  await assert.rejects(() => collectAgentAdapters(root), /Skill name collision/);
});
