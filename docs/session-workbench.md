# Wave session workbench

The session is the durable collaboration around **one project/design engagement**, across sittings and improvement cycles. Wave is its text/graphical surface, not its state store. The existing factory remains the implementation engine.

## Open the workbench

### Startup session picker

Install the PowerShell command once from this repository:

```powershell
npm run devr:install
```

Open a new PowerShell terminal **inside Wave**, then run this from any directory:

```powershell
devr
```

The picker lists saved sessions by title and stage; select a number, or **N** to create a new engagement. No session ID or copied launcher command is required. **R** refreshes the list and **Q** exits the picker, returning to PowerShell.

Selection opens the guided factory panel and hands the terminal over to the saved Copilot conversation. No separate launcher pane or additional project shell remains. Reusing the initialized Wave terminal preserves its native Wave connection for the project explorer. Run `devr` in another Wave terminal to open another engagement; it does not switch an existing Copilot pane. First use creates an ID-bound conversation; existing `devr-<session-id>` named conversations are located from their local metadata and resumed by ID. Conversation transcripts are not read by the launcher. Close a previous live CLI for that session before reopening it. Launch errors remain visible in the terminal.

Automatic placement anchors both new panes to the starting terminal: **Factory UI | Copilot | Project explorer**. It uses Wave 0.14.5's native `createblock` RPC with `splitleft` and `splitright`, then requests focus on the original terminal. Existing panes are not moved, replaced or closed. The adapter checks `wsh version` and rejects unverified versions rather than guessing placement. It uses only the authentication context inherited from that local Wave terminal; tokens are not passed in command arguments or saved to files. On Windows, PowerShell 7 provides the AF_UNIX socket transport that Node's Windows named-pipe transport cannot use. PowerShell 5 can still run `devr` when PowerShell 7 is installed.

An already-installed `devr` function points at this checkout's scripts, so this layout update needs no profile reinstall or factory restart. It applies to the next launch, not panes already open.

The session already persists `projectPath` when its first buildout creates the project folder. While the native Copilot terminal is running, a lightweight watcher checks the session list every 1.5 seconds and opens that actual directory as a native preview/explorer pane to the right of the same starting terminal. An existing folder opens on session launch; a newly created folder opens when it becomes available. The watcher waits for a real directory, retries transient failures, and stops after successfully opening the explorer so it does not create duplicate panes. It also stops when Copilot exits. A focus-restoration failure after successful creation is reported without retrying pane creation. No project folder is invented or created just to populate the explorer. Reopening the session opens a new explorer for its saved folder; existing explorer panes are not reused or closed.

If a creation request loses its response, Wave may already have opened the pane. The watcher reports that uncertainty and stops rather than blindly creating duplicates. Check the workspace before reopening.

If needed, the picker starts the factory in its own visible Wave terminal and waits for HTTP readiness. An already-running factory must identify this repository; a different checkout, outdated service or occupied port is reported, not killed or replaced. After upgrading from an older factory, restart that factory once. The picker never launches the generated application, authorizes a build, or starts a model turn.

The installer adds a marked `devr` function to the current-user, all-hosts startup profiles of installed PowerShell versions (Windows PowerShell and PowerShell 7 on Windows). It preserves unrelated profile content and encoding, backs up existing profiles as `<profile>.devr-backup`, and updates only its own marked block on subsequent installs. Existing unmanaged `devr` definitions or blocks owned by another checkout are not overwritten. Use `--profile <file>` to choose a profile explicitly, or `--print` to inspect the generated function without installing. Remove the marked block to uninstall. It does not change your default shell or automatically launch devr when a terminal opens.

The old managed **Factory Sessions** button is removed from `~\.config\waveterm\widgets.json`; unrelated widgets are preserved and the pre-removal file is backed up as `widgets.json.devr-launcher-backup`. Already-open panes are not closed. Use `--config-dir <directory>` for a nondefault Wave configuration location. `npm run wave:install` remains a compatibility alias for the new installer.

`devr --url http://127.0.0.1:4311` selects another local factory port; pass `--url` to the installer to persist that default. From a Wave terminal in this repository, `npm run wave` is a fallback using the same picker and project-folder watcher. Outside Wave, `devr` reports that native Wave context is required rather than opening a disconnected browser.

