---
name: analyze-domain-boundaries
description: Derive entities, invariants, bounded contexts, ownership, and consistency boundaries from a nominal domain model and workflows.
---

# Analyze domain boundaries

**Inputs:** domain sketch, business vocabulary, process-flow pictures, constraints.
**Reference:** `agents\architecture-wingman\references\patterns\boundary-patterns.md`.
**Output:** domain model and ownership/consistency notes; factory `domain` and contracts.

## Procedure

1. Preserve the user's entity names and meanings. Ask about overloaded terms rather than renaming them silently.
2. Trace one critical workflow and identify entities, commands, events, and invariants.
3. Identify which invariants require atomic changes and which interactions tolerate delay or retries.
4. Propose ownership and context boundaries based on different language, responsibilities, or consistency needs.
5. Distinguish logical boundaries from deployments. A bounded context does not automatically require a microservice.
6. Identify upstream/downstream contracts, failure handling, duplicate messages, and idempotency only where relevant.
7. Feed concrete attributes, relationships, invariants, and error flows into the factory specification.

**Done when:** each invariant has an owner and the critical flow has an explicit consistency boundary. Missing domain semantics remain questions.
