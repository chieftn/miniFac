---
name: identify-architectural-risks
description: Identify evidenced technical, delivery, security, operational, and business risks with triggers, owners, and proportionate mitigations.
---

# Identify architectural risks

**Inputs:** scenarios, alternatives, assumptions, dependencies, delivery constraints.
**References:** `references\tactics\quality-tactics.md`, `references\quality-models\scenario-model.md`.
**Output:** risk records using `schemas\risk.json`.

## Procedure

1. Trace the critical flow under relevant failure conditions.
2. Describe each risk as a concrete condition and consequence, not a generic possibility.
3. Link to evidence and affected drivers. Distinguish observed risk from an untested hypothesis.
4. Record qualitative likelihood and impact with a rationale; use `unknown` when evidence is insufficient.
5. Propose prevention, detection, response, and residual risk proportional to scope.
6. Name the owner or explicitly record `unassigned`; identify a review trigger.
7. Ask for acceptance of material residual risks. Do not silently mark them accepted.

**Done when:** significant risks have an actionable disposition and uncertainty is visible. An empty risk list is not a security guarantee.
