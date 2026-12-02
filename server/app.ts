import express from "express";
import { z } from "zod";
import { approveSchema, createRunSchema } from "../shared/types.js";
import type { Orchestrator } from "./orchestrator.js";
import { Workspace } from "./workspace.js";
import type { Sessions } from "./sessions.js";
import { workflowProtocol } from "../shared/workflow.js";

export function createApp(manager: Orchestrator, port: number, sessions?: Sessions, factoryRoot?: string) {
  const app = express();
  const hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`]);
  app.use((req, res, next) => {
    if (!hosts.has(req.headers.host ?? "")) return void res.status(403).json({ error: "Local access only" });
    if (req.headers.origin && ![`http://127.0.0.1:${port}`, `http://localhost:${port}`, `http://[::1]:${port}`].includes(req.headers.origin)) {
      return void res.status(403).json({ error: "Cross-origin requests are not allowed" });
    }
    if (req.method === "POST" && !req.is("application/json")) return void res.status(415).json({ error: "JSON required" });
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    next();
  });
  app.use(express.json({ limit: "80kb" }));
  app.get("/api/health", (_req, res) => res.json({ ok: true, workflowProtocol, ...(factoryRoot ? { factoryRoot } : {}) }));
  if (sessions) {
    app.get("/api/sessions", (_req, res) => res.json(sessions.list()));
    app.post("/api/sessions", async (req, res) => res.status(201).json(await sessions.create(req.body)));
    app.get("/api/sessions/:id", async (req, res) => res.json(await sessions.view(req.params.id)));
    app.get("/api/sessions/:id/bridge", async (req, res) => res.json(await sessions.bridge(req.params.id)));
    app.post("/api/sessions/:id/bridge", async (req, res) => res.json(await sessions.bridgeCommand(req.params.id, req.body)));
    app.post("/api/sessions/:id/bridge-requests/:requestId/decision", async (req, res) => {
      res.json(await sessions.bridgeDecision(req.params.id, req.params.requestId, req.body));
    });
    app.post("/api/sessions/:id/actions", async (req, res) => res.json(await sessions.action(req.params.id, req.body)));
    app.post("/api/sessions/:id/cancel-operation", async (req, res) => res.json(await sessions.cancelOperation(req.params.id, req.body)));
    app.get("/api/sessions/:id/context", async (req, res) => res.json(await sessions.context(req.params.id)));
    app.get("/api/sessions/:id/files", async (req, res) => {
      res.json(await sessions.files(req.params.id, typeof req.query.path === "string" ? req.query.path : undefined));
    });
  }
  app.get("/api/runs", (_req, res) => res.json(manager.store.list()));
  app.get("/api/runs/:id", (req, res) => res.json(manager.store.get(req.params.id)));
  const requireSessionIdle = () => {
    if (sessions?.busy) throw new Error("Another session phase is running.");
  };
  app.post("/api/runs", (req, res) => {
    requireSessionIdle();
    res.status(201).json(manager.create(createRunSchema.parse(req.body)));
  });
  app.post("/api/specifications/import", (req, res) => {
    requireSessionIdle();
    const input = z.object({
      package: z.unknown(),
      model: createRunSchema.shape.model,
      maxRounds: createRunSchema.shape.maxRounds,
    }).parse(req.body);
    res.status(201).json(manager.importSpecifications(input.package, { model: input.model, maxRounds: input.maxRounds }));
  });
  app.post("/api/runs/:id/approve", (req, res) => {
    requireSessionIdle();
    res.json(manager.approve(req.params.id, approveSchema.parse(req.body)));
  });
  app.post("/api/runs/:id/cancel", (req, res) => res.json(manager.cancel(req.params.id)));
  app.get("/api/runs/:id/files", async (req, res) => {
    const run = manager.store.get(req.params.id);
    const workspace = new Workspace(run.projectPath);
    if (typeof req.query.path === "string") res.json({ content: await workspace.read(req.query.path) });
    else res.json(await workspace.list());
  });
  return app;
}

export const errorHandler: express.ErrorRequestHandler = (error, _req, res, _next) => {
  const message = error instanceof Error ? error.message : "Unexpected error";
  const status = error instanceof z.ZodError ? 400 : ["Run not found", "Session not found"].includes(message) ? 404 : 400;
  res.status(status).json({ error: message });
};
