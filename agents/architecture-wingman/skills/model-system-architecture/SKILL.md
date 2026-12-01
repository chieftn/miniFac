---
name: model-system-architecture
description: Translate domain and process sketches into C4 context, component responsibilities, concrete contracts, and runtime/failure flows.
---

# Model system architecture

**Inputs:** supplied context/process pictures, domain model, drivers, accepted/proposed decisions.
**Reference:** `agents\architecture-wingman\references\patterns\boundary-patterns.md`.
**Output:** context/container views, a critical-flow view, and factory architecture/domain/contracts.

## Procedure

1. Describe actors, the system boundary, external systems, and interactions from the supplied context diagram.
2. Mark unreadable or inferred details; do not invent diagram labels.
3. Add a container/component view only where needed to explain responsibilities and interfaces.
4. Trace the critical runtime flow, including failure responses and data ownership.
5. Keep logical boundaries distinct from deployment units.
6. Use Markdown, Mermaid, or textual views. Do not generate rendered images unless requested.
7. Translate interfaces into operation/payload/validation/response/error contracts and map the model to implementation tasks.

**Done when:** the views agree, each component has a responsibility, and a factory agent can implement the contracts without guessing.
