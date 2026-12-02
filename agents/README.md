# Agent catalog

Canonical agent guidance lives here as Markdown, separate from runtime code. Native role directories contain `AGENT.md` and related skills; the factory loads the root-level Markdown templates explicitly. Neither form is an instruction to start a background worker.

```text
agents\
  factory-companion.md               native CLI factory guidance
  sdk-worker.md                      shared SDK worker instructions
  implementation.md                  initial implementation directive
  remediation.md                     bounded repair directive
  implementation-task.md             shared implementation task template
  continuation.md                    same-project continuation guidance
  review.md                          shared specialist review procedure
  security-reviewer.md               security focus
  performance-reviewer.md            performance focus
  correctness-reviewer.md            correctness focus
  maintainability-reviewer.md        maintainability focus
  documentation-correction.md        documentation worker instructions
  documentation-correction-task.md   authorized correction task template
  adopted-guidance.md                approved factory guidance framing
  architecture-wingman\
    AGENT.md
    EXECUTION.md
    FACTORY.md                       factory-specific guidance assembly template
    guide.ts                         loads canonical Markdown and skills for MCP
    skills\<skill-name>\SKILL.md
    references\
    schemas\
    scripts\
.github\
  agents\<agent-name>.agent.md       generated discovery adapters
  skills\<skill-name>\SKILL.md       generated discovery adapters
src\shared\
  agent-guidance.ts                  explicit template loading and interpolation
  specifications.ts                shared factory contract source
  specification-export.ts          portable handoff document renderer
  schemas\                         generated factory JSON Schemas
scripts\
  sync-agents.ts                   catalog discovery/synchronization
```

## Factory guidance

Edit the relevant Markdown to change an agent's behavioral guidance. `src\shared\agent-guidance.ts` loads an explicit list of these files relative to its own module, never from the generated project's working directory. Files are loaded once per process; restart the affected factory or CLI bridge to load edits. This is not a hot-reload or per-run version-history mechanism.

Templates use named `{{bindings}}` for runtime context. Code supplies the approved contract, human objective, source evidence, prior findings and other request data. Missing or unused bindings fail instead of silently omitting context. Inserted values remain literal; they are not recursively expanded as templates.

The SDK adapter combines `sdk-worker.md` with the supplied instructions. The orchestrator combines implementation/remediation directives with `implementation-task.md`, or `review.md` with the selected reviewer focus. Documentation corrections have their own instruction and task templates. The CLI bridge loads `factory-companion.md`; the architecture adapter combines its existing role and skills through `FACTORY.md`.

Tool implementations and descriptions, schemas, permissions, approval gates, execution limits and workflow transitions stay in code. Markdown cannot grant additional tools or execution authority. Root-level templates do not generate native discovery adapters; SDK workers still disable implicit agent, skill and repository instruction discovery.

Reflect continues to propose improvements and adopt supplementary guidance through the existing explicit human decision. This extraction does not make Reflect rewrite canonical Markdown or introduce new adoption, promotion or evaluation behavior.

## Add a native agent

1. Create `agents\<agent-name>\AGENT.md` with `name`, `description`, and an explicit `tools` allowlist in YAML frontmatter. Name must match the directory; use lowercase kebab-case.
2. Define its purpose, input/output contracts, artifact boundaries, allowed execution, and human-approval gates. Link an `EXECUTION.md` if useful.
3. Keep role-specific skills, references, schemas, and execution helpers with the agent. Give every skill a globally unique name matching its directory and a `description` in `SKILL.md` frontmatter. Prefix new skill names with the role when otherwise ambiguous.
4. Put genuinely shared handoff contracts under `src\shared`; do not copy them into each role.
5. Run `npm run agents:sync`, then `npm run agents:sync -- --check`. The synchronizer discovers all catalog directories and rejects duplicate skill names before writing adapters. Commit generated adapters with canonical files.
6. Select the new role using `/agent <agent-name>` or `copilot --agent <agent-name>` from this repository. A new CLI session may be needed after discovery files change.

Do not edit generated discovery adapters directly. When removing/renaming an agent or skill, explicitly remove its old adapter too; synchronization never deletes unrelated files.

Adding a catalog entry does not wire it into the factory or grant it execution authority. Factory execution/review wiring remains in `src\server\orchestrator.ts`; its behavioral guidance comes from the Markdown templates above. Do not create placeholder agents or automatically delegate to other roles just because the catalog contains them.
