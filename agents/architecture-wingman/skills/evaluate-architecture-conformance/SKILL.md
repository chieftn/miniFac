---
name: evaluate-architecture-conformance
description: Compare an explicitly selected implementation with approved architecture, contracts, and fitness functions, separating violations from unverifiable claims.
---

# Evaluate architecture conformance

**Inputs:** approved factory manifest/decisions, selected implementation, existing validation evidence.
**Reference:** `agents\architecture-wingman\references\quality-models\scenario-model.md`.
**Output:** conformance matrix with `satisfied`, `violated`, and `not-verifiable` findings.

## Procedure

1. Confirm which approved specification version and implementation are being compared.
2. Read relevant source/config/tests; do not rely on the implementation agent's summary.
3. Trace acceptance criteria, contracts, invariants, boundaries, and selected decisions to actual artifacts.
4. Cite concrete file/line or executed-check evidence. Distinguish a static observation from measured runtime behavior.
5. Mark missing evidence `not-verifiable`; a planned test is not a passed test.
6. Describe violations, consequence, and suggested remediation without changing code.
7. Report deliberate deviations for human decision. Do not retroactively alter the approved specs to make the code conform.

**Done when:** the user can distinguish conformity, evidenced deviation, and uncertainty. Do not launch the factory, run generated commands, or claim a security/performance guarantee.
