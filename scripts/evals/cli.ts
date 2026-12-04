import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import path from "node:path";
import os from "node:os";
import { loadArchitecture, judgeInstructions, repositoryRoot } from "./architecture.js";
import { EvalClient } from "./copilot.js";
import { compareReports, hash, runTrial, summarize, type Report } from "./framework.js";

const help = `miniFac agent evals (live runs consume Copilot credits)

npm run eval -- list
npm run eval -- run --model <model-id> [--case <case-id>] [--trials 3]
                    [--judge-model <model-id>] [--timeout 120] [--out <new-directory>]
npm run eval -- compare <baseline-report.json> <candidate-report.json>

The architecture suite evaluates canonical wingman guidance through a read-only SDK adapter.
Without --judge-model, trials require human review and cannot pass or serve as scored baselines.
Exit codes: 0 = success/list/ungraded run, 1 = failed eval/regression, 2 = configuration/runtime/grader error.`;

export function parseOptions(args: string[]) {
  const parsed = parseArgs({
    args, allowPositionals: true, strict: true,
    options: {
      model: { type: "string" }, "judge-model": { type: "string" },
      case: { type: "string" }, trials: { type: "string" },
      timeout: { type: "string" }, out: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
  const command = parsed.positionals[0] ?? "list";
  if (!["list", "run", "compare"].includes(command)) throw new Error(`Unknown eval command: ${command}`);
  const numeric = (value: string | undefined, fallback: number, max: number, name: string) => {
    if (value !== undefined && !/^[1-9]\d*$/.test(value)) throw new Error(`${name} must be a positive integer`);
    const number = value === undefined ? fallback : Number(value);
    if (!Number.isSafeInteger(number) || number > max) throw new Error(`${name} must be at most ${max}`);
    return number;
  };
  if (!parsed.values.help) {
    const expected = command === "compare" ? 3 : 1;
    if (parsed.positionals.length > expected || command === "compare" && parsed.positionals.length !== expected) {
      throw new Error(`Unexpected or missing arguments for ${command}`);
    }
    if (command !== "run" && Object.keys(parsed.values).some((key) => key !== "help")) {
      throw new Error(`Run options are not valid for ${command}`);
    }
    if (command === "run" && !parsed.values.model?.trim()) throw new Error("Live runs require an explicit --model");
    for (const [key, value] of Object.entries(parsed.values)) {
      if (typeof value === "string" && !value.trim()) throw new Error(`--${key} must not be empty`);
    }
  }
  return {
    command, values: parsed.values, positionals: parsed.positionals,
    trials: numeric(parsed.values.trials, 1, 100, "trials"),
    timeoutSeconds: numeric(parsed.values.timeout, 120, 600, "timeout"),
  };
}

async function main() {
  const options = parseOptions(process.argv.slice(2));
  if (options.values.help) { console.log(help); return; }
  if (options.command === "compare") {
    const [baseline, candidate] = await Promise.all(options.positionals.slice(1).map(async (file) =>
      JSON.parse(await readFile(path.resolve(file), "utf8")) as unknown));
    const comparison = compareReports(baseline, candidate);
    console.table(comparison);
    if (comparison.some((item) => item.delta < 0)) process.exitCode = 1;
    return;
  }
  const architecture = await loadArchitecture();
  if (options.command === "list") {
    console.table(architecture.suite.cases.map((item) => ({ id: item.id, title: item.title, criteria: item.criteria.length })));
    return;
  }
  const suite = {
    ...architecture.suite,
    cases: architecture.suite.cases.filter((item) => !options.values.case || item.id === options.values.case),
  };
  if (!suite.cases.length) throw new Error(`Unknown case: ${options.values.case}`);
  const sources = await Promise.all(["framework.ts", "architecture.ts", "copilot.ts", "cli.ts"].map(async (file) =>
    [file, (await readFile(new URL(file, import.meta.url), "utf8")).replace(/\r\n/g, "\n")]));
  const dependencies = hash((await readFile(path.join(repositoryRoot, "package-lock.json"), "utf8")).replace(/\r\n/g, "\n"));
  const report: Report = {
    format: "minifac-eval", version: 1, startedAt: new Date().toISOString(),
    adapter: "architecture-sdk-read-only", suite, suiteHash: hash(suite),
    instructionsHash: architecture.instructionsHash,
    harnessHash: hash({ sources, dependencies, node: process.version, platform: process.platform }),
    judgeInstructionsHash: hash(judgeInstructions),
    model: options.values.model!, judgeModel: options.values["judge-model"] ?? null,
    trials: options.trials, timeoutSeconds: options.timeoutSeconds, results: [],
  };
  const defaultParent = path.join(repositoryRoot, ".devr", "evals");
  if (!options.values.out) await mkdir(defaultParent, { recursive: true });
  const output = options.values.out ? path.resolve(options.values.out)
    : path.join(defaultParent, `${new Date().toISOString().replaceAll(/[:.]/g, "-")}-${randomUUID().slice(0, 8)}`);
  await mkdir(output);
  const save = async (name: string, value: unknown) =>
    writeFile(path.join(output, name), JSON.stringify(value, null, 2) + "\n", { flag: "wx" });
  await save("manifest.json", report);
  await save("guidance.json", { instructions: architecture.instructions, guidance: architecture.guidance, judgeInstructions });
  console.log(`Reports: ${output}`);
  console.log(`${suite.cases.length * options.trials} subject trials; ${report.judgeModel ? "model rubric grading enabled" : "ungraded: human review required"}.`);
  const client = new EvalClient();
  try {
    for (const item of suite.cases) {
      for (let trial = 1; trial <= options.trials; trial++) {
        const workspace = await mkdtemp(path.join(os.tmpdir(), "minifac-eval-"));
        try {
          const result = await runTrial(item, trial, async (turns) => (await client.execute({
            instructions: architecture.instructions, turns, model: report.model,
            workspace, timeoutSeconds: report.timeoutSeconds, guidance: architecture.guidance,
          })).execution, report.judgeModel ? async (testCase, execution) => {
            const graded = await client.execute({
              instructions: judgeInstructions,
              turns: [JSON.stringify({ conversation: testCase.turns, criteria: testCase.criteria, transcript: execution })],
              model: report.judgeModel!, workspace, timeoutSeconds: report.timeoutSeconds, judge: true,
            });
            return { judgment: graded.judgment, execution: graded.execution };
          } : undefined);
          report.results.push(result);
          await save(`${item.id}-${trial}.json`, result);
          console.log(`${item.id} #${trial}: ${result.status}${result.error ? ` (${result.phase}: ${result.error})` : ""}`);
        } finally {
          await rm(workspace, { recursive: true, force: true });
        }
      }
    }
  } finally {
    try { await save("report.json", report); }
    finally { await client.close(); }
  }
  console.log(JSON.stringify(summarize(report.results)));
  if (report.results.some((result) => result.status === "error")) process.exitCode = 2;
  else if (report.results.some((result) => result.status === "failed")) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 2;
  });
}
