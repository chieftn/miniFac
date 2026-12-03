# Workflow and user elicitations

Start with the **lifecycle**, expand **Build/Align**, then use **Human-in-the-loop junctions** to see what you are asked at each point. The shared decision submachine explains the confirmation mechanics separately.

These are documentation views of the implemented workflow, not new persisted stages. Status signals are not forms. The graphical companion is read-only.

**E stands for elicitation:** a prompt asking you for information or a decision. **E01-E12** are this document's reference IDs for native Copilot CLI prompt families, not standard state-machine syntax or an execution sequence. Review combines the E01 stage choices and E11 specification approval in one form.

## 1. Lifecycle

Review and Build/Align are composite states. Their internal transitions do not imply moving to the next outer stage.

```mermaid
stateDiagram-v2
    direction TB
    [*] --> Frame
    Frame --> Specify: E01 request draft
    Specify --> Review: Publish unapproved draft

    state Review {
        direction LR
        [*] --> Draft
        state "Unapproved draft" as Draft
        state "Approved contract" as Approved
        Draft --> Approved: E01 + E11 in one Review form
    }

    Review --> Specify: Revise unapproved draft
    Review --> Delivery: [approved] E03 limits + E11 execution consent

    state "Build / Align" as Delivery {
        direction LR
        [*] --> Build
        Build --> Align: Implementation ready
        Align --> Build: Authorized repair
    }

    Delivery --> Evaluate: [verified no blockers] Automatic
    Delivery --> Evaluate: [attention or paused] E11 inspect
    Evaluate --> Delivery: Authorize eligible follow-up work
    Delivery --> Review: E06 + E11 reopen contract
    Evaluate --> Review: E06 + E11 reopen contract
    Evaluate --> Reflect: E07 + E11 record assessment
    Reflect --> Review: E10 + E11 next cycle
```

**Evaluate is human review of both the findings and the product**, including actual hands-on execution. Both **Accept result** and **Request changes** lead to Reflect, not an automatic rebuild.

Specification approval immediately opens Build settings, without another menu or asking the human to request the next step. The workflow enters Build only after separate execution confirmation. Dismissing setup keeps the contract approved and starts no build.

The **cycle objective** is established during Frame and made concrete through scope and acceptance criteria in Specify. Later cycles inherit their objective from Reflect; the next specification captures changes and preserves unchanged requirements. Review shows the objective with the contract. Build carries it forward automatically, asking only for mode and limits on the first attempt. Same-cycle retries may add an optional repair focus within the approved scope; they never replace the cycle objective.

Before recording an assessment, the human can authorize eligible repair/new work or reopen the contract. Those actions require a stopped application. After assessment, another cycle requires Reflect discussion and creates an unapproved revision in Review. Drafting or adopting an improvement is optional, not a prerequisite for that cycle.

## 2. Inside Build / Align

The outer state alternates between **automation working** and **waiting for a human decision**. The waiting substates distinguish a successful handoff from a pause or stop.

```mermaid
stateDiagram-v2
    direction TB
    [*] --> Working

    state "Automation working" as Working {
        direction LR
        [*] --> Implementing
        state "Build: implement or repair" as Implementing
        state "Align: checks and reviews" as Checking
        Implementing --> Checking: Changes ready
        Checking --> Implementing: Eligible bounded YOLO repair
    }

    Working --> Human: Automation completes, pauses or stops

    state "Waiting for human decision" as Human {
        [*] --> Result
        state Result <<choice>>
        state "Ready for your evaluation" as Ready
        state "Paused for repair consent" as RepairPaused
        state "Attention required" as Attention
        Result --> Ready: Complete successful current-source evidence
        Result --> RepairPaused: awaiting_remediation
        Result --> Attention: Blocked, failed, cancelled, interrupted or stale
        Ready --> Attention: Evidence becomes stale
    }

    Human --> Working: [remaining repair budget] E04 + E11 one pass
    Human --> Working: [eligible stopped run] E03 + E11 NEW attempt
    Ready --> Evaluate: Automatic - advisories remain visible
    Human --> Evaluate: [attention or paused] E11 inspect
```

| Waiting state | Signal and available work |
| --- | --- |
| Ready | All three command checks passed and all four specialist reviews are complete, nonblocking and bound to current source. Automatically enters Evaluate; advisory findings remain visible. This is **not human acceptance**. |
| Repair consent | Manual mode, or an already human-scoped repair pass, pauses if problems remain. E04 scopes **one pass within remaining limits**, followed by E11. |
| Attention | Inspect the actual stop reason and preserved evidence. An eligible completed/blocked/failed/cancelled/interrupted run can lead to E03 and E11 for a **new bounded run**, not a reset of the old one. Stale completed evidence never earns a ready signal. |

Automatic repair requires bounded YOLO authorization, remaining repair/time budget, and no human-scoped repair pass already in progress. Otherwise automation pauses or stops.

**On exhaustion, the callout is `AUTOMATED ATTEMPT STOPPED - HUMAN DECISION REQUIRED`**, with the actual reason, blocking findings, failed checks and repair usage. There is no automatic continuation. A repair-paused run cannot use a new attempt to evade its remaining-limit path.