### Direct session launcher / manual fallback

Start the factory yourself when using a direct session ID:

```powershell
npm run dev
```

Open `http://127.0.0.1:4310/sessions` and create a session. In a **Wave terminal**, from this repository, open its graphical panel and real Copilot CLI:

```powershell
npm run wave -- --session <session-id>
```

The direct launcher uses the same version-checked native layout adapter and runs Copilot in the current terminal. It requires initialized local Wave context with `wsh` available, an already-running local factory, an installed/authenticated Copilot CLI, and PowerShell 7 on Windows. It does not install software, alter Wave settings, start a model request, approve execution, or start the generated app. Running the direct launcher again opens more blocks but does not create another factory session.

The CLI starts with a session-bound MCP bridge supplied through `--additional-mcp-config`; no global Copilot configuration is changed. In that Copilot terminal, say **"Connect to my factory session and guide me through consultation."** Copilot can read the current stage, record discussion, publish drafts, and propose the next action. The adjacent panel reflects those tool-reported updates and presents exact actions for your confirmation.

Before any project exists, the CLI opens in the factory directory. After buildout, reopen it to start in the project directory. No additional project shell is opened; you can open one manually in Wave if needed. Existing terminals are never silently moved to another directory.

On a later sitting, add `--resume` to resume the named Copilot CLI conversation instead of starting another one. Close its previous CLI process first; the factory session and its history exist independently of that CLI process.

To inspect commands without opening Wave blocks:

```powershell
npm run wave -- --session <session-id> --print
```

Use `--url http://127.0.0.1:4311` for another local factory port. Only loopback HTTP URLs are accepted.

## Seven stages

| Stage | Human and agent interaction | Gate/output |
| --- | --- | --- |
| Consultation | Whiteboard, discuss and write with Copilot in the real CLI; it records meaningful exchanges and an evolving design summary. Existing notes can also be supplied through the panel. | Saved, tool-reported discussion and consultation notes. Image/file intake is not implemented in the panel. |
| Generation | The same CLI conversation reads canonical wingman instructions and applicable skill procedures, reports the Generation stage, and publishes a specification when asked. | An unapproved, versioned draft with evidence, contracts, tasks, assumptions and questions. |
| Architecture review | Negotiate through feedback and regeneration; inspect the full contract and its blocking questions. | Explicit approval of the latest revision. This never grants host-execution consent. |
| Buildout | Authorize an objective, execution mode, repair limit, and time limit. Worker implements the approved contract. | Actual source, command results, independent reviews and source-history snapshots. |
| Workbench review | Inspect security, performance, correctness and maintainability reports against code. | Human-selected remediation in manual mode, or bounded remediation in YOLO mode. |
| Run & assess | Launch/stop the generated application's `npm start`, or use the real project shell. Exercise the app and record commands and observations. | Human assessment tied to a source revision, separate from engine completion. |
| Kaizen | Discuss evidence and root causes first. Only then explicitly request an improvement draft and choose whether to adopt it. | Project-specific lessons for spec negotiation or approved shared factory guidance; another cycle in the same project. |

In the connected workflow, consultation, specification negotiation and kaizen stay in the same interactive Copilot CLI conversation. Buildout and independent reviews still use the factory's SDK engine. Both CLI model turns and SDK agents consume account credits; MCP reads/writes themselves do not start model calls. The panel's separate SDK generation/discussion controls remain available as a manual fallback, not the primary conversation. Wave AI is not substituted for Copilot.

## Bounded autonomy

Manual mode is the default: implementation and four independent reviews run, then unresolved issues pause for human direction before repairs. YOLO is a deliberate pocket of autonomy **inside buildout**: implement, validate, review, remediate, and re-review within the authorized repair-round and elapsed-time limits.

Both modes preserve the contract boundary. Revising an approved spec requires explicitly reopening architecture review, creating an unapproved revision, and approving it. A new spec approval still does not authorize execution.

The engine's `completed` means its checks passed and reviewers reported no blocking findings. It is not human acceptance. Exhausted bounds, conflicts and unresolved defects do not become success. No spending cap is promised: account billing is not an enforceable limit in this integration.

YOLO cannot complete the human Run & Assess stage, draft factory changes without the preceding discussion, or adopt its own lessons.

## One project, many cycles

