import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { collectAgentAdapters, syncAgentAssets } from "./sync-agents.js";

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

test("SDK roles, bridge roles and shared templates do not become native agents or skills", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "minifac-agent-runtimes-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const agents = path.join(root, "agents");
  await mkdir(path.join(agents, "shared"), { recursive: true });
  await writeFile(path.join(agents, "shared", "SDK.md"), "Shared worker instructions.");
  for (const [name, runtime] of [["security-reviewer", "sdk"], ["factory-companion", "bridge"], ["architecture-wingman", undefined]] as const) {
    const directory = path.join(agents, name);
    await mkdir(path.join(directory, "skills", `${name}-check`), { recursive: true });
    await writeFile(path.join(directory, "AGENT.md"), `---\nname: ${name}\ndescription: Test role\n${runtime ? `runtime: ${runtime}\n` : ""}tools: ["read"]\n---\nRole instructions.`);
    await writeFile(path.join(directory, "skills", `${name}-check`, "SKILL.md"), `---\nname: ${name}-check\ndescription: Test procedure\n---\nSkill instructions.`);
  }
  const assets = await collectAgentAdapters(root);
  assert.deepEqual([...assets.keys()], [
    path.join(".github", "agents", "architecture-wingman.agent.md"),
    path.join(".github", "skills", "architecture-wingman-check", "SKILL.md"),
  ]);
});

test("invalid runtime metadata and native roles without tools fail instead of changing discovery", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "minifac-agent-metadata-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const directory = path.join(root, "agents", "delivery-reviewer");
  await mkdir(directory, { recursive: true });
  for (const [metadata, message] of [
    ['runtime: skd\ntools: ["read"]\n', /Unknown agent runtime/],
    ['runtime:\ntools: ["read"]\n', /Unknown agent runtime/],
    ["", /explicit tools/],
  ] as const) {
    await writeFile(path.join(directory, "AGENT.md"), `---\nname: delivery-reviewer\ndescription: Test role\n${metadata}---\nRole instructions.`);
    await assert.rejects(() => collectAgentAdapters(root), message);
  }
});

test("synchronization accepts Windows checkout line endings but detects changed adapter content", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "minifac-agent-newlines-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const directory = path.join(root, "agents", "delivery-reviewer");
  await mkdir(directory, { recursive: true });
  await writeFile(path.join(directory, "AGENT.md"), '---\nname: delivery-reviewer\ndescription: Test role\ntools: ["read"]\n---\nRole instructions.');
  const generated = await syncAgentAssets(root);
  for (const relative of generated) {
    const file = path.join(root, relative);
    const content = await readFile(file, "utf8");
    await writeFile(file, content.replace(/\r\n/g, "\n").replace(/\n/g, "\r\n"));
  }
  assert.deepEqual(await syncAgentAssets(root, true), []);
  const adapter = path.join(".github", "agents", "delivery-reviewer.agent.md");
  const file = path.join(root, adapter);
  await writeFile(file, (await readFile(file, "utf8")).replace("Test role", "Changed role"));
  assert.deepEqual(await syncAgentAssets(root, true), [adapter]);
});
