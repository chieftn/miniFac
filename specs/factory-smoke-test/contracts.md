# Contracts

## Health
**HTTP:** GET /health

### Input
No body or required query parameters. Ignore query parameters.

### Output
HTTP 200; Content-Type: application/json; body {"status":"ok"}.

### Errors
- Known-path method handling follows the routing contract.

## Greeting
**HTTP:** GET /greet

### Input
Optional query name, exactly once if supplied. Decode with URLSearchParams and trim; length 1-80 UTF-16 code units. Missing name defaults to world; supplied empty name is invalid. Example: /greet?name=%20Ada%20. Ignore other parameters. No request body is required or parsed.

### Output
HTTP 200; Content-Type: application/json; body {"message":"Hello, Ada!"} for the example, or {"message":"Hello, world!"} when name is absent.

### Errors
- HTTP 400; JSON {"error":"Invalid name"} for empty, whitespace-only, overlong, or repeated name parameters.
- Known-path method handling follows the routing contract.

## Routing fallback
**HTTP:** Any unmatched pathname or unsupported method

### Input
Any pathname and method. Check pathname existence before method support.

### Output
Content-Type: application/json. Unknown path: 404 {"error":"Not found"}. Known path with method other than GET: 405, Allow: GET, {"error":"Method not allowed"}. Suppress the response body for HEAD.

### Errors
- Do not return framework HTML error pages or stack traces.
