# Agent catalog

Canonical agent guidance lives here as Markdown, separate from runtime code. Each role has its own directory and `AGENT.md`; related procedures and task templates live beside it. Common runtime guidance lives in `shared`. Include supporting directories only when they have actual content. A catalog entry is not an instruction to start a background worker.

```text
agents\
  factory-companion\
    AGENT.md                        native CLI conversation's MCP bridge guidance
  implementation\
    AGENT.md                        initial implementation directive
    TASK.md                         shared implementation task template
    REMEDIATION.md                  bounded repair directive
    CONTINUATION.md                 same-project continuation guidance
  security-reviewer\AGENT.md         security focus
  performance-reviewer\AGENT.md      performance focus
  correctness-reviewer\AGENT.md      correctness focus
  maintainability-reviewer\AGENT.md  maintainability focus
  documentation-correction\
    AGENT.md                        authorized documentation worker instructions
    TASK.md                         authorized correction task template
  shared\
    SDK.md                          common SDK worker instructions
    REVIEW.md                       common specialist review procedure
    ADOPTED-GUIDANCE.md              human-approved guidance framing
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
  agent-guidance.ts                 explicit template loading and interpolation
  specifications.ts                shared factory contract source
  specification-export.ts          portable handoff document renderer
  schemas\                         generated factory JSON Schemas
scripts\
  sync-agents.ts                   catalog discovery/synchronization
```

## Factory guidance

Edit the relevant Markdown to change an agent's behavioral guidance. `src\shared\agent-guidance.ts` loads an explicit list of these files relative to its own module, never from the generated project's working directory. Files are loaded once per process; restart the affected factory or CLI bridge to load edits. This is not a hot-reload or per-run version-history mechanism.

Templates use named `{{bindings}}` for runtime context. Code supplies the approved contract, human objective, source evidence, prior findings and other request data. Missing or unused bindings fail instead of silently omitting context. Inserted values remain literal; they are not recursively expanded as templates.

Role files have `name` and `description` frontmatter. `runtime: sdk` identifies bounded factory workers; `runtime: bridge` identifies instructions supplied through the factory MCP bridge to the existing CLI conversation. These entries do not generate native CLI agent or skill adapters. Native CLI roles such as Architecture Wingman omit `runtime` and declare an explicit `tools` allowlist. Unknown runtime values fail synchronization rather than silently changing discovery. The `shared` directory is reserved for common templates, not an agent.

The loader removes role frontmatter before interpolation, so catalog metadata is not sent as worker instructions. The SDK adapter combines `shared\SDK.md` with the supplied instructions. The orchestrator combines implementation/remediation directives with `implementation\TASK.md`, or `shared\REVIEW.md` with the selected reviewer's `AGENT.md`. Documentation corrections have their own instruction and task templates. The CLI bridge loads `factory-companion\AGENT.md`; the architecture adapter combines its existing role and skills through `architecture-wingman\FACTORY.md`.

Tool implementations and descriptions, schemas, permissions, approval gates, execution limits and workflow transitions stay in code. Markdown cannot grant additional tools or execution authority. SDK workers still disable implicit agent, skill and repository instruction discovery; moving their guidance into folders does not enable skill access or expose them as standalone CLI agents.

Reflect continues to propose improvements and adopt supplementary guidance through the existing explicit human decision. This extraction does not make Reflect rewrite canonical Markdown or introduce new adoption, promotion or evaluation behavior.

## Add an SDK or bridge role

1. Create `agents\<agent-name>\AGENT.md` with matching `name`, a `description`, and `runtime: sdk` or `runtime: bridge` frontmatter.
2. Keep role-specific task templates and procedures beside it. Reuse common guidance from `agents\shared`; do not duplicate it into every role.
3. Explicitly register any runtime templates in `src\shared\agent-guidance.ts` and wire the role through the appropriate runtime adapter. Catalog discovery alone does not execute it or grant permissions.
4. Run `npm test`, `npm run build`, and `npm run agents:sync -- --check`. SDK and bridge entries must not create native discovery adapters.

## Add a native CLI agent

1. Create `agents\<agent-name>\AGENT.md` with `name`, `description`, and an explicit `tools` allowlist in YAML frontmatter. Omit `runtime`; this distinguishes a native CLI agent from an SDK or bridge entry. Name must match the directory; use lowercase kebab-case.
2. Define its purpose, input/output contracts, artifact boundaries, allowed execution, and human-approval gates. Link an `EXECUTION.md` if useful.
3. Keep role-specific skills, references, schemas, and execution helpers with the agent. Give every skill a globally unique name matching its directory and a `description` in `SKILL.md` frontmatter. Prefix new skill names with the role when otherwise ambiguous.
4. Put genuinely shared handoff contracts under `src\shared`; do not copy them into each role.
5. Run `npm run agents:sync`, then `npm run agents:sync -- --check`. The synchronizer discovers native role directories and rejects duplicate native skill names before writing adapters. Commit generated adapters with canonical files.
6. Select the new role using `/agent <agent-name>` or `copilot --agent <agent-name>` from this repository. A new CLI session may be needed after discovery files change.

Do not edit generated discovery adapters directly. When removing/renaming an agent or skill, explicitly remove its old adapter too; synchronization never deletes unrelated files.

Adding a catalog entry does not wire it into the factory or grant it execution authority. Factory execution/review wiring remains in `src\server\orchestrator.ts`; its behavioral guidance comes from the Markdown templates above. Do not create placeholder agents or automatically delegate to other roles just because the catalog contains them.
