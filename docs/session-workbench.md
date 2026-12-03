# miniFac session workbench

The session is the durable collaboration around **one project/design engagement**, across sittings and improvement cycles. Wave is its text/graphical surface, not its state store. The existing factory remains the implementation engine.

## Open the workbench

### Startup session picker

Install the PowerShell command once from this repository:

```powershell
npm run miniFac:install
```

Open a new PowerShell terminal **inside Wave**, then run this from any directory:

```powershell
miniFac
```

The picker lists saved sessions by title and stage; select a number, or **N** to create a new engagement. No session ID or copied launcher command is required. **R** refreshes the list and **Q** exits the picker, returning to PowerShell.

Selection opens the read-only graphical companion and hands the terminal over to the saved Copilot conversation. A startup `--interactive` prompt asks Copilot to read current state, report the stage, and present native workflow choices. This starts a model turn (and consumes normal Copilot credits), not a build or approval. No separate launcher pane or additional project shell remains. Reusing the initialized Wave terminal preserves its native Wave connection for the project explorer. Run `miniFac` in another Wave terminal to open another engagement; it does not switch an existing Copilot pane. First use creates an ID-bound conversation; both `miniFac-<session-id>` and older `devr-<session-id>` named conversations are located from their local metadata and resumed by ID. Conversation transcripts are not read by the launcher. Close a previous live CLI for that session before reopening it. Launch errors remain visible in the terminal.

Automatic placement anchors both new panes to the starting terminal: **Factory UI | Copilot | Project explorer**. It uses Wave 0.14.5's native `createblock` RPC with `splitleft` and `splitright`, then requests focus on the original terminal. Existing panes are not moved, replaced or closed. The adapter checks `wsh version` and rejects unverified versions rather than guessing placement. It uses only the authentication context inherited from that local Wave terminal; tokens are not passed in command arguments or saved to files. On Windows, PowerShell 7 provides the AF_UNIX socket transport that Node's Windows named-pipe transport cannot use. PowerShell 5 can still run `miniFac` when PowerShell 7 is installed.

When upgrading an older installation, run `npm run miniFac:install` to replace this checkout's owned `devr` profile block and remove retired launcher flags, then open a new PowerShell terminal. Restart a factory running older server code after stopping its managed applications and active work; the launcher refuses an incompatible workflow protocol rather than replacing that process. Relaunch Copilot to load the updated MCP tools.

The session already persists `projectPath` when its first buildout creates the project folder. While the native Copilot terminal is running, a lightweight watcher checks the session list every 1.5 seconds and opens that actual directory as a native preview/explorer pane to the right of the same starting terminal. A saved project opens on session launch. If the session has no project at launch, the watcher waits for its first Build to reach Align or stop before opening the folder: Wave's directory listing does not automatically refresh when files are subsequently written, so opening the newly allocated, empty directory is too early. The watcher also waits for a real directory, retries transient failures, and stops after successfully opening the explorer so it does not create duplicate panes. It also stops when Copilot exits. A focus-restoration failure after successful creation is reported without retrying pane creation. No project folder is invented or created just to populate the explorer. Reopening the session opens a new explorer for its saved folder; existing explorer panes are not reused or closed.

If a creation request loses its response, Wave may already have opened the pane. The watcher reports that uncertainty and stops rather than blindly creating duplicates. Check the workspace before reopening.

If needed, the picker starts the factory in its own visible Wave terminal and waits for HTTP readiness. An already-running factory must identify this repository and the compatible workflow protocol; a different checkout, outdated service or occupied port is reported, not killed or replaced. The picker itself does not launch a model; after selection, Copilot's startup guidance does. Neither action authorizes a build or launches the generated application.

### CLI interaction and cancellation

Say **“What's next?”** for a stage-specific prompt, **“Ask”** to return to ordinary conversation, **“Status”** for recorded progress and blockers, or **“Cancel active work”** to review the current cancellation target. Questions and drafting stay in this conversation; SDK sessions are execution/review workers, not a competing chat.

`factory_workflow` offers only the current stage's choices. Build execution mode, repair bounds, optional retry focus, actual assessment evidence, and next-cycle objectives are collected in native MCP forms. `factory_confirm_action` displays the cycle objective, exact saved action, source-state binding, project revision, run, and applicable host-execution or human-attestation warning. Approval is obtained from the client's elicitation response, never from a model-supplied `approved` argument.

