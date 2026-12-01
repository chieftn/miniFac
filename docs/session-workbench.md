# Wave session workbench

The session is the durable collaboration around **one project/design engagement**, across sittings and improvement cycles. Wave is its text/graphical surface, not its state store. The existing factory remains the implementation engine.

## Open the workbench

Start the factory from this repository:

```powershell
npm run dev
```

Open `http://127.0.0.1:4310/sessions` and create a session. In a **Wave terminal**, from this repository, open its graphical panel, real Copilot CLI, and project shell:

```powershell
npm run wave -- --session <session-id>
```

The launcher uses documented `wsh web open` and `wsh run --cwd` commands. It requires Wave with `wsh` available, an already-running local factory, and an installed/authenticated Copilot CLI. It does not install software, alter Wave settings, start a model request, approve execution, or start the generated app. Arrange the created blocks using Wave's layout controls. Running the launcher again opens more blocks but does not create another factory session.

Before any project exists, the CLI and shell open in the factory directory. After buildout, rerun the launcher to open project-local blocks. Existing shells are never silently moved to another directory.

On a later sitting, add `--resume` to resume the named Copilot CLI conversation instead of starting another one. Close its previous CLI process first; the factory session and its history exist independently of that CLI process.

To inspect commands without opening Wave blocks:

```powershell
npm run wave -- --session <session-id> --print
```

Use `--url http://127.0.0.1:4311` for another local factory port. Only loopback HTTP URLs are accepted.

## Seven stages

| Stage | Human and agent interaction | Gate/output |
| --- | --- | --- |
| Consultation | Whiteboard, discuss and write with the interviewer outside the factory; supply the resulting design material as text. | Saved consultation notes. Image/file intake is not implemented in this surface. |
| Generation | Architecture agent uses the canonical wingman instructions and relevant supplied skill procedures to turn the design into a structured specification. | An unapproved, versioned draft with evidence, contracts, tasks, assumptions and questions. |
| Architecture review | Negotiate through feedback and regeneration; inspect the full contract and its blocking questions. | Explicit approval of the latest revision. This never grants host-execution consent. |
| Buildout | Authorize an objective, execution mode, repair limit, and time limit. Worker implements the approved contract. | Actual source, command results, independent reviews and source-history snapshots. |
| Workbench review | Inspect security, performance, correctness and maintainability reports against code. | Human-selected remediation in manual mode, or bounded remediation in YOLO mode. |
| Run & assess | Launch/stop the generated application's `npm start`, or use the real project shell. Exercise the app and record commands and observations. | Human assessment tied to a source revision, separate from engine completion. |
| Kaizen | Discuss evidence and root causes first. Only then explicitly request an improvement draft and choose whether to adopt it. | Project-specific lessons for spec negotiation or approved shared factory guidance; another cycle in the same project. |

Generation, discussion and improvement drafting use the Copilot SDK and consume account credits. The Wave terminal hosts the separate interactive Copilot CLI; Wave AI is not substituted for it.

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

## Copilot context bridge

The launcher saves a point-in-time context handoff under `.devr\session-context\<session-id>.txt`. Ask the interactive Copilot CLI to read that file, or copy context from the session panel. Refresh live context from the factory directory with:

```powershell
npm run wave -- --session <session-id> --context
```

This includes the latest spec, review findings, observations and recent discussion. It is a read-only bridge, **not automatic synchronization of Copilot conversation history or tool approvals**. Decisions affecting the durable session are made through the session panel/API. Launching adjacent panes alone does not share state.

## Persistence and trust

Sessions live under `.devr\sessions`, run evidence under `.devr\runs`, and approved shared guidance in `.devr\factory-guidance.json`. Generated projects remain under the configured factory output root. Closing a Wave block does not delete any of them.

The service remains loopback-only with the existing Host/Origin checks. **Neither Wave nor this workbench is a sandbox.** Explicitly authorized generated install/test/build/start scripts execute on the host. A reduced child environment and process-tree stop controls do not isolate host files or the network. Use a disposable environment for untrusted designs and generated code. Do not supply sensitive interview material without permission.

Wave documentation: [wsh overview](https://docs.waveterm.dev/wsh), [command reference](https://docs.waveterm.dev/wsh-reference).
