import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { specDraftSchema, specPackageSchema } from "../src/shared/specifications.js";

export async function collectAgentAdapters(root: string) {
  const assets = new Map<string, string>();
  const skillOwners = new Map<string, string>();
  for (const agent of (await readdir(path.join(root, "agents"), { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    if (!agent.isDirectory() || agent.name === "shared") continue;
    const name = agent.name;
    if (!/^[a-z][a-z0-9-]*$/.test(name)) throw new Error(`Invalid agent directory name: ${name}`);
    const relative = path.join("agents", name);
    const canonical = await readFile(path.join(root, relative, "AGENT.md"), "utf8");
    const frontmatter = canonical.match(/^---\r?\n([\s\S]*?)\r?\n---(?=\r?\n|$)/);
    if (!frontmatter || frontmatter[1].match(/^name:\s*(\S+)\s*$/m)?.[1] !== name ||
        !/^description: .+$/m.test(frontmatter[1])) {
      throw new Error(`Agent ${name} needs matching name and description frontmatter in AGENT.md`);
    }
    const runtime = frontmatter[1].match(/^runtime:[ \t]*(.*)$/m)?.[1].trim();
    if (runtime === "sdk" || runtime === "bridge") continue;
    if (runtime !== undefined) throw new Error(`Unknown agent runtime for ${name}: ${runtime}`);
    if (!/^tools:/m.test(frontmatter[1])) throw new Error(`Native agent ${name} needs explicit tools frontmatter in AGENT.md`);
    const rolePath = `agents\\${name}`;
    assets.set(path.join(".github", "agents", `${name}.agent.md`), `${frontmatter[0]}

Read \`${rolePath}\\AGENT.md\` before responding as this agent. It is the canonical role and defines execution and approval boundaries.
Follow its references to execution files and skills. Do not treat this discovery adapter as a separate policy.
`);
    let skills;
    try { skills = await readdir(path.join(root, relative, "skills"), { withFileTypes: true }); } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw error;
    }
    for (const skill of skills.sort((a, b) => a.name.localeCompare(b.name))) {
      if (!skill.isDirectory()) continue;
      if (!/^[a-z][a-z0-9-]*$/.test(skill.name)) throw new Error(`Invalid skill directory name: ${skill.name}`);
      const source = await readFile(path.join(root, relative, "skills", skill.name, "SKILL.md"), "utf8");
      const description = source.match(/^description: (.+)$/m)?.[1];
      if (!description || source.match(/^name:\s*(\S+)\s*$/m)?.[1] !== skill.name) throw new Error(`Invalid canonical skill: ${name}/${skill.name}`);
      const owner = skillOwners.get(skill.name);
      if (owner) throw new Error(`Skill name collision: ${skill.name} is owned by both ${owner} and ${name}. Use distinct names.`);
      skillOwners.set(skill.name, name);
      assets.set(path.join(".github", "skills", skill.name, "SKILL.md"), `---
name: ${skill.name}
description: ${description}
---

Read \`${rolePath}\\AGENT.md\` for the owning agent's role and approval boundaries.
Then read \`${rolePath}\\skills\\${skill.name}\\SKILL.md\` and follow that canonical procedure.
Keep this skill in the foreground conversation unless the user explicitly requests delegation.
`);
    }
  }
  return assets;
}

export async function syncAgentAssets(root: string, check = false) {
  const assets = await collectAgentAdapters(root);
  for (const [name, schema] of [["factory-draft", specDraftSchema], ["factory-package", specPackageSchema]] as const) {
    assets.set(path.join("src", "shared", "schemas", `${name}.json`), JSON.stringify({
      ...z.toJSONSchema(schema), $id: `urn:devr:${name}`, title: name,
    }, null, 2) + "\n");
  }
  const changed: string[] = [];
  for (const [relative, expected] of assets) {
    const file = path.join(root, relative);
    let actual = "";
    try { actual = await readFile(file, "utf8"); } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    if (actual.replace(/\r\n/g, "\n") === expected.replace(/\r\n/g, "\n")) continue;
    changed.push(relative);
    if (!check) {
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, expected, "utf8");
    }
  }
  return changed;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const check = process.argv.includes("--check");
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
    const changed = await syncAgentAssets(root, check);
    for (const file of changed) console.log(`${check ? "Out of date" : "Updated"}: ${file}`);
    if (check && changed.length) process.exitCode = 1;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
