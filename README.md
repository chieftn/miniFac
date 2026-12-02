# devr

A two-part workflow: a **native Copilot CLI architecture wingman** provides design considerations when asked and generates detailed handoff specifications when instructed; a **Copilot SDK web-based factory** builds and reviews a separate Node.js/TypeScript web-service project from an approved handoff.

## Run

Requires Node.js 22.12+ and npm, plus an authenticated GitHub Copilot account with SDK/model access.

```powershell
npm install
npm run dev
```

Open **http://127.0.0.1:4310**. The supported `@microsoft/copilot-sdk` package includes its matching runtime. Optionally set `COPILOT_CLI_PATH` to an explicitly compatible runtime. Leave the model field empty to use your account default, or enter an available model ID. SDK requests consume Copilot credits; four reviews run concurrently per review round.

The **session companion** is at **http://127.0.0.1:4310/sessions**. Copilot CLI guides one project through consultation, specification generation/negotiation, buildout, specialist review, hands-on Run & Assess, and collaborative kaizen. Submission, clarification, explicit approvals, **Ask**, and cancellation stay in the CLI; the graphical companion is read-only stage/status, artifacts, results, and history. Native MCP confirmation binds each decision to its exact action, contract and source revision; an ordinary chat answer never grants execution consent. Manual review gates remain the default; bounded YOLO is opt-in within buildout. See [the operating model and Wave setup](docs/session-workbench.md).

For quick startup, run `npm run devr:install` once, then open a new PowerShell terminal inside Wave and run **`devr`** from any directory. Select a saved engagement by number or create one; it starts the factory if needed and hands that terminal over to the saved Copilot conversation. The factory UI opens **left** of the starting terminal; the project explorer opens **right**, either immediately or when buildout first creates its folder. No separate launcher pane or extra project shell remains. Automatic placement targets Wave **0.14.5** and requires PowerShell 7 on Windows. The installer preserves existing profile content and removes the old managed **Factory Sessions** button. `npm run wave` remains a repository-local fallback.

Opening a selected session now starts a Copilot guidance turn automatically. Ask “What's next?”, “Ask”, “Status”, or “Cancel active work”. Dismissing a question only pauses the interaction; stopping a worker requires a separate explicit confirmation and preserves saved history. After upgrading, stop managed applications and restart an older factory once; the launcher detects incompatible workflow versions instead of silently reusing them. No profile reinstall is needed.

Workflow menus default to **Pause**; action confirmation requires both **Approve** and an explicitly checked authorization box. Completed runs support confirmed, two-minute **documentation-only corrections** to named existing README/docs files without reopening the contract or rebuilding. Final reviews inspect post-validation artifacts, including generated lockfiles. Run & Assess can record an agreed loopback HTTP response and verified shutdown; process startup is never readiness. Checks, agent reviews, human attestations and correction history retain separate provenance and source revisions, with historical/unbound evidence labeled rather than promoted to a new pass. These engine capabilities do not adopt saved kaizen proposals.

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

Each new run, including an imported handoff, reserves an empty numbered project directory. Numbering continues after the highest existing project number, including after restarts; existing folders/files are never overwritten by allocation. Cancelled or failed projects stay in place, so numbers can have gaps. Do not delete a project folder while its run is active. Existing runs retain their recorded paths; this change does not move earlier output.

Only generated projects belong here. Architecture drafts remain in `architecture-work`, approved handoffs in `specs`, and run logs/reviews in `.devr\runs` within this repository. Override the output root before starting the server if needed:

```powershell
$env:DEVR_OUTPUT_ROOT = 'D:\factory-output'
npm run dev
```

## Architecture wingman

Use it directly in this Copilot CLI:

```text
/agent architecture-wingman
```

Or start a new session from this repository:

```powershell
copilot --agent architecture-wingman
```

The transparent source of truth is `agents\architecture-wingman\AGENT.md`. Its twelve `skills\<name>\SKILL.md` procedures cover drivers, quality attributes, domain boundaries, strategic value, alternatives, tradeoffs, assumptions, risks, decisions, modeling, fitness functions, and conformance. Its `references` contains methodology/pattern/tactic/quality guidance; its `schemas` defines architecture records. The shared factory contract lives in `shared\specifications.ts` with generated JSON Schemas under `shared\schemas`. `EXECUTION.md` documents the process, commands, artifact locations, and approval boundary.

The `.github\agents` profiles and `.github\skills` adapters make these files discoverable without user-level settings or plugin installation. Select individual skills by their slash-command names, such as `/analyze-architectural-tradeoffs`. If newly created files do not appear in the current session, start a new CLI session. `npm run agents:sync` discovers all roles under `agents`, generates their thin agent/skill adapters, and refreshes shared factory JSON Schemas; `npm run agents:sync -- --check` detects drift. `architecture:sync` remains a compatibility alias. See `agents\README.md` for adding roles and avoiding skill-name collisions.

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

### Optional standalone SDK adapter

The earlier SDK CLI is still available when a separate terminal UI is useful:

