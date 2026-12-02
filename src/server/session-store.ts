import { mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { FactorySession } from "../shared/sessions.js";

export class SessionStore {
  private sessions = new Map<string, FactorySession>();
  constructor(readonly directory: string) {
    mkdirSync(directory, { recursive: true });
    for (const file of readdirSync(directory).filter((name) => name.endsWith(".json"))) {
      const session = JSON.parse(readFileSync(path.join(directory, file), "utf8")) as FactorySession;
      this.sessions.set(session.id, session);
      let interrupted = false;
      if (session.operation) {
        delete session.operation;
        session.error = "The factory stopped during this operation. Review the saved state before retrying.";
        if (session.stage === "generation") session.stage = session.revisions.length ? "architecture_review" : "consultation";
        interrupted = true;
      }
      for (const correction of session.corrections ?? []) {
        if (correction.status === "running") {
          correction.status = "interrupted";
          correction.error = "Factory restarted during this correction. Inspect current source; partial changes may remain and no successful verification is claimed.";
          correction.finishedAt = new Date().toISOString();
          interrupted = true;
        }
      }
      if (["starting", "running", "stopping", "stop_unconfirmed"].includes(session.application.status)) {
        session.application.status = "interrupted";
        session.application.output += "\nFactory restarted. The previous application process is not managed by this instance; check its terminal before restarting.";
        interrupted = true;
      }
      if (interrupted) this.save(session);
    }
  }
  list() {
    return [...this.sessions.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }
  get(id: string) {
    const session = this.sessions.get(id);
    if (!session) throw new Error("Session not found");
    return session;
  }
  save(session: FactorySession) {
    if (!/^[a-f0-9-]{36}$/.test(session.id)) throw new Error("Invalid session ID");
    session.updatedAt = new Date().toISOString();
    const target = path.join(this.directory, `${session.id}.json`);
    writeFileSync(`${target}.tmp`, JSON.stringify(session, null, 2), "utf8");
    renameSync(`${target}.tmp`, target);
    this.sessions.set(session.id, session);
  }
}
