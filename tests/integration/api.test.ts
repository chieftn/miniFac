import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { get } from "node:http";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import { Store } from "../../src/server/store.js";
import { Orchestrator } from "../../src/server/orchestrator.js";
import { createApp, errorHandler } from "../../src/server/app.js";
import type { AgentDriver } from "../../src/server/agents.js";
import { Sessions } from "../../src/server/sessions.js";
import { SessionStore } from "../../src/server/session-store.js";
import { FactoryGuidance } from "../../src/server/factory-guidance.js";
import { samplePackage } from "../fixtures/spec-fixture.js";

test("local API exposes the CLI bridge and read-only evidence, rejects legacy mutations, and guards origin and project paths", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "devr-api-"));
  const driver: AgentDriver = {
    async execute() { throw new Error("An API inspection must not invoke an SDK worker"); },
    async close() {},
  };
  const manager = new Orchestrator(new Store(path.join(root, "runs")), driver, path.join(root, "projects"));
  const store = new SessionStore(path.join(root, "sessions"));
  const sessions = new Sessions(store, manager, driver, new FactoryGuidance(path.join(root, "guidance.json")));
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const binding = probe.address();
  assert.ok(binding && typeof binding !== "string");
  const port = binding.port;
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  const app = createApp(manager, port, sessions);
  app.use(errorHandler);
  const server = app.listen(port, "127.0.0.1");
  await new Promise<void>((resolve) => server.on("listening", resolve));
  t.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await sessions.close(); await manager.close();
    await rm(root, { recursive: true, force: true });
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  const post = (url: string, body: unknown, extra: Record<string, string> = {}) => fetch(`${base}${url}`, {
    method: "POST", headers: { "Content-Type": "application/json", ...extra }, body: JSON.stringify(body),
  });
  const read = (url: string) => fetch(`${base}${url}`);
  assert.equal((await post("/api/sessions", { title: "" })).status, 400);
  assert.equal((await post("/api/sessions", { title: "Blocked origin" }, { Origin: "https://untrusted.example" })).status, 403);
  const badHostStatus = await new Promise<number>((resolve, reject) => {
    get(`${base}/api/health`, { headers: { Host: "untrusted.example" } }, (response) => {
      response.resume(); resolve(response.statusCode!);
    }).on("error", reject);
  });
  assert.equal(badHostStatus, 403);
  assert.equal((await fetch(`${base}/api/sessions`, { method: "POST", body: "title=untrusted" })).status, 415);
  const response = await post("/api/sessions", { title: "Native CLI session" });
  assert.equal(response.status, 201);
  const view = await response.json();
  assert.equal((await read(`/api/sessions/${view.id}/bridge`)).status, 200);
  for (const [url, body] of [
    ["/api/runs", { brief: "Obsolete standalone build" }],
    ["/api/specifications/import", { package: samplePackage() }],
    ["/api/runs/historical/approve", { executionConsent: true }],
    ["/api/runs/historical/cancel", {}],
    [`/api/sessions/${view.id}/actions`, { type: "generate" }],
  ] as const) {
    assert.equal((await post(url, body)).status, 404, url);
  }
  assert.equal((await read(`/api/sessions/${view.id}/context`)).status, 404);
  const projectPath = path.join(root, "project");
  await mkdir(projectPath);
  await writeFile(path.join(projectPath, "README.md"), "Preserved historical project");
  store.get(view.id).projectPath = projectPath;
  assert.equal((await read(`/api/sessions/${view.id}/files?path=..%5Cpackage.json`)).status, 400);
  assert.equal((await read(`/api/sessions/${view.id}/files?path=README.md`)).status, 200);
  assert.equal((await read("/api/runs/missing")).status, 404);
  assert.deepEqual(await (await read("/api/runs")).json(), []);
});
