---
name: elicit-architectural-drivers
description: Elicit customer outcomes, functional demands, quality needs, hard constraints, and architectural priorities from sparse interview evidence.
---

# Elicit architectural drivers

**Inputs:** problem statement, stakeholders, notes/diagrams, known constraints.
**References:** `agents\architecture-wingman\references\methodologies\lean-architecture.md`.
**Output:** prioritized drivers; if artifacts were requested, `drivers.json` using `schemas\architectural-driver.json`.

## Procedure

1. Identify the customer, intended outcome, critical workflow, and what failure means.
2. Inventory source IDs; separate explicit requirements from inferred needs.
3. Classify each driver as business, functional, quality, or constraint. Record rationale and stakeholder.
4. Ask at most three questions about uncertainties that would change the design. Clarify deadlines, integration boundaries, and nonnegotiable constraints before components.
5. Propose `must`/`should`/`could` priorities for confirmation. Mark only user-confirmed statements `confirmed`.
6. Surface conflicts and capture observable acceptance criteria. Do not invent throughput, availability, budgets, or users.

**Done when:** the user can explain what drives the architecture, priorities are explicit, and unknowns are visible. Driver IDs remain stable across refinement.