In Review, one native form shows the complete eligible specification and offers discussion, revision or approval. Choosing specification approval records that approval without a second confirmation form, then immediately opens Build settings without another menu or a return-to-chat handoff. This also applies when approving a saved specification request. Dismissing Build setup leaves the contract approved and starts no build; execution still requires its own confirmation.

The **cycle objective** is established in Frame and made concrete through scope and acceptance criteria in Specify. Copilot saves it with `factory_record_exchange`'s `cycleObjective`; changing it invalidates an existing draft, and approved inputs require reopening before edits. Later cycles inherit the objective explicitly agreed in Reflect and use evaluation findings to specify the changes while preserving unchanged requirements. Build shows the objective already reviewed with the contract instead of asking for a new one. Its first attempt collects only mode and limits; same-cycle retries may add an optional narrower repair focus without replacing the objective or expanding scope. Existing sessions retain their saved cycle objective.

Prompts explicitly separate **current state**, **suggested next step**, **selected action** and **authorization**. “Discuss” selects a conversation, not a recommendation or approval. Every menu defaults to **Pause**. Selecting **Approve** is the single explicit consent to the displayed exact action; there is no additional authorization checkbox. Accepting the default grants no permission.

**Ask**, **Pause**, declined/cancelled forms, and an interrupted confirmation grant no approval. They do not stop existing workers. Ask returns to conversation rather than reopening the menu immediately. Explicitly confirmed cancellation stops the bound build/review run, or requests abort of a bounded documentation worker; a late result cannot turn an aborted correction into success. Stopping a generated application is a separate choice. No cancellation deletes the session or its saved history.

Old pending requests can be inspected or rejected. A changed state expires approval rather than rebinding the request to new material. Missing native elicitation support fails closed: reconnect with an interactive client; no UI checkbox or ordinary chat response is substituted.

After build or repair authorization, Copilot follows the attempt with bounded status waits, announces implementation-to-Align progress, then reports its iterations, checks, findings and stop reason rather than returning to idle at startup. Status reads can wait up to 15 seconds for a recorded update, and the companion polls every 1.5 seconds. Pausing monitoring does not cancel the worker. Delivery of unsolicited updates into an idle or disconnected CLI is not guaranteed. A started application is not necessarily responsive, and engine completion is not human acceptance.

The installer adds a marked `miniFac` function to the current-user, all-hosts startup profiles of installed PowerShell versions (Windows PowerShell and PowerShell 7 on Windows). It preserves unrelated profile content and encoding, backs up existing profiles as `<profile>.miniFac-backup`, and updates only its own marked block on subsequent installs. An owned legacy `devr` block is replaced in place; earlier `.devr-backup` files and unrelated `devr` commands are preserved. Existing unmanaged `miniFac` definitions, malformed or multiple managed blocks, or blocks owned by another checkout are not overwritten. Use `--profile <file>` to choose a profile explicitly, or `--print` to inspect the generated function without installing. Remove the marked block to uninstall. It does not change your default shell or automatically launch miniFac when a terminal opens.

The installer does not create, migrate or remove Wave widgets. Remove any obsolete **Factory Sessions** button manually from your personal Wave configuration. Existing panes are never closed by installation.

`miniFac --url http://127.0.0.1:4311` selects another local factory port; pass `--url` to the installer to persist that default. From a Wave terminal in this repository, `npm run wave` is a fallback using the same picker and project-folder watcher. Outside Wave, `miniFac` reports that native Wave context is required rather than opening a disconnected browser.

### Direct session launcher / manual fallback

Start the factory yourself when using a direct session ID:

```powershell
npm run dev
```

Create or select a session with `miniFac`. For an already-known session ID, in a **Wave terminal**, from this repository, open its graphical companion and real Copilot CLI:

```powershell
npm run wave -- --session <session-id>
```

The direct launcher uses the same version-checked native layout adapter and runs Copilot in the current terminal. It requires initialized local Wave context with `wsh` available, an already-running compatible factory, an installed/authenticated Copilot CLI with native MCP elicitation, and PowerShell 7 on Windows. It starts the guidance turn, not execution or the generated app. It does not install software or alter Wave settings. Running the direct launcher again opens more blocks but does not create another factory session.

The CLI starts with a session-bound MCP bridge supplied through `--additional-mcp-config`; no global Copilot configuration is changed. It reads the saved stage and offers guidance automatically. Copilot records discussion, publishes drafts, and presents exact actions for human confirmation in the terminal. The companion reflects saved state and evidence; it submits no workflow mutations and has no session selector. Choose sessions in the terminal so the graphical view cannot silently diverge from the CLI's binding.

