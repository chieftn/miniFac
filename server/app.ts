import express from "express";
import { z } from "zod";
import { approveSchema, createRunSchema } from "../shared/types.js";
import type { Orchestrator } from "./orchestrator.js";
import { Workspace } from "./workspace.js";

export function createApp(manager: Orchestrator, port: number) {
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
  app.get("/api/health", (_req, res) => res.json({ ok: true }));
  app.get("/api/runs", (_req, res) => res.json(manager.store.list()));
  app.get("/api/runs/:id", (req, res) => res.json(manager.store.get(req.params.id)));
  app.post("/api/runs", (req, res) => res.status(201).json(manager.create(createRunSchema.parse(req.body))));
  app.post("/api/specifications/import", (req, res) => {
    const input = z.object({
      package: z.unknown(),
      model: createRunSchema.shape.model,
      maxRounds: createRunSchema.shape.maxRounds,
    }).parse(req.body);
    res.status(201).json(manager.importSpecifications(input.package, { model: input.model, maxRounds: input.maxRounds }));
  });
  app.post("/api/runs/:id/approve", (req, res) => res.json(manager.approve(req.params.id, approveSchema.parse(req.body))));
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
  const status = error instanceof z.ZodError ? 400 : message === "Run not found" ? 404 : 400;
  res.status(status).json({ error: message });
};
