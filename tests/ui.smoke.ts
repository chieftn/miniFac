import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import express from "express";
import { createServer, type AddressInfo } from "node:net";
import { chromium } from "playwright";
import type { AgentDriver } from "../server/agents.js";
import { Store } from "../server/store.js";
import { Orchestrator } from "../server/orchestrator.js";
import { Workspace } from "../server/workspace.js";
import { createApp, errorHandler } from "../server/app.js";
import { samplePackage } from "./spec-fixture.js";

test("web UI gates execution, displays review results and opens generated source", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "devr-ui-"));
  const calls: string[] = [];
  const driver: AgentDriver = {
    async execute(request) {
      calls.push(request.role);
      if (request.role === "architecture") {
        return request.schema.parse({
          summary: "JSON service design", design: "Implement a bounded JSON service with Node.js and real tests.",
          acceptanceCriteria: ["Validate JSON requests"], risks: ["Reject large bodies"], questions: ["Confirm scope"],
        });
      }
      if (request.role === "implementation") {
        const workspace = new Workspace(request.workspace);
        await workspace.write("package.json", JSON.stringify({ scripts: { test: "node --test", build: "node --check service.ts" } }));
        await workspace.write("service.ts", "export const service = () => 'hello';");
        return request.schema.parse({ summary: "Implemented JSON service", runInstructions: "npm run build" });
      }
      return request.schema.parse({ summary: "Inspected the service; no blocking findings.", findings: [] });
    },
    async close() {},
  };
  const manager = new Orchestrator(new Store(path.join(root, "runs")), driver, path.join(root, "projects"), async () => ({ exitCode: 0, output: "Executed fixture check" }));
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const port = (probe.address() as AddressInfo).port;
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  const app = createApp(manager, port);
  app.use(express.static(path.resolve("dist")));
  app.use(errorHandler);
  const server = app.listen(port, "127.0.0.1");
  await new Promise<void>((resolve) => server.on("listening", resolve));
  t.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await manager.close();
    await rm(root, { recursive: true, force: true });
  });
  const browser = await chromium.launch({ headless: true, ...(process.platform === "win32" ? { channel: "msedge" } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`http://127.0.0.1:${port}`);
  await page.getByLabel("Factory input").selectOption("brief");
  await page.getByLabel("Problem brief").fill("Build a JSON web service for customer requests.");
  await page.getByRole("button", { name: "Start architecture review" }).click();
  await page.getByRole("heading", { name: "Your decision is the gate." }).waitFor();
  const approve = page.getByRole("button", { name: "Approve & execute" });
  assert.equal(await approve.isDisabled(), true);
  assert.deepEqual(calls, ["architecture"]);
  await page.getByLabel(/Architecture proposal/).fill("Edited architecture: a validated JSON service with Node.js tests.");
  await page.getByLabel(/Clarifications/).fill("Confirm scope is a small interview demonstration.");
  await page.getByRole("checkbox").check();
  await approve.click();
  await page.locator(".status.completed").waitFor();
  assert.equal(manager.store.list()[0].approvedDesign, "Edited architecture: a validated JSON service with Node.js tests.");
  await page.getByRole("button", { name: "Reviews", exact: true }).click();
  assert.equal(await page.locator(".review-card").count(), 4);
  await page.getByRole("button", { name: "Validation", exact: true }).click();
  assert.equal(await page.locator(".check-code.pass").count(), 3);
  await page.getByRole("button", { name: "Project", exact: true }).click();
  await page.getByRole("button", { name: "service.ts", exact: true }).click();
  await page.getByText("export const service = () => 'hello';", { exact: true }).waitFor();
  const callsBeforeImport = calls.length;
  await page.getByLabel("Factory input").selectOption("spec");
  await page.getByLabel("Approved specification manifest").setInputFiles({
    name: "manifest.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(samplePackage())),
  });
  await page.getByRole("button", { name: "Import specifications", exact: true }).click();
  await page.getByRole("heading", { name: "Separate factory execution approval." }).waitFor();
  assert.equal(calls.length, callsBeforeImport);
  assert.equal(await page.getByRole("button", { name: "Approve & execute" }).isDisabled(), true);
  assert.equal(manager.store.list()[0].status, "awaiting_approval");
  assert.equal(manager.store.list()[0].executionConsent, undefined);
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.deepEqual(errors, []);
});
