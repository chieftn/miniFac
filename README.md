# miniFac

A CLI-first, human-supervised software factory: **Copilot CLI** handles discussion, specification drafting and explicit decisions; bounded **Copilot SDK workers** implement and review a separate Node.js/TypeScript project; a **read-only graphical companion** presents status, artifacts and evidence.

## Run

Requires Node.js 22.12+ and npm, plus an authenticated GitHub Copilot account with SDK/model access.

```powershell
npm install
npm run dev
```

The service listens at **http://127.0.0.1:4310**. Both the root route and `/sessions` show the read-only companion, not a workflow editor. The supported `@microsoft/copilot-sdk` package includes its matching runtime; optionally set `COPILOT_CLI_PATH` to an explicitly compatible runtime. An empty session model uses your account default. SDK requests consume Copilot credits; four reviews run concurrently per review round.

The **session companion** is at **http://127.0.0.1:4310/sessions**. Copilot CLI guides one project through Frame, Specify, Review, Build, Align, Evaluate, and Reflect. Submission, clarification, explicit approvals, **Ask**, and cancellation stay in the CLI; the graphical companion is read-only stage/status, artifacts, results, and history. Native MCP confirmation binds each decision to its exact action, contract and source revision; an ordinary chat answer never grants execution consent. Manual review gates remain the default; bounded YOLO is opt-in within buildout. See [the operating model and Wave setup](docs/session-workbench.md).

For quick startup, run `npm run miniFac:install` once, then open a new PowerShell terminal inside Wave and run **`miniFac`** from any directory. Select a saved engagement by number or create one; it starts the factory if needed and hands that terminal over to the saved Copilot conversation. The companion opens **left** of the starting terminal; the project explorer opens **right**, either immediately or when buildout first creates its folder. No separate launcher pane or extra project shell remains. Automatic placement targets Wave **0.14.5** and requires PowerShell 7 on Windows. The installer preserves existing profile content. `npm run wave` is a repository-local alternative using the same flow.

**Rebranding from devr:** `npm run miniFac:install` replaces only this checkout's owned `devr` profile block with `miniFac`, saving a `.miniFac-backup` without changing earlier `.devr-backup` files. Unrelated commands are preserved; conflicting `miniFac` definitions are refused. Open a new terminal after installation. No profile is changed just by starting the server.

The rebrand deliberately retains `.devr` storage, `devr-spec`/`devr-spec-draft` format markers and existing schema IDs. Saved sessions, source history, approved guidance, specification exports and Copilot conversation IDs remain compatible; no data or repository-directory rename is required.

Opening a selected session starts a Copilot guidance turn automatically. Ask “What's next?”, “Ask”, “Status”, or “Cancel active work”. Dismissing a question only pauses the interaction; stopping a worker requires a separate explicit confirmation and preserves saved history.

**Upgrading from the earlier workbench:** stop managed applications and active work before restarting the factory. The launcher detects incompatible workflow versions instead of silently reusing them. Rerun `npm run miniFac:install` and open a new PowerShell terminal to refresh older profile functions that passed removed launcher flags. Legacy web mutations, standalone SDK chat, snapshot handoffs and widget launch modes are no longer supported. Saved sessions, projects and historical evidence are not migrated or deleted; remove any obsolete Wave button manually if it remains in your personal configuration.

Workflow menus default to **Pause**; selecting **Approve** confirms the displayed exact action, without an additional authorization checkbox. Completed runs support confirmed, two-minute **documentation-only corrections** to named existing README/docs files without reopening the contract or rebuilding. Final reviews inspect post-validation artifacts, including generated lockfiles. Run & Assess can record an agreed loopback HTTP response and verified shutdown; process startup is never readiness. Checks, agent reviews, human attestations and correction history retain separate provenance and source revisions, with historical/unbound evidence labeled rather than promoted to a new pass. These engine capabilities do not adopt saved improvement proposals.

Authenticate first with `copilot login` if needed. This single-user local app uses the SDK's signed-in-user mode, with explicit custom-tool allowlists and configuration, repository hooks, skills, memory, and cross-session retrieval disabled. SDK runtime state uses the existing `COPILOT_HOME` (or your default `.copilot` directory), not the source folder. This design is not intended for a shared multi-user deployment.

For production: `npm run build`, then `npm start`. Set `PORT` to change the local listening port.

## Factory output area

Generated projects live outside this repository, under `C:\repos\factory-output` on Windows (`~/factory-output` on other platforms):

```text
C:\repos\factory-output\
  project1\
  project2\
  project3\
```

The first buildout of a session reserves an empty numbered project directory; continuations and later cycles reuse that session's project. Numbering continues after the highest existing project number, including after restarts; existing folders/files are never overwritten by allocation. Cancelled or failed projects stay in place, so numbers can have gaps. Do not delete a project folder while its run is active. Historical runs retain their recorded paths.

