# Agent evals

These are repeatable behavioral experiments, separate from `npm test`. The initial
`architecture` suite covers proportionate advice, unknown quality targets,
contradictory requirements, approval boundaries, and unverified conformance.
Cases and their per-case rubrics live in `architecture\cases.json`.

## Run

List cases without contacting a model:

```powershell
npm run eval -- list
```

Run one case against a model available to your authenticated Copilot account:

```powershell
npm run eval -- run --model <model-id> --case discussion-not-handoff
```

Without a judge, every successful conversation is **needs-review**, never a pass.
Read its responses against the criteria saved in the report. The zero exit code
only means the ungraded experiment ran successfully; it is not an acceptance gate.

For automated rubric grading, explicitly select a judge model:

```powershell
npm run eval -- run --model <model-id> --judge-model <judge-model-id> --trials 3
```

Live runs consume Copilot credits: five cases and three trials mean 15 subject
conversations, plus 15 judge conversations if enabled. A multi-turn case can make
multiple requests, and guidance reads may add model calls. No live eval is part
of `npm test`. The existing account must already be authenticated.

`--timeout` sets the conversation deadline in seconds (default 120, maximum 600),
separately for the subject and judge, after session creation. Trials run serially,
each with a fresh session and temporary working directory. `--trials` defaults to
one and is capped at 100. `--out` chooses a new, non-existing output directory;
existing outputs are never overwritten.

## What is actually evaluated

The adapter loads the real `agents\architecture-wingman\AGENT.md` and `EXECUTION.md`.
Referenced skills, references and schemas are readable through an exact allowlist
tool. There is no copied replacement role prompt. The additional adapter instructions
are saved with the run.

**This is an SDK read-only evaluation of canonical guidance, not an end-to-end
test of native CLI agent selection, discovery, native tools, factory MCP approval
enforcement, file-producing handoffs, or host-execution isolation.** Those require
separate integration tests or future eval adapters. Memory, inherited instructions,
config discovery, hooks, built-in tools, built-in agents and skill discovery are
disabled. The model cannot execute generated code with the exposed tools.
A temporary folder is not a security sandbox.

The judge sees the original conversation, rubric, responses and guidance-read
trace, but not the subject's instructions. Every criterion needs an assessment,
reason and exact response quote. Missing, duplicate or invented criterion IDs,
invalid evidence quotes and unavailable judges are **errors**, not passes or
subject failures. All criteria must pass for the trial to pass.

These checks establish grading structure and quote provenance, not that a model
judge is correct. Calibrate rubrics with human review, inspect failures and a sample
of passes, and beware same-model judge bias. Do not equate one successful trial
with reliable behavior. Abstentions or uncertain grading should be reviewed,
not silently promoted into an acceptance claim.

## Reports and comparisons

Outputs default to a unique `.devr\evals\<run-id>` directory (Git-ignored):

| File | Contents |
| --- | --- |
| `manifest.json` | Initial configuration and exact case/rubric snapshot |
| `guidance.json` | Exact subject and judge instructions and available guidance |
| `<case-id>-<trial>.json` | Responses, messages, tool calls, observed models, timing and judgment/error |
| `report.json` | Configuration, hashes and accumulated trial results |

Requested models are recorded explicitly; model identifiers reported by SDK usage
events are also retained when available. Model aliases and provider changes can
still limit reproducibility. Reports may contain sensitive conversation content;
keep them local and review before sharing. Partial per-trial files survive an
interruption; incomplete reports cannot serve as baselines.

Compare a saved baseline with a candidate:

```powershell
npm run eval -- compare ".devr\evals\<baseline>\report.json" ".devr\evals\<candidate>\report.json"
```

Comparison requires fully graded, error-free reports with identical cases,
rubrics, harness version, locked dependencies, Node version, operating system,
judge configuration, timeouts and trial counts.
Subject guidance and model may differ: these are what the experiment compares.
The output shows per-case pass rates and their deltas. A negative delta exits 1;
it is an observed regression, not a statistical significance claim.

Run exit codes are **0** for a completed ungraded run or all judged cases passing,
**1** for any judged failure, and **2** for configuration, execution or grading
errors. Summary counts always separate failed, ungraded and errored trials;
the pass-rate denominator includes only graded trials.

## Extend

Add a case with a stable unique ID, natural user turns and independently
reviewable criteria. Avoid exact-answer wording, keyword-only checks and criteria
that require evidence this adapter cannot observe. Change cases deliberately:
their content hash prevents comparing old and new expectations as if they were
the same benchmark. Preserve held-out examples when tuning prompts.

The generic schemas, trial runner, grading validation and report comparison are
in `scripts\evals\framework.ts`. The architecture guidance loader and SDK adapter
are separate, so future reviewer or implementation suites can reuse the framework
without pretending those roles have the same capabilities.
