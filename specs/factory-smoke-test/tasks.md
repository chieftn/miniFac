# Agent implementation tasks

Execute dependencies before dependents. No additional features are authorized.

## T1: Implement the standalone service
Create a strict TypeScript ESM project, testable HTTP server factory, and startup entry point. Implement the exact health, greeting, routing, configuration, and error contracts with no runtime dependencies. Use typescript, @types/node, and tsx only as development dependencies.

Dependencies: None
Requirements: R1, R2, R3, R4

### Owned files
- package.json
- package-lock.json
- tsconfig.json
- src/app.ts
- src/server.ts
- .gitignore

### Verification
- npm run build emits runnable production JavaScript under dist.
- npm start after build binds only to 127.0.0.1 and logs its address; invalid PORT or a listen failure exits nonzero.

## T2: Verify contracts and document startup
Add real HTTP tests using node:test and isolated ephemeral loopback listeners with reliable cleanup. Use child-process checks for startup configuration failures and clean up spawned processes. Document reproducible local usage without adding features.

Dependencies: T1
Requirements: R1, R2, R3, R4

### Owned files
- tests/app.test.ts
- tests/server.test.ts
- README.md

### Verification
- npm test covers health, default greeting, named greeting, URL decoding, trimming, lengths 80 and 81, empty and whitespace-only names, repeated name, ignored extra parameters, unknown route, unsupported method with Allow header, HEAD body suppression, and JSON content types.
- Include a quote-containing name to verify JSON round-tripping, plus valid health after rejected input to show the server remains usable.
- Check startup with an invalid PORT and with an occupied loopback port exits nonzero; exercise valid startup on a free port and close all listeners and children.
- npm test and npm run build pass independently; README startup instructions agree with the scripts and contracts.