Before any project exists, the CLI opens in the factory directory. After buildout, reopen it to start in the project directory. No additional project shell is opened; you can open one manually in Wave if needed. Existing terminals are never silently moved to another directory.

On a later sitting, add `--resume` to resume the named Copilot CLI conversation instead of starting another one. Close its previous CLI process first; the factory session and its history exist independently of that CLI process.

To inspect commands without opening Wave blocks:

```powershell
npm run wave -- --session <session-id> --print
```

Use `--url http://127.0.0.1:4311` for another local factory port. Only loopback HTTP URLs are accepted.

## Seven stages

See the [Mermaid workflow and elicitation map](workflow-elicitations.md) for user decision points, exact form families, the Build/Align loop, and optional application controls.

| Stage | Human and agent interaction | Gate/output |
| --- | --- | --- |
| Frame | Establish the cycle objective from the desired outcome and clarify material with Copilot in the real CLI; it records actual exchanges and an evolving design summary. | Saved cycle objective, tool-reported discussion and consultation notes; the panel presents them without input forms. |
| Specify | Make the cycle objective concrete through scope and acceptance criteria. The same CLI conversation reads canonical wingman instructions and publishes a specification when asked. Later cycles use the objective agreed in Reflect and preserve unchanged requirements. | An unapproved, versioned draft with evidence, contracts, tasks, assumptions and questions. |
| Review | Negotiate through feedback and regeneration; inspect the full contract and its blocking questions. | Explicit approval of the latest revision. This never grants host-execution consent. |
| Build | Carry the approved cycle objective forward; authorize execution mode, repair limit, and time limit. Same-cycle retries may add a narrower repair focus. Worker implements the approved contract. | Actual source, command results, independent reviews and source-history snapshots. |
| Align | Inspect security, performance, correctness and maintainability reports against code. Report attempted implementation/repair passes, review rounds, checks and remaining findings. | Human-selected remediation in manual mode, or bounded remediation in YOLO mode. Verified nonblocking completion automatically enters Evaluate; advisories remain visible. |
| Evaluate | Review the automated findings and delivered product against the approved specification, including hands-on exercise. Choose **Accept result** or **Request changes**, record actual commands and observations, and explicitly confirm. Factory-managed `npm start` is optional; execution in the real project shell counts. | Human judgment of findings and product, tied to a source revision and separate from engine completion. |
| Reflect | Discuss evidence and root causes first. Only then explicitly request an improvement draft and choose whether to adopt it. | Project-specific lessons for spec negotiation or approved shared factory guidance; another cycle in the same project. |

In the connected workflow, consultation, specification negotiation and reflection stay in the same interactive Copilot CLI conversation. Buildout and independent reviews use bounded SDK workers. Both CLI model turns and SDK workers consume account credits; MCP reads/writes themselves do not start model calls. The graphical companion has no separate SDK conversation controls. Direct run creation/import/approval/cancellation and session-action APIs are removed; mutations use the version-bound CLI bridge. Read-only run/file APIs preserve historical evidence. Wave AI is not substituted for Copilot.

## Bounded autonomy

Manual mode is the default: implementation and four independent reviews run, then unresolved issues pause for human direction before repairs. YOLO is a deliberate pocket of autonomy **inside buildout**: implement, validate, review, remediate, and re-review within the authorized repair-round and elapsed-time limits.

Both modes preserve the contract boundary. Revising an approved spec requires explicitly reopening architecture review, creating an unapproved revision, and approving it. A new spec approval still does not authorize execution.

**Returning to buildout:** entering Evaluate does not close an unassessed cycle. With the application stopped, a paused review still offers one scoped remediation pass within its remaining repair limits. A completed, blocked, failed, cancelled or interrupted run offers **Return to buildout: set new limits and optional repair focus** from Align or Evaluate. Keep the cycle objective and confirm a fresh repair limit, time limit and any optional narrower focus; this creates a separately bounded run on the same project and approved specification, not a silent extension of the stopped run. The worker receives prior findings, recommendations and validation as historical context, then runs fresh validation and reviews. Earlier run evidence and manual edits are preserved. Reopen architecture only to change requirements. After a recorded human assessment, use the existing next-cycle flow instead.

The engine's `completed` means its checks passed and reviewers reported no blocking findings. It is not human acceptance. Exhausted bounds, conflicts and unresolved defects do not become success. No spending cap is promised: account billing is not an enforceable limit in this integration.

YOLO cannot complete the human Evaluate stage, draft factory changes without the preceding discussion, or adopt its own lessons.

