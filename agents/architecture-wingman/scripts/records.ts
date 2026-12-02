import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";
import type { SpecDraft } from "../../../src/shared/specifications.js";
import { validateSpecDraft } from "../../../src/shared/specifications.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const recordFiles = {
  "architectural-driver": "drivers.json",
  "quality-scenario": "quality-scenarios.json",
  decision: "decisions.json",
  risk: "risks.json",
  "fitness-function": "fitness-functions.json",
} as const;
export type RecordKind = keyof typeof recordFiles;
type ArchitectureRecord = {
  id: string;
  sourceIds: string[];
  driverIds?: string[];
  scenarioIds?: string[];
  fitnessFunctionIds?: string[];
  acceptanceSourceIds?: string[];
  supersedes?: string | null;
  selectedOption?: string;
  alternatives?: { option: string }[];
};

export async function readJson(file: string) {
  const content = await readFile(path.resolve(file));
  if (content.byteLength > 1_000_000) throw new Error("Architecture JSON file exceeds 1 MB.");
  return JSON.parse(content.toString("utf8")) as unknown;
}

export async function validateRecords(kind: string, value: unknown): Promise<ArchitectureRecord[]> {
  if (!Object.hasOwn(recordFiles, kind)) throw new Error(`Unknown schema ${kind}. Choose ${Object.keys(recordFiles).join(", ")}.`);
  const schema = JSON.parse(await readFile(path.join(root, "schemas", `${kind}.json`), "utf8"));
  const ajv = new Ajv2020({ allErrors: true, strict: false, allowUnionTypes: true });
  const validate = ajv.compile(schema);
  const records = Array.isArray(value) ? value : [value];
  const ids = new Set<string>();
  for (const [index, record] of records.entries()) {
    if (!validate(record)) throw new Error(`${kind}[${index}]: ${ajv.errorsText(validate.errors, { separator: "; " })}`);
    const parsed = record as ArchitectureRecord;
    if (ids.has(parsed.id)) throw new Error(`Duplicate ${kind} ID ${parsed.id}`);
    ids.add(parsed.id);
    if (kind === "decision" && !parsed.alternatives?.some((option) => option.option === parsed.selectedOption)) {
      throw new Error(`Decision ${parsed.id} selects an option not present in alternatives`);
    }
  }
  return records as ArchitectureRecord[];
}

export async function validateWorkspace(directory: string): Promise<SpecDraft> {
  const draft = validateSpecDraft(await readJson(path.join(directory, "draft.json")));
  const records = new Map<RecordKind, ArchitectureRecord[]>();
  for (const [kind, file] of Object.entries(recordFiles)) {
    let value: unknown;
    try { value = await readJson(path.join(directory, file)); } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw error;
    }
    records.set(kind as RecordKind, await validateRecords(kind, value));
  }
  const sources = new Set(draft.sources.map((source) => source.id));
  const ids = (kind: RecordKind) => new Set((records.get(kind) ?? []).map((record) => record.id));
  const drivers = ids("architectural-driver");
  const scenarios = ids("quality-scenario");
  const fitness = ids("fitness-function");
  const decisions = ids("decision");
  const assertReferences = (record: ArchitectureRecord, references: string[], allowed: Set<string>, label: string) => {
    for (const id of references) if (!allowed.has(id)) throw new Error(`${record.id} references unknown ${label} ${id}`);
  };
  for (const group of records.values()) {
    for (const record of group) {
      assertReferences(record, record.sourceIds, sources, "source");
      assertReferences(record, record.acceptanceSourceIds ?? [], sources, "acceptance source");
      assertReferences(record, record.driverIds ?? [], drivers, "driver");
      assertReferences(record, record.scenarioIds ?? [], scenarios, "scenario");
      assertReferences(record, record.fitnessFunctionIds ?? [], fitness, "fitness function");
      if (record.supersedes) {
        assertReferences(record, [record.supersedes], decisions, "superseded decision");
        if (record.supersedes === record.id) throw new Error("A decision cannot supersede itself");
      }
    }
  }
  return draft;
}
