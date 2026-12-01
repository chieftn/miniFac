import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { get } from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { Store } from "../server/store.js";
import { Orchestrator } from "../server/orchestrator.js";
import { createApp, errorHandler } from "../server/app.js";
import type { AgentDriver } from "../server/agents.js";
import { samplePackage } from "./spec-fixture.js";

test("local API validates briefs, execution consent, origin and project paths", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "devr-api-"));
  const driver: AgentDriver = {
    async execute(request) {
      return request.schema.parse({
        summary: "A service", design: "A validated Node.js web service", acceptanceCriteria: ["Return JSON"], risks: [], questions: [],
      });
    },
    async close() {},
  };
  const manager = new Orchestrator(new Store(path.join(root, "runs")), driver, path.join(root, "projects"));
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const port = (probe.address() as AddressInfo).port;
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  const app = createApp(manager, port);
  app.use(errorHandler);
  const server = app.listen(port, "127.0.0.1");
  await new Promise<void>((resolve) => server.on("listening", resolve));
  t.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await manager.close();
    await rm(root, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${port}`;
  const post = (url: string, body: unknown, headers: Record<string, string> = {}) => fetch(`${base}${url}`, {
    method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body),
  });
  assert.equal((await post("/api/runs", { brief: "short" })).status, 400);
  assert.equal((await post("/api/runs", { brief: "Build a web service" }, { Origin: "https://untrusted.example" })).status, 403);
  const badHostStatus = await new Promise<number>((resolve, reject) => {
    get(`${base}/api/health`, { headers: { Host: "untrusted.example" } }, (response) => {
      response.resume();
      resolve(response.statusCode!);
    }).on("error", reject);
  });
  assert.equal(badHostStatus, 403);
  assert.equal((await fetch(`${base}/api/runs`, { method: "POST", body: "brief=untrusted" })).status, 415);
  const created = await post("/api/runs", { brief: "Build a JSON web service" });
  assert.equal(created.status, 201);
  const run = await created.json();
  await manager.wait(run.id);
  assert.equal((await post(`/api/runs/${run.id}/approve`, { design: "Approved service", executionConsent: false })).status, 400);
  assert.equal((await fetch(`${base}/api/runs/${run.id}/files?path=..%5Cpackage.json`)).status, 400);
  assert.equal((await fetch(`${base}/api/runs/missing`)).status, 404);
  assert.equal((await post(`/api/runs/${run.id}/cancel`, {})).status, 200);
  assert.equal((await post("/api/specifications/import", { package: {} })).status, 400);
  const imported = await post("/api/specifications/import", { package: samplePackage() });
  assert.equal(imported.status, 201);
  const importedRun = await imported.json();
  assert.equal(importedRun.status, "awaiting_approval");
  assert.equal(importedRun.executionConsent, undefined);
  assert.equal(importedRun.package, undefined);
  assert.equal(importedRun.specification.specification.tasks[0].id, "T1");
});
