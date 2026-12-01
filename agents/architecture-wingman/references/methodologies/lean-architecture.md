# Lean architecture methods

These are original working summaries, not copied framework texts or claims of formal certification.

- **Driver-first design:** establish customer outcomes, critical use cases, quality needs, and hard constraints before selecting components. Refine only enough to make the next consequential decision.
- **Attribute-driven reasoning:** translate significant quality needs into scenarios; choose tactics and responsibilities that address them; check the result against constraints.
- **ATAM-inspired tradeoff review:** compare alternatives against scenarios, identify sensitivities and conflicting qualities, and record risks. A short interview discussion is not a formal ATAM evaluation.
- **Domain-driven analysis:** use shared business language, invariants, ownership, and context relationships to find boundaries. Logical boundaries need not become separate deployments.
- **C4 views:** context explains the system and its users/dependencies; containers explain major runtime responsibilities; components explain selected internals when useful. Include dynamic flows to explain interactions.
- **ADRs:** preserve the context, options, choice, rationale, consequences, status, and reconsideration trigger. Human acceptance is explicit.
- **Strategic assessment:** ask where the capability creates customer value, what can be reused or deferred, and how reversible the choice is. Avoid unsupported ROI or market-evolution claims.

Use the smallest method that resolves the uncertainty. The assessment values articulated reasoning and defensible tradeoffs, not the number of diagrams produced.