Only generated projects belong here. Live session specifications remain in `.devr\sessions`, and run logs/reviews in `.devr\runs` within this repository. Optional standalone drafts and approved handoff exports can be written to `architecture-work` and `specs`; neither directory is required by the live workflow. Override the output root before starting the server if needed:

```powershell
$env:MINIFAC_OUTPUT_ROOT = 'D:\factory-output'
npm run dev
```

`DEVR_OUTPUT_ROOT` remains a compatibility fallback; `MINIFAC_OUTPUT_ROOT` takes precedence when both are set.

## Architecture wingman

Use it directly in this Copilot CLI:

```text
/agent architecture-wingman
```

Or start a new session from this repository:

```powershell
copilot --agent architecture-wingman
```

The transparent source of truth is `agents\architecture-wingman\AGENT.md`. Its twelve `skills\<name>\SKILL.md` procedures cover drivers, quality attributes, domain boundaries, strategic value, alternatives, tradeoffs, assumptions, risks, decisions, modeling, fitness functions, and conformance. Its `references` contains methodology/pattern/tactic/quality guidance; its `schemas` defines architecture records. The shared factory contract lives in `src\shared\specifications.ts` with generated JSON Schemas under `src\shared\schemas`. `EXECUTION.md` documents the process, commands, artifact locations, and approval boundary.

The `.github\agents` profiles and `.github\skills` adapters make these files discoverable without user-level settings or plugin installation. Select individual skills by their slash-command names, such as `/analyze-architectural-tradeoffs`. If newly created files do not appear in the current session, start a new CLI session. `npm run agents:sync` discovers all roles under `agents`, generates their thin agent/skill adapters, and refreshes shared factory JSON Schemas; `npm run agents:sync -- --check` detects drift. See `agents\README.md` for adding roles and avoiding skill-name collisions.

Discuss the evidence directly here. **Design considerations** answer the current question with relevant options, tradeoffs, failure modes, and conditional recommendations; they do not automatically produce a specification. **Detailed handoffs**, generated only on explicit instruction, stand alone for an implementation agent: scope and acceptance criteria, architecture and domain rules, concrete contracts, dependency-ordered tasks, and observable verification. Missing implementation-critical decisions remain explicit blockers rather than guesses.

The wingman applies relevant skills selectively, not a mandatory twelve-step ceremony. It asks at most three high-value questions per turn, distinguishes evidence from inference and recommendations from accepted decisions, and writes architecture artifacts only when requested. Drafting is not approval or export. It must not implement code or start the factory. Tool permissions and normal CLI approval still apply; the role is not a sandbox.

When artifacts are requested, the working case lives under `architecture-work\<case>` with a `draft.json` envelope and optional driver/scenario/decision/risk/fitness-function record arrays. For example:

```powershell
npm run architecture:source -- --file ".\inputs\context.png" --id I1
npm run architecture:validate -- --workspace ".\architecture-work\demo"
npm run specs:validate -- ".\architecture-work\demo\draft.json"
# After the user explicitly approves:
npm run specs:export -- --draft ".\architecture-work\demo\draft.json" --out ".\specs\demo" --approve
```

The helper validates record schemas, cross-references, requirement coverage, task dependency cycles, and blocking questions. Approval exports only; it is not factory-execution consent. The five record schemas are `architectural-driver.json`, `quality-scenario.json`, `decision.json`, `risk.json`, and `fitness-function.json`. See `EXECUTION.md` for details.

### Portable specification export

The native export helper takes an explicit destination and refuses to overwrite an existing directory. The approved package contains:

| File | Purpose |
| --- | --- |
| `FACTORY.md` | Agent entry point, scope discipline, and execution rules |
| `requirements.md` | Scope, constraints, traceable requirements, and acceptance criteria |
| `architecture.md` | C4 context, components, decisions, alternatives, assumptions, and open questions |
| `domain-model.md` | Entities, attributes, invariants, relationships, and process/error flows |
| `contracts.md` | Concrete HTTP/event/internal operations, inputs, outputs, and errors |
| `tasks.md` | Stable task IDs, dependencies, requirement references, owned files, and verification |
| `validation.md` | Testing, security, performance, and operational expectations |
| `manifest.json` | Versioned factory contract, human-approval marker, and evidence hashes |

Requirements must reference supplied evidence, every requirement must have an implementation task, dependencies must be acyclic, and task file paths must be project-relative. Assumptions remain explicit rather than masquerading as facts. Specs are capped at 32 KB of compact JSON to keep factory context focused.

Use the native CLI conversation and its attachment capabilities for source material. Approved packages contain specs and evidence metadata, not raw image copies. Inputs are sent to Copilot, so use only permitted, non-sensitive material. Architecture work and approved specs are not ignored by Git; review before committing. A portable export does not submit work to the factory. In a connected session, publish the specification as a fresh draft and obtain separate native contract and execution confirmations.