The human can also discuss, inspect an attention/paused result in Evaluate, reopen the contract or Pause. After build/repair authorization, the CLI follows progress with bounded status waits and reports attempted passes, checks, outstanding blockers/advisories and the stop reason. A verified nonblocking result enters Evaluate automatically, without an entry form. This does not guarantee delivery into an idle or disconnected CLI.

## 3. Human-in-the-loop junctions

The state diagrams describe where the process is. This map describes **when it needs you, what it asks, and what your answer does**. Questions below are human-readable summaries of the implemented menus and forms, not verbatim prompt text.

**When do prompts appear?** Copilot opens the stage menu at startup or when you request the next step. After specification approval, Build settings open directly. After build/repair authorization, Copilot monitors the attempt and reports the handoff. Verified nonblocking alignment enters Evaluate automatically; it does not open or answer a human assessment form. Other junction menus open when you request the next step.

| When you reach... | What you are asked | What your answer does |
| --- | --- | --- |
| **Frame / Specify:** consultation is underway | Discuss "What should this cycle achieve?" and make scope and acceptance criteria concrete. Later cycles start from the objective agreed in Reflect. The menu offers discussion or drafting once consultation notes exist. | The cycle objective is saved from the actual discussion. Changing it invalidates an existing draft; requesting a draft produces an **unapproved** contract, not execution. |
| **Review:** an unapproved draft is available | One form shows the complete contract: "Discuss, revise, or approve this exact specification?" Approval is unavailable while the draft is stale or has blocking questions. | Selecting approval records it, then opens Build settings immediately. No extra checkbox, repeated specification approval or intervening menu. Revise returns to drafting. |
| **Review:** immediately after contract approval | Build setup displays the approved cycle objective and asks: "Manual or bounded YOLO? How many repairs and how much time?" No new objective is requested. | A separate confirmation authorizes that exact bounded attempt. Dismissal keeps the contract approved without starting execution. Manual mode pauses for repair consent; bounded YOLO may repair within the agreed limits. |
| **Build / Align:** authorized automation is active | **No further consent is requested for work already within scope.** You may ask for status or explicitly cancel. | Automation continues within its bounds. Asking a question or dismissing a form does not stop it. |
| **Align:** successful current-source evidence has no blockers | **Report:** attempted implementation/repair passes, complete review rounds, checks and remaining advisories. **No entry question:** moves directly into Evaluate. | Advisories remain visible; no blockers is not necessarily all issues resolved. Hands-on review and confirmed Accept/Request changes are still human decisions. No application is started. |
| **Align:** unresolved problems require a human-scoped repair | **Signal:** paused for remediation consent. At the next menu: "Scope one repair within the remaining limits, inspect in Evaluate, discuss, or pause?" Choosing repair asks for its exact scope. | Confirmed repair authorizes **one pass**, not unrestricted continuation. Inspecting instead enters Evaluate. |
| **Align:** the attempt is exhausted or otherwise stopped | **Signal:** the actual stop reason; exhaustion includes "HUMAN DECISION REQUIRED." At the next menu: "Review in Evaluate, discuss, or authorize a new bounded attempt?" A new attempt keeps the cycle objective, asks for fresh limits, and offers an optional narrower repair focus. | A confirmed new attempt creates a **new run** on the same approved contract. It does not reset or silently extend the previous run. |
| **Evaluate:** you have reviewed findings and exercised the product | "Accept result or Request changes?" Then: "Which commands did you actually execute, and what did you observe?" | Separate confirmation records your assessment and enters **Reflect for either outcome**. It does not run the commands or automatically rebuild. |
| **Reflect:** an assessment has been recorded | "Discuss the evidence, root causes and lessons?" | Discussion stays in chat. It is required before requesting an improvement draft or another cycle. |
| **Reflect:** that discussion has occurred | "Request an improvement draft, review a proposal for adoption, or set the objective for another cycle?" Adoption asks which proposal; a next cycle asks for its objective. | Drafting is not adoption. Adoption and another cycle have separate confirmations. A new cycle returns to Review with an unapproved revision; adoption is optional. |
| **Before assessment:** the approved requirements must change | "Why should the contract be reopened?" | Confirmation creates an unapproved revision in Review. Stop the application first; this is not permission to change requirements inside an existing build. |

In Review, specification approval is part of the stage form itself. Other saved actions still use a separate E11 confirmation: **"Do you approve this exact action and its displayed bounds?"** Selecting Approve is the consent, with no extra checkbox. Ask, Pause and Reject are alternatives, not consent.

Optional application startup, readiness checks, shutdown and documentation corrections are listed under **Optional controls** below. Factory-managed startup is not required for human evaluation; hands-on execution in your own project shell counts.

## 4. Inside a human decision

The same confirmation submachine is reused across stages. Review combines its stage choices with explicit specification approval; other menu choices remain selection only. **Specification approval never authorizes build execution.**

