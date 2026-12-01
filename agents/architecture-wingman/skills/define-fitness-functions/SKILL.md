---
name: define-fitness-functions
description: Define measurable architectural acceptance checks linked to quality scenarios, drivers, and decisions without claiming unexecuted results.
---

# Define fitness functions

**Inputs:** confirmed scenarios, architectural decisions, constraints, existing test/build conventions.
**References:** `references\quality-models\scenario-model.md`, `references\tactics\quality-tactics.md`.
**Output:** records using `schemas\fitness-function.json`; factory task verification and quality requirements.

## Procedure

1. Select important architectural expectations that can be checked.
2. Define the metric/predicate, comparison, target, and unit. Missing targets remain `null` and the function is `deferred`.
3. Describe the measurement method, environment, fixture/load, and pass/fail criterion.
4. Prefer existing tests/static checks; use benchmarks only where measurement is necessary.
5. Record a command only if it is concrete and appropriate to the target project. Documenting a command does not authorize running it.
6. Link driver/scenario IDs, cadence, and responsible owner.
7. Distinguish `planned`, `implemented`, and `deferred`. Only actual evidence can support a pass claim.

**Done when:** the factory has unambiguous checks and explicit gaps, rather than generic aspirations such as "fast" or "scalable."