## Factory workflow

1. **Consult and draft in Copilot:** discuss actual inputs, request specification generation, and negotiate the unapproved versioned draft. The factory validates references, task coverage and blockers without calling another conversational SDK agent.
2. **Confirm separately:** approve the latest contract through native MCP confirmation, then separately authorize host execution with an objective, repair limit and time limit. Ordinary chat answers and specification approval do not grant execution consent.
3. **Build and review:** a bounded worker writes source, focused tests and startup instructions into the session project. The harness runs `npm install --ignore-scripts`, `npm run test`, and `npm run build`; four read-only SDK workers review security, performance, correctness and maintainability against final files. Findings require actual file/line references.
4. **Resolve or return:** medium/high/critical findings and failed checks block completion; low findings remain advisory. Manual mode pauses for confirmed repair. YOLO repairs only within authorized limits. An unassessed stopped run can return to buildout on the same contract with separately confirmed scope and limits; historical evidence is retained.
5. **Run, assess and learn:** start/stop the app through confirmed actions, agree observable HTTP checks, and record actual human observations. Discuss lessons in Reflect before proposing guidance; adoption and the next cycle require separate decisions.

The companion presents stage, project files, review history, executed command output and agent activity; it cannot submit or approve work. Sessions persist in `.devr\sessions`, run evidence in `.devr\runs`, and adopted guidance in `.devr\factory-guidance.json`. Only one worker phase pipeline runs at a time. Cancellation preserves artifacts. After a restart, unfinished work is marked interrupted, never silently resumed or declared successful. Historical legacy runs remain readable, but their removed creation/approval APIs are not restored.

## Trust boundary

**This is not a sandbox.** File tools reject traversal, symlinks, dependency directories, Git metadata, and `.env` paths. Built-in tools and inherited instructions are disabled; reviewers cannot write or execute. The web server binds to loopback and rejects unexpected hosts and cross-origin requests.

These controls are not isolation from generated code. Approving execution runs generated npm scripts and their dependencies **on your host**, with a reduced environment. Install hooks and pre/post script hooks are disabled, but explicit test/build scripts can still execute arbitrary code, access host files, and use the network. Commands have a three-minute timeout and cancellation terminates their process tree; hostile code can evade such controls. Use a disposable VM/container and non-sensitive briefs. Do not run this on a shared production machine or expose the server publicly. Persisted briefs, logs, and artifacts may contain sensitive input; keep them local.

AI reviews and successful commands are evidence, not a guarantee of correctness, security, or performance. Performance conclusions require measurement. Use during an actual interview only if the interviewer explicitly permits AI assistance.

## Development

Agent behavioral evals run separately from the normal tests. Use `npm run eval -- list`
to inspect the initial architecture-wingman suite without contacting a model.
See [evals](evals/README.md) for live runs, optional rubric grading and baseline comparisons.

```powershell
npm test
npm run build
npm run test:ui
```

```text
src\
  client\       read-only React companion
  server\       factory backend and bounded SDK workers
  shared\       contracts, models and common helpers
tests\
  integration\  cross-component and external-process tests
  e2e\          browser and optional live SDK smoke tests
  fixtures\     shared test data and helpers
agents\         canonical agent guidance and native role tooling
scripts\        launchers and development tools
```

Unit tests use `*.test.ts` names beside the modules they exercise, including under `scripts` and `agents`. Cross-component tests live in root `tests\integration`; browser and live SDK checks live in `tests\e2e`. `npm test` runs both the unit and deterministic integration suites; `npm run test:unit` and `npm run test:integration` run either independently. Test files are not application entry points.

`agents` holds canonical Markdown guidance for the CLI companion, SDK workers and specialist reviewers; `src\shared\agent-guidance.ts` loads templates and binds runtime context. See [the agent catalog](agents/README.md). `agents\architecture-wingman` owns its native role, canonical skills, references, record schemas, execution helpers and MCP guide. `scripts\sync-agents.ts` generates native discovery adapters. `src\shared\specifications.ts` validates the shared handoff; `src\shared\specification-export.ts` renders documents. `scripts\factory-mcp.ts` handles native forms, and `src\server\sessions.ts` binds decisions to session/source state. `src\server\agents.ts` adapts bounded SDK workers; `src\server\orchestrator.ts` owns execution/review and termination criteria. `src\server\workspace.ts` implements project-only tools and validation commands. `src\client\session-app.tsx` is the read-only companion. Standard tests use deterministic workers and native MCP fixtures, so they do not consume Copilot credits.

UI smoke tests use installed Microsoft Edge on Windows; on other platforms, run `npx playwright install chromium` first. `npm run test:sdk` is an optional **live, credit-consuming** check of authentication and restricted custom tools. Set `MINIFAC_TEST_MODEL` to override its default model (`DEVR_TEST_MODEL` remains a fallback).