### Process-flow corrections and evidence

Build and Align iterate within the authorized repair and time limits. When an attempt is blocked, native menus and confirmations lead with **AUTOMATED ATTEMPT STOPPED - HUMAN DECISION REQUIRED**, the actual stop reason, recorded blockers/failed checks and repair passes used. Exhaustion is not success. The human can discuss the evidence, review findings and product in Evaluate without accepting them, or scope a **new** bounded Build/Align attempt. Scope collection and execution confirmation remain separate; the stopped run's limits and evidence are never silently reset.

When Align finishes, the companion's current-status card and actively monitored CLI report the machine-to-human handoff: **Ready for your evaluation**. This requires successful install/test/build checks and all four specialist reports, without blocking findings, bound to the current source revision. Advisory findings stay visible. A completed run with stale, incomplete or unbound evidence asks for inspection instead; blocked, failed, cancelled, interrupted or repair-paused runs never receive a successful handoff.

Verified nonblocking completion **automatically enters Evaluate**, without another entry-confirmation form. Low-severity advisories do not prevent entry, but the report distinguishes **no blockers** from **all recorded issues resolved**. The report includes attempted implementation and repair passes, complete review rounds, current-round check results, latest finding details and recommendations, and evidence limitations. Earlier resolved findings are not counted as current blockers; stale or incomplete evidence never justifies claiming resolution.

Automatic entry does not run the application, attest hands-on execution or record acceptance. Perform human assessment, then choose **Accept result** or **Request changes** and explicitly confirm. Blocked, failed, cancelled, interrupted, repair-paused or unverifiable runs stay in Align unless the human explicitly chooses to inspect them in Evaluate. Copilot follows an authorized attempt until it stops or monitoring is paused; a one-off status question does not itself start an ongoing watch. An idle or disconnected CLI is not guaranteed unsolicited notifications. The companion independently refreshes its saved-state view.

After a run completes, select **Scope a documentation-only correction** or ask Copilot to propose `correct_documentation`. Supply the exact objective and up to ten existing project-relative files: a root README (`.md`, `.txt`, `.rst`) or documentation under `docs`. Source, configuration, dependencies, agent/skill instructions, traversal and hidden paths are refused. Stop the application first. Native confirmation binds the objective and file list to the inspected source revision.

This is a separate, at-most-two-minute SDK worker with restricted documentation writes, read-only artifact inspection and no command tools. It does not reopen the specification, reset remediation limits, install, rebuild or rerun specialist reviews. The factory verifies that only authorized documentation changed and preserves before/after source snapshots. Its verification establishes write scope, not semantic correctness or human acceptance; the content summary remains agent-reported. Failed/cancelled corrections retain partial changes and their actual resulting revision when inspectable. Concurrent source changes cause a conflict rather than silent replacement. Interrupted corrections are not resumed or marked successful after restart.

The original run, reviews, checks, human assessments and guidance adoption records remain unchanged. Documentation corrections have their own append-only history. Existing post-validation reviewers now explicitly reconcile README/startup claims with actual package scripts, generated lockfiles and final artifacts. No additional review phase or automatic guidance adoption is introduced.

For managed applications, choose **Check an explicitly agreed local HTTP response** or propose `verify_readiness`: provide a loopback HTTP(S) URL, expected status and optional expected text. No port or endpoint is guessed. Requests reject credentials, queries, fragments and redirects; each check has a five-second timeout and 64 KB response limit. The factory records actual status/body evidence or failure with its application launch and source revision. Source/application changes during the check invalidate readiness. This is a point-in-time observation, not continuous monitoring or human acceptance.

Stopping waits for observed managed-process exit rather than trusting a stop request. If an HTTP endpoint was agreed for that launch, shutdown also requires observed connection refusal there. Timeouts, failed termination and still-responsive endpoints produce **stop_unconfirmed**, not stopped; unrelated processes are never terminated to force a passing result. Without an agreed endpoint, evidence explicitly says only process exit was checked. External-stop confirmation remains a **human attestation** and never overwrites an unconfirmed factory observation.

Command checks identify the **factory** as observer; specialist reports identify an **agent**; Run & Assess remains **human** evidence. New checks/reviews carry source revisions and timestamps. The companion and MCP distinguish current source, historical source and legacy evidence with unknown revision. A manual or documentation-only fix must not silently convert an old report into a fresh pass. After a later change, even a previous human acceptance remains tied to its original revision.

## One project, many cycles