```powershell
npm run wingman -- --input ".\notes.md" --input ".\domain.json" --input ".\context.png" --constraint "25-minute implementation" --constraint "No external services"
```

The adapter loads the same canonical `AGENT.md` and skill procedures rather than maintaining a second policy prompt. It has no code-writing or execution tools. Images are sent as native vision attachments, not treated as filenames in a prompt. Use a vision-capable model with `--model` when supplying pictures.

Normal text continues the discussion. `/add "<file>"` adds an input; `/constraint <text>` adds a constraint. `/spec` produces a draft for review. Continue discussing to revise it, then regenerate with `/spec`. **`/approve` saves the current specs and exits; it never launches the factory.** `/quit` exports nothing. New inputs invalidate draft approval, and unresolved blocking questions prevent handoff.

The standalone adapter defaults to a new timestamped directory under `specs`; `--out "<new-directory>"` changes it. Native export takes an explicit destination. Both refuse to overwrite existing directories. The approved package contains:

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

The standalone adapter accepts PNG/JPEG/WebP and UTF-8 Markdown, text, JSON, YAML, Mermaid, CSV, XML, and draw.io files. Export PDF/Word material to text or pictures first. Its intake is limited to 20 files, 60 KB total text, and 20 MB total images (8 MB per image), with discussion held in memory. Native CLI uses the current session and its attachment capabilities instead. Approved packages contain specs and evidence metadata, not raw image copies. Inputs are sent to Copilot, so use only permitted, non-sensitive material. Architecture work and approved specs are not ignored by Git; review before committing.

## Factory workflow

1. **Import specifications:** choose the wingman's `manifest.json` in the web UI. The factory validates the contract and preserves the approved architecture rather than regenerating it. Import does not execute anything. The original problem-brief/architecture flow remains available as a legacy input option.
2. **Separate execution approval:** review the imported contract and supply any clarifications. Explicitly consent to host execution before approving. Approving specs in the CLI is not execution consent.
3. **Execution:** an implementation session writes source, focused tests, and startup instructions into its reserved `C:\repos\factory-output\project<number>` directory (or configured output root). The harness itself is not an agent-editable target.
4. **Validation and review:** the harness runs `npm install --ignore-scripts`, `npm run test`, and `npm run build`. Separate read-only SDK sessions review security, performance, correctness, and maintainability. Findings require actual file/line references.
5. **Remediation:** medium/high/critical findings and failed checks drive bounded fixes, followed by new checks and all four reviews. Low findings are advisory. Completion requires passing commands and no blocking findings. Exhausting the selected limit produces **blocked**, not success.

The UI exposes the architecture gate, project files, review history, executed command output, and agent activity. Run metadata persists in `.devr\runs` and is ignored by Git; generated projects live outside the repository by default. Only one phase pipeline runs at a time. Architecture proposals can remain awaiting approval while another run begins. Cancel preserves artifacts. After a restart, unfinished active runs become interrupted; awaiting-approval proposals can still be approved. Restart interrupted work by creating a new run.

## Trust boundary

**This is not a sandbox.** File tools reject traversal, symlinks, dependency directories, Git metadata, and `.env` paths. Built-in tools and inherited instructions are disabled; reviewers cannot write or execute. The web server binds to loopback and rejects unexpected hosts and cross-origin requests.

These controls are not isolation from generated code. Approving execution runs generated npm scripts and their dependencies **on your host**, with a reduced environment. Install hooks and pre/post script hooks are disabled, but explicit test/build scripts can still execute arbitrary code, access host files, and use the network. Commands have a three-minute timeout and cancellation terminates their process tree; hostile code can evade such controls. Use a disposable VM/container and non-sensitive briefs. Do not run this on a shared production machine or expose the server publicly. Persisted briefs, logs, and artifacts may contain sensitive input; keep them local.

AI reviews and successful commands are evidence, not a guarantee of correctness, security, or performance. Performance conclusions require measurement. Use during an actual interview only if the interviewer explicitly permits AI assistance.

## Development

```powershell
npm test
npm run build
npm run test:ui
```

`agents` is the extensible catalog; `agents\architecture-wingman` owns its native role, canonical skills, references, record schemas, and execution helpers. `scripts\sync-agents.ts` generates discovery adapters. `wingman\session.ts` owns standalone SDK discussion/intake/approval; `shared\specifications.ts` validates the shared handoff; `wingman\export.ts` renders documents. `server\agents.ts` adapts SDK sessions and structured results. `server\orchestrator.ts` owns factory gates and termination criteria. `server\workspace.ts` implements project-only tools and validation commands. `src\main.tsx` is the React UI. Standard tests use a deterministic driver, so they do not consume Copilot credits.

UI smoke tests use installed Microsoft Edge on Windows; on other platforms, run `npx playwright install chromium` first. `npm run test:sdk` is an optional **live, credit-consuming** check of authentication, restricted custom tools, wingman image interpretation and specification generation. It also requires a browser to render a synthetic diagram fixture. Set `DEVR_TEST_MODEL` to override its default model.
