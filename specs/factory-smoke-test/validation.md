# Quality and validation

## Testing
- Use actual HTTP assertions with deterministic expected status codes, headers, and parsed JSON bodies; no placeholder or always-passing test script.
- Tests must not depend on port 3000 being free, an already-running server, model access, or external services. Await cleanup of all listeners and child processes.

## Security
- Listen only on loopback; treat names as untrusted strings and serialize with JSON.stringify. Do not evaluate input, read user-selected files, spawn commands from input, or log request values.
- Do not parse request bodies or add credentials, npm lifecycle hooks, external integrations, or runtime dependencies. Preserve Node HTTP parser defaults rather than disabling its protections.

## Performance
- No latency or throughput target is claimed. Keep the service stateless and per-request work proportional to the bounded HTTP request input; do not retain request history or introduce background jobs.

## Operations and deployment
- Document npm install, npm test, npm run build, npm start, the default address http://127.0.0.1:3000, and a PowerShell PORT override.
- Document that this is a local smoke-test service and not a production deployment. Startup configuration and bind failures must be visible and nonzero.
