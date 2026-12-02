# Explicit execution contract

## Invoke here

Select the agent in Copilot CLI with `/agent architecture-wingman`. From a new terminal in this repository, use `copilot --agent architecture-wingman`. The native agent uses the current conversation and attached evidence; standalone design and export helpers do not require a web server.

`.github\agents\architecture-wingman.agent.md` is the discovery adapter. `.github\skills\<name>\SKILL.md` files are discovery adapters that load canonical procedures from this directory. They are not independent copies of the procedures. After adding discovery files, refresh agent/skill discovery or start a new CLI session if the current session does not list them.

Individual skills are also usable as `/elicit-architectural-drivers`, `/define-quality-attributes`, and the other skill names listed in `AGENT.md`.

## Foreground process

The wingman has two response modes, not a mandatory pipeline. A design question calls for focused considerations; an explicit handoff request calls for a detailed draft. Discussion or acceptance of a recommendation does not trigger specification generation. Steps 3-6 apply only when the user requests a handoff.

1. **Discuss:** answer the current design question from available evidence and constraints. Ask targeted questions only where answers materially change the guidance. No automatic file writes.
2. **Analyze as needed:** apply relevant skills, not all twelve. Show the useful baseline, alternatives, tradeoffs, failure modes, and uncertainty. Distinguish recommendations from accepted decisions.
3. **Draft, when instructed:** create `architecture-work\<case>\draft.json` and relevant human-readable models. Use the existing discussion to produce the self-contained, implementation-ready handoff defined in `AGENT.md`, not an architecture summary or an enterprise checklist.
4. **Validate:** run the documented helpers. Fix invalid references, cycles, and missing task coverage. Check agreement across requirements, models, contracts, tasks, and verification. Record unresolved blockers without inventing answers; resolve them with the user before approval/export. Validation is not approval or proof of semantic completeness.
5. **Request a decision:** summarize scope, proposed assumptions, unresolved nonblocking questions, and the package to export. Wait for explicit approval.
6. **Export after approval:** save to a new `specs\<case>` directory. Do not start the factory.
7. **Conformance later:** compare an explicitly selected implementation with the approved specification; do not repair it in this role.

## Record files

When a skill needs structured records, place arrays in the case directory:

| File | Schema |
| --- | --- |
| `drivers.json` | `architectural-driver.json` |
| `quality-scenarios.json` | `quality-scenario.json` |
| `decisions.json` | `decision.json` |
| `risks.json` | `risk.json` |
| `fitness-functions.json` | `fitness-function.json` |

Each schema validates one record; the helper also accepts an array. Omit record files for skipped analyses. An empty array means no records were identified, not that a review passed. Use the factory draft's source inventory for record provenance. Markdown domain/context/tradeoff/conformance views can accompany these records.

## Commands

These commands are inspectable TypeScript files in `scripts`. They do not contact models or execute application code.

```powershell
# Produce an evidence entry for a supplied file.
npm run architecture:source -- --file ".\inputs\context.png" --id I1

# Produce an evidence entry for a confirmed discussion statement.
npm run architecture:source -- --text "Persistence is out of scope" --id D1

# Validate one record or an array against its named JSON Schema.
npm run architecture:validate -- quality-scenario ".\architecture-work\demo\quality-scenarios.json"

# Validate a factory draft and any present record files, including cross-references.
npm run architecture:validate -- --workspace ".\architecture-work\demo"

# Validate only the draft. This does not approve or export it.
npm run specs:validate -- ".\architecture-work\demo\draft.json"

# Only after explicit human approval: export approved Markdown and factory manifest.
npm run specs:export -- --draft ".\architecture-work\demo\draft.json" --out ".\specs\demo" --approve
```

The draft envelope is `{ "format": "devr-spec-draft", "version": 1, "sources": [...], "specification": {...} }`. Read the full generated `src\shared\schemas\factory-draft.json`; do not substitute an architecture summary for the specification contract.

To validate an approved package, use `npm run specs:validate -- ".\specs\demo\manifest.json"`. Export never calls the factory API. To use its specification in a connected factory session, publish it through the native CLI bridge as an unapproved draft; contract approval and bounded execution each require separate native confirmation. There is no web import or standalone run-approval path.

Approval flags/markers record the user's decision; they are not cryptographic signatures. Native CLI file/tool restrictions are not a sandbox. Keep secrets out of evidence and review artifacts before committing.