The session records immutable-in-intent specification revisions and cycle history, linked factory runs, assessments, conversations and improvement decisions. Later cycles reuse the original project instead of allocating a fresh output directory.

Before authorizing continuation, inspect the current source revision. Continuation rejects stale revision consent. Source snapshots preserve prior and resulting states outside the generated project. During guarded session agent writes, unexpected source changes cause a conflict rather than silently replacing external edits. These controls are not filesystem isolation; avoid concurrent editing while a buildout is active, and use normal version control for comprehensive project history.

The application must be stopped before further buildout or a new cycle. The managed Run control executes only the project's explicit `start` script; it does not guess arbitrary commands or ports. A spawned process is labeled as a process, not a healthy application: agree a native HTTP check as described above, or exercise it through your browser or shell and report your actual observations. The assessment command log is a **human attestation**, not a claim that the factory independently observed those commands.

On restart, active model operations and applications are marked interrupted rather than complete. The UI cannot safely claim control over an application inherited from a crashed factory; inspect and stop it externally, then explicitly confirm that it is stopped.

## Reflect and agent guidance

**Reflect** carries the spirit of **kaizen**: continuous improvement through small, deliberate changes grounded in experience. Evaluate asks whether the result works; Reflect looks back at how the work was done, including clarification, specification, implementation, review and human/agent handoffs. The aim is to preserve what worked, understand recurring friction, and tune processes and agent behaviors for subsequent cycles, not merely patch the latest artifact.

Analysis reports and hands-on observations are evidence, not automatically permanent rules. Discuss whether a finding reflects a spec omission, implementation mistake, or reusable weakness before requesting a proposal.

Adopting a **specification** proposal records a lesson for the next negotiation; it does not rewrite the current approved contract. Adopting a **factory** proposal saves bounded, versioned-by-adoption guidance visible to the native CLI and supplied to future SDK worker requests. Existing agent source files are not rewritten. Current in-flight requests do not change retrospectively.

The guidance remains subordinate to the approved contract, permissions and human decisions. Its effectiveness is unverified until a subsequent cycle supplies evidence. The target is fewer preventable defects, not suppressed findings or weaker checks.

## Live Copilot bridge

The launcher creates `.devr\session-mcp\<session-id>.json` with an absolute Node/TypeScript MCP command, the local factory URL, and this one session ID. Copilot receives `factory_session`, the canonical architecture guide, discussion recording, specification/improvement publishing, review evidence, action proposals, `factory_workflow`, and `factory_confirm_action`. It has **no model-callable approval flag**: confirmation requires a real native elicitation response.

Copilot publishes drafts, not approvals. The CLI confirmation displays each proposed action and its exact bounds or human-assessment text; the companion shows the saved request and outcome. Explicit confirmation uses the existing lifecycle controls; specification approval, host execution, human acceptance and guidance adoption remain distinct. Requests are bound to the session version, run and inspected source revision. If those change, approval fails rather than silently authorizing newer material; reread and repropose. Expired requests remain rejectable.

The activity indicator means **last MCP tool activity**, not that Copilot is continuously connected or currently reasoning. Discussion records are supplied by Copilot; the CLI's full transcript, keystrokes, tool approvals and attachments are not automatically captured. Reopen or resume the CLI through the launcher after changing its MCP configuration; an already-open CLI does not acquire the bridge automatically. Restart a previously running factory after upgrading its server code.

This is a workflow boundary, not a capability sandbox. A CLI with broad shell/file permissions could bypass the workflow; do not grant it blanket approval to mutate factory state or execute generated code outside the human gates.

The bridge is the sole supported session handoff. No context snapshot is written or accepted as a substitute for current state. Launching adjacent panes without the MCP configuration does not share state.

## Persistence and trust

For compatibility, sessions still live under `.devr\sessions`, run evidence under `.devr\runs`, and approved shared guidance in `.devr\factory-guidance.json`. Specification format markers and schema IDs also retain their existing `devr` identifiers. The rebrand does not move or rewrite saved work. Generated projects remain under the configured factory output root. Closing a Wave block does not delete any of them.

The service remains loopback-only with the existing Host/Origin checks. **Neither Wave nor this workbench is a sandbox.** Explicitly authorized generated install/test/build/start scripts execute on the host. A reduced child environment and process-tree stop controls do not isolate host files or the network. Use a disposable environment for untrusted designs and generated code. Do not supply sensitive interview material without permission.

Wave documentation: [wsh overview](https://docs.waveterm.dev/wsh), [command reference](https://docs.waveterm.dev/wsh-reference).
