import { spawn, type ChildProcess } from "node:child_process";
import type { FactorySession } from "../shared/sessions.js";
import { npmCli, Workspace } from "./workspace.js";

export class ProjectRunner {
  private processes = new Map<string, { child: ChildProcess; stopped: Promise<void> }>();
  constructor(private save: (session: FactorySession) => void) {}
  async start(session: FactorySession) {
    if (!session.projectPath) throw new Error("No generated project exists yet.");
    if (this.processes.has(session.id)) throw new Error("The project application is already running.");
    const manifest = JSON.parse(await new Workspace(session.projectPath).read("package.json"));
    if (typeof manifest.scripts?.start !== "string" || !manifest.scripts.start.trim()) {
      throw new Error("The project must define npm start. Inspect the worker's run instructions or use the project shell.");
    }
    session.application = { status: "starting", output: "", startedAt: new Date().toISOString() };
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
        session.application.status = "exited";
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
      if (session.application.status === "interrupted") throw new Error("This instance cannot stop a process from before restart. Inspect its terminal.");
      return;
    }
    const { child, stopped } = managed;
    if (child.pid && child.exitCode === null) {
      if (process.platform === "win32") {
        await new Promise<void>((resolve, reject) => {
          const killer = spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
          killer.once("error", reject);
          killer.once("close", () => resolve());
        });
      } else {
        try { process.kill(-child.pid, "SIGKILL"); } catch { child.kill("SIGKILL"); }
      }
    }
    await stopped;
    session.application.status = "stopped";
    this.save(session);
  }
  async close(sessions: FactorySession[]) {
    await Promise.all(sessions.filter((session) => this.processes.has(session.id)).map((session) => this.stop(session)));
  }
}
