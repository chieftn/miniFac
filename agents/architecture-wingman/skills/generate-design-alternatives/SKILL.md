---
name: generate-design-alternatives
description: Generate a simple baseline and genuinely distinct design alternatives tied to confirmed architectural drivers.
---

# Generate design alternatives

**Inputs:** drivers, domain boundaries, scenarios, existing-system constraints.
**References:** `references\patterns\boundary-patterns.md`, `references\tactics\quality-tactics.md`.
**Output:** a small set of candidate designs with responsibilities, contracts, benefits, and liabilities.

## Procedure

1. Start with the simplest design that could satisfy the confirmed drivers.
2. Offer one or two materially different alternatives, not cosmetic technology substitutions.
3. Explain data ownership, request/event flow, consistency, and failure behavior for each.
4. Check each candidate against hard constraints before comparing elegance.
5. Describe implementation effort, operational burden, reversibility, and deferred needs.
6. State assumptions and eliminate candidates that violate confirmed constraints.

**Done when:** the user has credible choices and a baseline. Do not declare a winner before analyzing tradeoffs or obtaining the user's decision.
