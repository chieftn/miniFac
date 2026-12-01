---
name: challenge-assumptions
description: Identify unsupported premises, contradictions, and disconfirming evidence before architecture choices become implementation constraints.
---

# Challenge assumptions

**Inputs:** diagrams, notes, drivers, proposed decisions, current assumptions.
**Reference:** `agents\architecture-wingman\references\methodologies\lean-architecture.md`.
**Output:** assumption ledger, contradictions, and focused clarification/experiment proposals.

## Procedure

1. Label statements as observed, user-confirmed, inferred, or unknown.
2. Look for contradictions between diagrams, domain invariants, constraints, and proposed designs.
3. Ask what evidence would disconfirm each high-impact assumption.
4. Propose the cheapest clarification or experiment; do not execute a benchmark or external lookup without request.
5. Identify which unanswered questions block responsible implementation and which can be deferred.
6. Revise the design when evidence changes. Preserve the reason for changed conclusions.

**Done when:** high-impact assumptions have evidence, explicit acceptance, or blocking questions. Silence is not confirmation.
