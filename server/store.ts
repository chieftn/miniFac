import { mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { activeStatuses, type Run } from "../shared/types.js";

export class Store {
  private runs = new Map<string, Run>();
  get historyRoot() { return path.join(path.dirname(this.directory), "history"); }

  constructor(private directory: string) {
    mkdirSync(directory, { recursive: true });
    for (const file of readdirSync(directory).filter((name) => name.endsWith(".json"))) {
      const run = JSON.parse(readFileSync(path.join(directory, file), "utf8")) as Run;
      this.runs.set(run.id, run);
      if (activeStatuses.includes(run.status)) {
        run.status = "interrupted";
        run.error = "The server stopped during this run. Start a new run; project artifacts are preserved.";
        this.save(run);
      }
    }
  }

  list() {
    return [...this.runs.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  get(id: string) {
    const run = this.runs.get(id);
    if (!run) throw new Error("Run not found");
    return run;
  }

  save(run: Run) {
    run.updatedAt = new Date().toISOString();
    const file = path.join(this.directory, `${run.id}.json`);
    writeFileSync(`${file}.tmp`, JSON.stringify(run, null, 2), { mode: 0o600 });
    for (let attempt = 0; ; attempt++) {
      try { renameSync(`${file}.tmp`, file); break; }
      catch (error) {
        if (process.platform !== "win32" || attempt >= 5 ||
            !["EPERM", "EACCES", "EBUSY"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
        // Windows file watchers can briefly hold the destination without delete sharing.
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
      }
    }
    this.runs.set(run.id, run);
  }

  log(run: Run, agent: string, message: string) {
    run.events.push({ at: new Date().toISOString(), agent, message: message.slice(0, 12000) });
    run.events = run.events.slice(-250);
    this.save(run);
  }
}