```mermaid
stateDiagram-v2
    direction TB
    [*] --> Menu
    state "E01: stage choices / Review approval" as Menu
    state "E03-E10: action details" as Details
    state "E02: saved-request picker" as Picker

    Menu --> Details: Action needs details
    Menu --> Confirmation: No details needed - save proposal
    Details --> Confirmation: Save exact proposal
    Menu --> Picker: Review pending requests
    Picker --> Confirmation: Select exact request

    state "E11: exact-action confirmation" as Confirmation {
        [*] --> Pending
        state "Pending request" as Pending
        state "Expired request" as Expired
        Pending --> Expired: Binding is stale
    }

    state "Apply authorized action" as Apply
    state "Request rejected" as Rejected
    state "Return to conversation" as Chat
    state "Stop prompting" as Paused

    Menu --> Apply: [Review, fresh binding] Approve specification
    Apply --> Details: [specification approved] Open Build setup directly
    Confirmation --> Apply: [fresh binding] Approve
    Confirmation --> Rejected: Reject
    Confirmation --> Chat: Ask
    Confirmation --> Paused: Pause or dismiss
    Menu --> Chat: Ask or Discuss
    Menu --> Paused: Pause or dismiss
    Details --> Paused: Dismiss
    Picker --> Paused: Dismiss
```

The default is **Pause**. Selecting Approve is the single consent action; no additional checkbox is shown. E11 shows the exact action, bounds, warnings and state/source binding; specification and improvement approvals include the full artifact. The server rechecks the binding when applying a decision. An expired request remains rejectable, never approvable or silently rebound.

Ask returns to conversation without immediately reopening a form. Pause/dismiss does not cancel existing work; a saved undecided request stays pending. Status requests do not open forms. Missing native elicitation support fails closed.

**Cancellation exception:** E12 directly confirms cancellation of an active factory operation, with Approve or Pause. Build/review-run cancellation and application stopping instead use E11. Cancellation requests an abort; only observed worker termination establishes that work stopped. None deletes history.

## 5. Form reference

E01 is the entry menu throughout the workflow and incorporates E11 specification approval in Review. E03-E10 collect information, then E11 separately confirms those actions. Chat-based clarification is not a fixed sequence of forms.

| Form | Human input |
| --- | --- |
| E01 - Stage menu | Choose an eligible action, Ask, Discuss or Pause. Current state and suggested next step are shown separately. In Review, the same form also collects explicit specification approval. |
| E02 - Pending request | Select the saved request to inspect. Expired requests remain rejectable, never approvable. |
| E03 - Build / new attempt | Displays the inherited cycle objective; collects manual or bounded-YOLO mode, repair limit (0-3) and time budget (1-60 minutes). Same-cycle retries additionally offer an optional repair focus within approved scope. |
| E04 - One repair pass | Exact repair scope within the current run's remaining limits. |
| E05 - Documentation correction | Objective and up to ten exact existing README/docs files. |
| E06 - Reopen contract | Reason to create a new unapproved revision before assessment. |
| E07 - Human assessment | Commands actually executed and observations of findings/product behavior. Accept or Request changes was selected in E01. |
| E08 - Readiness check | Agreed loopback HTTP(S) URL, expected status and optional expected response text. |
| E09 - Improvement adoption | Select a current-cycle proposal after assessment and Reflect discussion. Drafting is not adoption. |
| E10 - Next cycle | Next-cycle objective after assessment and Reflect discussion. |
| E11 - Action confirmation | Select Approve. Combined with Review's stage choices for specification approval; otherwise a separate saved-action form offering Reject, Ask or Pause. No additional authorization checkbox. |
| E12 - Operation cancellation | Select Approve to request abort of the active factory operation, or Pause. No additional authorization checkbox. |

## 6. Optional controls, not additional workflow stages

These operate alongside the lifecycle rather than extending it into more stages.

| Control | Gate and effect |
| --- | --- |
| Managed application startup | E01 + E11 in Evaluate authorizes `npm start`. Optional: hands-on exercise in the project's own shell also counts. A running process is not proof of readiness. |
| Readiness check | E08 + E11 authorizes one bounded check of the agreed endpoint. The actual result is point-in-time evidence, not acceptance. |
| Application stop | E01 + E11. Factory shutdown evidence requires process exit and, if an endpoint was agreed, observed endpoint shutdown. Otherwise shutdown remains unconfirmed. |
| External-stop attestation | For interrupted/unconfirmed applications: inspect and stop externally, then E01 + E11 records a human attestation, not factory verification. |
| Documentation correction | After a completed run, with application stopped: E05 + E11 authorizes a documentation-only worker for at most two minutes. It stays in the same workflow stage and does not run commands, rebuild or refresh reviews. |

Hands-on observations feed E07 regardless of startup route. Source changes, including documentation corrections, do not refresh historical checks, reviews or human acceptance.

## Implementation references

- [Workflow choices and derived signals](../src/shared/workflow.ts)
- [Native menus, detail forms and confirmations](../scripts/factory-workflow.ts)
- [State validation and application of confirmed actions](../src/server/sessions.ts)
- [Bounded Build/Align loop](../src/server/orchestrator.ts)
- [Copilot's conversational responsibilities](../agents/factory-companion/AGENT.md)
