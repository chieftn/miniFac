# Domain model



## Relationships
- No persistent entities or identifiers exist. A greeting is a request-local value derived from an optional name.

## Workflows
### Read health or greeting
1. Receive a request and parse its pathname and query against a fixed loopback base URL, not an untrusted Host header.
2. Reject unknown pathnames with 404, then unsupported methods on known paths with 405.
3. For /health, serialize the fixed health response. For /greet, distinguish absent name from a supplied name and reject repeated name parameters.
4. For a supplied name, trim and validate its length; serialize the greeting or the specified 400 error.
5. End the response without storing request data. GET requests are read-only and safe to repeat; no retries, events, or consistency machinery is needed.

Failure cases:
- Invalid names return 400, unknown routes return 404, and unsupported methods return 405 without terminating the server.
- Invalid PORT or an unavailable listening port prevents startup and produces a nonzero exit and a clear diagnostic.
