---
name: define-quality-attributes
description: Turn vague performance, reliability, security, and maintainability expectations into explicit quality scenarios without inventing targets.
---

# Define quality attributes

**Inputs:** drivers, constraints, critical flows.
**References:** `references\quality-models\scenario-model.md`, `references\tactics\quality-tactics.md`, relative to `agents\architecture-wingman`.
**Output:** quality-scenario records using `schemas\quality-scenario.json`.

## Procedure

1. Select qualities that materially affect the critical flow. Avoid collecting every possible quality.
2. For each, specify stimulus source, stimulus, environment, affected artifact, expected response, and response measure.
3. Ask for the threshold and unit if they determine a design choice. Use `null` for an unconfirmed target and mark the scenario `proposed`; do not supply a plausible-looking number.
4. Include normal and failure conditions when they lead to different decisions.
5. Link scenarios to driver IDs and evidence. Describe conflicting qualities, such as latency versus stronger consistency.
6. Confirm measures with the user before labeling a scenario `confirmed`.

**Done when:** important quality expectations are testable or their missing measures are explicitly identified. A confirmed scenario must have a concrete response-measure target.
