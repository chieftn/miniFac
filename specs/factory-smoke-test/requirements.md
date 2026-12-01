# Requirements

Exercise the factory import, implementation, automated checks, and review flow with a deliberately small, stateless HTTP service. The user selected a health check and greeting API; the detailed contracts below are proposed smoke-test defaults for approval.

## In scope
- A standalone Node.js/TypeScript JSON service with GET /health and GET /greet
- Greeting query validation, JSON error responses, focused HTTP tests, build and startup instructions

## Out of scope
- Browser UI, database, persistence, authentication, authorization, external APIs, deployment automation, and changes to the factory itself

## Constraints
- Use Node.js 22.12+ and TypeScript with npm.
- Use Node built-ins for HTTP and testing; no runtime dependencies.
- Provide real npm test, npm run build, and npm start scripts. Tests and build must run without a pre-existing server or network services.
- Implement only within the factory-assigned output project.

## R1: Expose a deterministic health endpoint.
Sources: D1

- GET /health returns HTTP 200 and JSON {"status":"ok"} with application/json content type.
- Repeated health requests do not create or mutate application state.

## R2: Return a greeting using an optional, validated name query parameter.
Sources: D1

- GET /greet returns HTTP 200 and JSON {"message":"Hello, world!"}.
- GET /greet?name=Ada returns HTTP 200 and JSON {"message":"Hello, Ada!"}.
- Decode query parameters using URLSearchParams, then trim the name. A single supplied name must contain 1 through 80 UTF-16 code units after trimming; 80 is accepted and 81 is rejected.
- An empty, whitespace-only, overlong, or repeated name parameter returns HTTP 400 and JSON {"error":"Invalid name"}.
- Unknown query parameters are ignored. Greeting text is serialized as JSON, never interpreted as HTML or code.

## R3: Keep routing failures predictable.
Sources: D1

- An unrecognized pathname returns HTTP 404 and JSON {"error":"Not found"}.
- A method other than GET on /health or /greet returns HTTP 405 with Allow: GET and JSON {"error":"Method not allowed"}; HEAD has no response body as required by HTTP.
- Route by pathname rather than raw URL, so query parameters do not change endpoint selection.
- All application responses use application/json; do not expose stack traces.

## R4: Produce a runnable project with meaningful automated checks.
Sources: D1

- npm test runs actual node:test HTTP assertions covering R1-R3 and exits nonzero on assertion failure.
- npm run build compiles TypeScript to dist; npm start runs the compiled server.
- Bind to 127.0.0.1. Use PORT when set to an integer from 1 through 65535; otherwise default to 3000 when unset. Invalid configuration exits nonzero with a clear diagnostic.
- README documents install, test, build, start, PORT configuration in PowerShell, and curl.exe examples for both endpoints and invalid input.
- Startup logs the listening address after successful bind. Listen errors exit nonzero with a diagnostic.
