# Boundary and interaction patterns

| Pattern | Useful when | Costs and questions |
| --- | --- | --- |
| Modular monolith | Boundaries are logical; one deployment is sufficient | Enforce ownership/contracts without unnecessary distribution |
| Synchronous request/response | The caller needs an immediate result | Bound timeouts; identify failure semantics and coupling |
| Asynchronous events | Temporal decoupling or fan-out is justified | Define delivery, duplicates, ordering, idempotency, and observability |
| Transactional aggregate | An invariant needs atomic state changes | Define ownership and transaction scope before distributing it |
| Outbox | A committed change and published event must not diverge | Adds delivery/reconciliation machinery; use only when needed |
| Anti-corruption boundary | External concepts should not leak into the domain | Translation and versioning add maintenance cost |
| Cache | Repeated reads justify bounded stale data | Define invalidation, freshness, size bounds, and failure behavior |

Choose patterns from drivers, not fashion. Identify what happens on timeout, retries, duplicate requests, and partial failure. Defer machinery that the confirmed scope does not require.
