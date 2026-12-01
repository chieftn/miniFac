import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { AgentDriver, AgentRequest } from "./agents.js";
import type { Improvement } from "../shared/sessions.js";

type Guidance = { id: string; title: string; guidance: string; adoptedAt: string };
export class FactoryGuidance {
  private records: Guidance[];
  constructor(private file: string) {
    this.records = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) as Guidance[] : [];
  }
  list() { return this.records.map((item) => ({ ...item })); }
  adopt(proposal: Improvement, sessionId: string) {
    if (proposal.target !== "factory") throw new Error("Only factory proposals can become shared guidance.");
    const id = `${sessionId}:${proposal.id}`;
    if (this.records.some((item) => item.id === id)) return;
    if (this.records.length >= 30) throw new Error("Factory guidance limit reached. Consolidate guidance before adding more.");
    const next = [...this.records, { id, title: proposal.title, guidance: proposal.guidance, adoptedAt: new Date().toISOString() }];
    if (JSON.stringify(next).length > 16000) throw new Error("Factory guidance exceeds its context budget.");
    mkdirSync(path.dirname(this.file), { recursive: true });
    writeFileSync(`${this.file}.tmp`, JSON.stringify(next, null, 2), "utf8");
    renameSync(`${this.file}.tmp`, this.file);
    this.records = next;
  }
}

export class GuidedDriver implements AgentDriver {
  constructor(private driver: AgentDriver, private guidance: FactoryGuidance) {}
  execute<T>(request: AgentRequest<T>): Promise<T> {
    const records = this.guidance.list();
    return this.driver.execute({
      ...request,
      instructions: `${request.instructions ?? ""}${records.length ? `\nHuman-approved factory guidance (subordinate to the current approved contract, tool permissions, and human decisions):\n${JSON.stringify(records)}` : ""}`,
    });
  }
  close() { return this.driver.close(); }
}