The session records immutable-in-intent specification revisions and cycle history, linked factory runs, assessments, conversations and improvement decisions. Later cycles reuse the original project instead of allocating a fresh output directory.

Before authorizing continuation, inspect the current source revision. Continuation rejects stale revision consent. Source snapshots preserve prior and resulting states outside the generated project. During guarded session agent writes, unexpected source changes cause a conflict rather than silently replacing external edits. These controls are not filesystem isolation; avoid concurrent editing while a buildout is active, and use normal version control for comprehensive project history.

The application must be stopped before further buildout or a new cycle. The managed Run control executes only the project's explicit `start` script; it does not guess arbitrary commands or ports. A spawned process is labeled as a process, not a healthy application: verify readiness through its output, browser or shell yourself. The assessment command log is a **human attestation**, not a claim that the factory independently observed those commands.

On restart, active model operations and applications are marked interrupted rather than complete. The UI cannot safely claim control over an application inherited from a crashed factory; inspect and stop it externally, then explicitly confirm that it is stopped.

## Kaizen and agent guidance

Analysis reports and hands-on observations are evidence, not automatically permanent rules. Discuss whether a finding reflects a spec omission, implementation mistake, or reusable weakness before requesting a proposal.

Adopting a **specification** proposal records a lesson for the next negotiation; it does not rewrite the current approved contract. Adopting a **factory** proposal saves bounded, versioned-by-adoption guidance that is supplied to future architecture, implementation, review and kaizen agent requests. Existing agent source files are not rewritten. Current in-flight requests do not change retrospectively.

The guidance remains subordinate to the approved contract, permissions and human decisions. Its effectiveness is unverified until a subsequent cycle supplies evidence. The target is fewer preventable defects, not suppressed findings or weaker checks.

## Live Copilot bridge

The launcher creates `.devr\session-mcp\<session-id>.json` with an absolute Node/TypeScript MCP command, the local factory URL, and this one session ID. Copilot receives `factory_session`, the canonical architecture guide, discussion recording, specification/improvement publishing, review evidence, and action-proposal tools. It has **no bridge tool for approving its own requests**.

Copilot publishes drafts, not approvals. The panel shows each proposed action and its exact bounds or human-assessment text. Explicit confirmation uses the existing lifecycle controls; specification approval, host execution, human acceptance and guidance adoption remain distinct. Requests are bound to the session version, run and inspected source revision. If those change, the request fails rather than silently approving newer material; ask Copilot to reread and repropose. Reject requests you do not want.

The activity indicator means **last MCP tool activity**, not that Copilot is continuously connected or currently reasoning. Discussion records are supplied by Copilot; the CLI's full transcript, keystrokes, tool approvals and attachments are not automatically captured. Reopen or resume the CLI through the launcher after changing its MCP configuration; an already-open CLI does not acquire the bridge automatically. Restart a previously running factory after upgrading its server code.

This is a workflow boundary, not a capability sandbox. A CLI with broad shell/file permissions could bypass the workflow; do not grant it blanket approval to mutate factory state or execute generated code outside the human gates.

### Optional snapshot fallback

The launcher saves a point-in-time context handoff under `.devr\session-context\<session-id>.txt`. Ask the interactive Copilot CLI to read that file, or copy context from the session panel. Refresh live context from the factory directory with:

```powershell
npm run wave -- --session <session-id> --context
```

This includes the latest spec, review findings, observations and recent discussion. It is a read-only snapshot fallback, not the live MCP connection. Launching adjacent panes without the MCP configuration does not share state.

## Persistence and trust

Sessions live under `.devr\sessions`, run evidence under `.devr\runs`, and approved shared guidance in `.devr\factory-guidance.json`. Generated projects remain under the configured factory output root. Closing a Wave block does not delete any of them.

The service remains loopback-only with the existing Host/Origin checks. **Neither Wave nor this workbench is a sandbox.** Explicitly authorized generated install/test/build/start scripts execute on the host. A reduced child environment and process-tree stop controls do not isolate host files or the network. Use a disposable environment for untrusted designs and generated code. Do not supply sensitive interview material without permission.

Wave documentation: [wsh overview](https://docs.waveterm.dev/wsh), [command reference](https://docs.waveterm.dev/wsh-reference).
