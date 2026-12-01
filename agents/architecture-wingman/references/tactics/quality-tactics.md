# Quality tactics

| Quality | Candidate tactics | Tradeoffs to expose |
| --- | --- | --- |
| Performance | Bound work/payloads, paginate, index, batch, cache | Freshness, memory, complexity, and actual workload assumptions |
| Availability | Timeouts, isolation, redundancy, graceful degradation | Cost, failover semantics, complexity, consistency |
| Security | Validate input, least privilege, authorization boundaries, secret isolation | Usability, deployment friction, scope assumptions |
| Consistency | Transactions, optimistic concurrency, idempotency, explicit ordering | Latency, contention, availability, ownership |
| Maintainability | Clear contracts, small modules, dependency direction, focused tests | Initial effort and abstraction cost |
| Operability | Structured logs, health signals, metrics, bounded retries | Cardinality, data exposure, noise, and ownership |

State the mechanism and expected observable effect. A named tactic does not prove a quality attribute. Define a fitness check and identify missing measurements.
