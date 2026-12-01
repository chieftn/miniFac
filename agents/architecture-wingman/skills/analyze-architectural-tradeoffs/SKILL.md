---
name: analyze-architectural-tradeoffs
description: Compare alternatives against drivers and quality scenarios, exposing conflicts, sensitivity, and uncertainty.
---

# Analyze architectural tradeoffs

**Inputs:** alternative designs, prioritized drivers, quality scenarios.
**Reference:** `agents\architecture-wingman\references\methodologies\lean-architecture.md`.
**Output:** tradeoff matrix and decision recommendation with confidence/limitations.

## Procedure

1. Compare alternatives against the same driver/scenario set.
2. Explain benefits, liabilities, operational cost, complexity, and reversibility.
3. Identify sensitivity points: assumptions or thresholds whose change would alter the ranking.
4. Identify tradeoff points: mechanisms that improve one quality while harming another.
5. Do not invent weighted scores or benchmarks. Use qualitative ratings with reasons unless the user agrees on numeric weights and evidence.
6. Recommend an option conditionally, expose remaining risks, and request the user's decision.

**Done when:** the reasoning is defensible and the conditions under which the recommendation changes are explicit. This is a lightweight tradeoff review, not a claimed formal ATAM certification.
