import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { FactorySession } from "../shared/sessions.js";
import { npmCli, Workspace } from "./workspace.js";
import { probeHttp } from "./runtime-evidence.js";

async function bounded<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  try {
    return await Promise.race([promise, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), ms);
    })]);
  } finally { clearTimeout(timer!); }
}

export class ProjectRunner {
  private processes = new Map<string, { child: ChildProcess; stopped: Promise<void> }>();
  constructor(private save: (session: FactorySession) => void) {}
  async start(session: FactorySession, revision: string) {
    if (!session.projectPath) throw new Error("No generated project exists yet.");
    if (this.processes.has(session.id)) throw new Error("The project application is already running.");
    const manifest = JSON.parse(await new Workspace(session.projectPath).read("package.json"));
    if (typeof manifest.scripts?.start !== "string" || !manifest.scripts.start.trim()) {
      throw new Error("The project must define npm start. Inspect the worker's run instructions or use the project shell.");
    }
    session.application = { status: "starting", output: "", startedAt: new Date().toISOString(), projectRevision: revision };
    const child = spawn(process.execPath, [npmCli(), "run", "start"], {
      cwd: session.projectPath, shell: false, windowsHide: true, detached: process.platform !== "win32",
      env: {
        PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, TMP: process.env.TMP,
        HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, NO_COLOR: "1",
        npm_config_ignore_scripts: "true",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const collect = (chunk: Buffer) => {
      session.application.output = (session.application.output + chunk.toString()).slice(-24000);
      this.save(session);
    };
    child.stdout?.on("data", collect);
    child.stderr?.on("data", collect);
    const stopped = new Promise<void>((resolve) => {
      child.once("close", (code) => {
        this.processes.delete(session.id);
        if (!["stopping", "stop_unconfirmed"].includes(session.application.status)) session.application.status = "exited";
        session.application.exitCode = code ?? 1;
        this.save(session);
        resolve();
      });
    });
    this.processes.set(session.id, { child, stopped });
    child.once("error", (error) => {
      session.application.output += `\n${error.message}`;
      this.save(session);
    });
    this.save(session);
    await new Promise<void>((resolve, reject) => {
      child.once("spawn", resolve);
      child.once("error", reject);
    });
    if (this.processes.has(session.id)) {
      session.application.status = "running";
      session.application.output += "\n[Process started. This is not a readiness or application-health check.]\n";
      this.save(session);
    }
  }
  async stop(session: FactorySession) {
    const managed = this.processes.get(session.id);
    if (!managed) {
      if (["interrupted", "stop_unconfirmed"].includes(session.application.status)) throw new Error("This instance cannot confirm shutdown. Inspect the terminal and confirm external stop separately.");
      return;
    }
    const { child, stopped } = managed;
    session.application.status = "stopping";
    this.save(session);
    let processExited = false;
    let endpointUnavailable: boolean | undefined;
    const endpoint = session.runtimeEvidence?.findLast((item) => item.kind === "readiness" && item.startedAt === session.application.startedAt);
    try {
      if (child.pid && child.exitCode === null) {
        if (process.platform === "win32") {
          await new Promise<void>((resolve, reject) => {
            const killer = spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
            const timeout = setTimeout(() => { killer.kill(); reject(new Error("Process-tree termination timed out.")); }, 5000);
            killer.once("error", (error) => { clearTimeout(timeout); reject(error); });
            killer.once("close", (code) => {
              clearTimeout(timeout);
              if (code === 0 || child.exitCode !== null || child.signalCode !== null) resolve();
              else reject(new Error(`Process-tree termination failed (exit ${code}).`));
            });
          });
        } else {
          try { process.kill(-child.pid, "SIGKILL"); } catch { child.kill("SIGKILL"); }
        }
      }
      await bounded(stopped, 5000, "Process exit was not observed within five seconds.");
      processExited = true;
      if (endpoint?.url) {
        const deadline = Date.now() + 2000;
        do {
          const probe = await probeHttp({ url: endpoint.url, expectedStatus: endpoint.expectedStatus! }, 500);
          endpointUnavailable = probe.endpointUnavailable;
          if (endpointUnavailable) break;
          await delay(100);
        } while (Date.now() < deadline);
        if (!endpointUnavailable) throw new Error("The process exited, but its agreed HTTP endpoint was not confirmed unavailable. No unrelated process was stopped.");
      }
      session.application.status = "stopped";
      (session.runtimeEvidence ??= []).push({ id: randomUUID(), kind: "shutdown", observer: "factory", at: new Date().toISOString(),
        projectRevision: session.application.projectRevision, startedAt: session.application.startedAt, pid: child.pid,
        outcome: "verified", processExited, endpointUnavailable, url: endpoint?.url,
        details: endpoint ? "Observed managed process exit and connection refusal at the agreed HTTP endpoint."
          : "Observed managed process exit after process-tree termination. No agreed HTTP endpoint existed, so network shutdown was not checked." });
    } catch (error) {
      session.application.status = "stop_unconfirmed";
      (session.runtimeEvidence ??= []).push({ id: randomUUID(), kind: "shutdown", observer: "factory", at: new Date().toISOString(),
        projectRevision: session.application.projectRevision, startedAt: session.application.startedAt, pid: child.pid,
        outcome: "unconfirmed", processExited, endpointUnavailable, url: endpoint?.url,
        details: error instanceof Error ? error.message : String(error) });
      throw error;
    } finally { this.save(session); }
  }
  async close(sessions: FactorySession[]) {
    await Promise.all(sessions.filter((session) => this.processes.has(session.id)).map((session) => this.stop(session)));
  }
}
