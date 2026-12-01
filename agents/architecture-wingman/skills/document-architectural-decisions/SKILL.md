---
name: document-architectural-decisions
description: Record architectural choices, alternatives, rationale, consequences, and review triggers while preserving explicit human acceptance.
---

# Document architectural decisions

**Inputs:** drivers, alternatives, tradeoff analysis, explicit user decisions.
**Reference:** `agents\architecture-wingman\references\methodologies\lean-architecture.md`.
**Output:** decision records using `schemas\decision.json`; optional readable ADR view.

## Procedure

1. State the decision in the user's problem context.
2. Link affected driver IDs and evidence.
3. Record credible alternatives and their benefits/liabilities.
4. Name the selected option, explain why, and record positive and negative consequences.
5. Mark the record `proposed` until the user explicitly accepts the choice.
6. Record fitness-function links and the event/assumption change that should trigger reconsideration.
7. Supersede rather than silently rewrite accepted decision history.

**Done when:** a reader can reconstruct why the choice was made and when to revisit it. Accepted decisions must cite the user's explicit decision in the evidence inventory.
