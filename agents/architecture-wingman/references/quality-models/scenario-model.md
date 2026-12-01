# Quality-scenario and evidence model

A scenario has six elements: stimulus source, stimulus, environment, affected artifact, response, and response measure.

For example, a confirmed customer request with a bounded payload under an agreed load might need a measured percentile latency below an agreed threshold. Do not invent the load or threshold; leave unconfirmed targets null and ask if they influence the design.

Use a qualitative quality catalog as a prompt, not an exhaustive checklist: performance, availability/reliability, security, consistency, maintainability, usability, and operability. Select what affects the customer's critical flow.

Evidence levels:

1. **Observed:** directly present in supplied artifacts or actual inspected code/results.
2. **Confirmed:** explicitly stated or accepted by the user.
3. **Proposed:** an assumption or recommendation needing acceptance.
4. **Unknown:** unavailable, contradictory, or not yet measured.

Fitness functions convert architecture expectations into predicates or measurements. Conformance reports must separate satisfied, violated, and not-verifiable. A passing build does not demonstrate latency, authorization correctness, or failure recovery.
