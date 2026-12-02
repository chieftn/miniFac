# Agent catalog

Each directory is an independently understandable agent definition, not an instruction to start a background worker.

```text
agents\
  architecture-wingman\
    AGENT.md
    EXECUTION.md
    guide.ts                         canonical instructions exposed through factory MCP
    skills\<skill-name>\SKILL.md
    references\
    schemas\
    scripts\
.github\
  agents\<agent-name>.agent.md       generated discovery adapters
  skills\<skill-name>\SKILL.md       generated discovery adapters
shared\
  specifications.ts                shared factory contract source
  specification-export.ts          portable handoff document renderer
  schemas\                         generated factory JSON Schemas
scripts\
  sync-agents.ts                   catalog discovery/synchronization
```

## Add an agent

1. Create `agents\<agent-name>\AGENT.md` with `name`, `description`, and an explicit `tools` allowlist in YAML frontmatter. Name must match the directory; use lowercase kebab-case.
2. Define its purpose, input/output contracts, artifact boundaries, allowed execution, and human-approval gates. Link an `EXECUTION.md` if useful.
3. Keep role-specific skills, references, schemas, and execution helpers with the agent. Give every skill a globally unique name matching its directory and a `description` in `SKILL.md` frontmatter. Prefix new skill names with the role when otherwise ambiguous.
4. Put genuinely shared handoff contracts under `shared`; do not copy them into each role.
5. Run `npm run agents:sync`, then `npm run agents:sync -- --check`. The synchronizer discovers all catalog directories and rejects duplicate skill names before writing adapters. Commit generated adapters with canonical files.
6. Select the new role using `/agent <agent-name>` or `copilot --agent <agent-name>` from this repository. A new CLI session may be needed after discovery files change.

Do not edit generated discovery adapters directly. When removing/renaming an agent or skill, explicitly remove its old adapter too; synchronization never deletes unrelated files.

Adding a catalog entry does not wire it into the factory or grant it execution authority. Factory implementation/review sessions currently remain in `server\orchestrator.ts`; promote them into explicit catalog roles when their individual contracts are designed. Do not create placeholder agents or automatically delegate to other roles just because the catalog contains them.
