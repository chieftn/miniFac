import express from "express";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { Store } from "./store.js";
import { CopilotDriver } from "./agents.js";
import { Orchestrator } from "./orchestrator.js";
import { createApp, errorHandler } from "./app.js";
import { Sessions } from "./sessions.js";
import { SessionStore } from "./session-store.js";
import { FactoryGuidance, GuidedDriver } from "./factory-guidance.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { values } = parseArgs({ options: { production: { type: "boolean" }, port: { type: "string" } } });
const port = Number(values.port ?? process.env.PORT ?? 4310);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("PORT must be between 1 and 65535");
const outputRoot = path.resolve(process.env.DEVR_OUTPUT_ROOT ?? (process.platform === "win32"
  ? "C:\\repos\\factory-output"
  : path.join(os.homedir(), "factory-output")));
const guidance = new FactoryGuidance(path.join(root, ".devr", "factory-guidance.json"));
const driver = new GuidedDriver(new CopilotDriver(), guidance);
const manager = new Orchestrator(new Store(path.join(root, ".devr", "runs")), driver, outputRoot);
const sessions = new Sessions(new SessionStore(path.join(root, ".devr", "sessions")), manager, driver, guidance);
const app = createApp(manager, port, sessions, root);
let vite: Awaited<ReturnType<typeof import("vite")["createServer"]>> | undefined;
app.use("/api", (_req, res) => res.status(404).json({ error: "API route not found" }));
if (values.production) {
  app.use(express.static(path.join(root, "dist")));
  app.get("/{*path}", (_req, res) => res.sendFile(path.join(root, "dist", "index.html")));
} else {
  const { createServer } = await import("vite");
  vite = await createServer({ root, server: { middlewareMode: true }, appType: "spa" });
  app.use(vite.middlewares);
}
app.use(errorHandler);
const server = app.listen(port, "127.0.0.1", () => {
  console.log(`devr: http://127.0.0.1:${port}`);
  console.log(`Session workbench: http://127.0.0.1:${port}/sessions`);
  console.log(`Generated projects: ${outputRoot}`);
  console.log("Generated projects execute on this host. Use a disposable environment for untrusted briefs.");
});
server.on("error", (error) => { console.error(error); process.exitCode = 1; void vite?.close(); });
let stopping = false;
async function shutdown() {
  if (stopping) return;
  stopping = true;
  server.close();
  await sessions.close();
  await manager.close();
  await vite?.close();
}
process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
