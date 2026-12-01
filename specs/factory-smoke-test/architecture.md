# Architecture

## C4 context
A local tester or automated test client sends HTTP requests across the untrusted-input boundary to one loopback-only service. The service returns JSON; it calls no external systems and retains no request data.

## Containers and responsibilities
One Node.js process is the only deployment unit. src/app.ts owns a testable HTTP server factory, routing, query validation, and response serialization. src/server.ts owns environment validation, listen lifecycle, and startup diagnostics. Tests create servers on ephemeral loopback ports and close them. No database or separate service is implemented or deferred into hidden tasks.

## Decisions
### Proposed: use node:http, URLSearchParams, and node:test in one stateless service.
The smallest baseline exercises the factory without framework setup or runtime dependencies. Manual routing is acceptable for two endpoints; reconsider a framework if routing or middleware needs grow.

Alternatives:
- Express adds familiar routing and middleware but is unnecessary for this two-route smoke test.

### Proposed: compile production code with tsc and use tsx as a development-only test runner.
Separate real test and build scripts match the factory validation commands while npm start runs plain compiled JavaScript. Avoid npm lifecycle hooks.

Alternatives:
- Compile tests before node --test; this needs extra test-output configuration without improving this smoke test.

## Assumptions
- Proposed default: this is a local, non-sensitive demonstration rather than a production service. Consequence: Loopback binding and no authentication, TLS termination, persistence, or production deployment work.
- Proposed default: /health, /greet, the response shapes, the 80-code-unit validation bound, and port 3000 are smoke-test conventions, not previously supplied business requirements. Consequence: Approval adopts these defaults solely to make the factory test small and unambiguous.

## Open questions
- None.
