import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { createServer } from "node:http";
import { probeHttp } from "../../src/server/runtime-evidence.js";

async function fixture(t: TestContext) {
  let redirected = 0;
  const server = createServer((request, response) => {
    if (request.url === "/redirect") { response.writeHead(302, { Location: "/target" }).end(); return; }
    if (request.url === "/target") redirected++;
    if (request.url === "/large") { response.end("x".repeat(65537)); return; }
    if (request.url === "/hang") return;
    response.end("observed-response");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()); }));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return { server, url: `http://127.0.0.1:${address.port}`, redirected: () => redirected };
}
test("runtime evidence rejects external/credential URLs and never follows redirects", async (t) => {
  const f = await fixture(t);
  for (const url of ["https://example.com", "http://127.0.0.1.example.com", "http://name:password@127.0.0.1", "file:///local", `${f.url}/?token=secret`]) {
    await assert.rejects(probeHttp({ url, expectedStatus: 200 }), /loopback/);
  }
  const result = await probeHttp({ url: `${f.url}/redirect`, expectedStatus: 200 });
  assert.equal(result.outcome, "failed");
  assert.equal(result.endpointUnavailable, false, "an HTTP error/redirect must not imply a stopped endpoint");
  assert.equal(f.redirected(), 0);
});
test("runtime evidence bounds response size and time and distinguishes refusal from timeout", async (t) => {
  const f = await fixture(t);
  const large = await probeHttp({ url: `${f.url}/large`, expectedStatus: 200 });
  assert.equal(large.outcome, "failed");
  assert.match(large.details, /64 KB/);
  const slow = await probeHttp({ url: `${f.url}/hang`, expectedStatus: 200 }, 50);
  assert.equal(slow.outcome, "failed");
  assert.equal(slow.endpointUnavailable, false);
  f.server.closeAllConnections();
  await new Promise<void>((resolve) => f.server.close(() => resolve()));
  const refused = await probeHttp({ url: f.url, expectedStatus: 200 });
  assert.equal(refused.outcome, "failed");
  assert.equal(refused.endpointUnavailable, true);
});
