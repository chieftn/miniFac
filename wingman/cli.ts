import { parseArgs } from "node:util";
import { createInterface } from "node:readline";
import { randomUUID } from "node:crypto";
import path from "node:path";
import type { Readable, Writable } from "node:stream";
import type { AgentDriver } from "../server/agents.js";
import { WingmanSession } from "./session.js";

export const help = `Architecture wingman

npm run wingman -- --input ".\\notes.md" --input ".\\context.png" --constraint "30-minute implementation" --brief "Problem statement"

Options:
  --input <file>        Repeat for notes, domain models, or PNG/JPEG/WebP diagrams
  --constraint <text>   Repeat for scope, stack, time, and quality constraints
  --brief <text>        Initial problem statement
  --model <id>          Optional Copilot model; choose a vision-capable model for images
  --out <directory>     New specification output directory; never overwrites
  --help               Show help without connecting to Copilot

Commands:
  /add <file>           Add another input (quoted paths supported)
  /constraint <text>    Add an explicit constraint
  /spec                Generate and display a draft specification
  /approve             Approve and save the current draft, then exit
  /quit                Exit without exporting or executing anything
  /help                Show commands

Ordinary text continues the architecture discussion. Any new input invalidates
draft approval until /spec regenerates it. Blocking questions prevent export.
Inputs are sent to your Copilot model. Use only non-sensitive, permitted material.
No application code is written; no factory execution is launched.
`;

function unquote(value: string) {
  return /^(['"]).*\1$/.test(value) ? value.slice(1, -1) : value;
}

export async function runWingmanCli(args: string[], driver: AgentDriver, input: Readable, output: Writable, workspace: string, signal: AbortSignal) {
  const { values } = parseArgs({
    args, strict: true,
    options: {
      input: { type: "string", multiple: true },
      constraint: { type: "string", multiple: true },
      brief: { type: "string" },
      model: { type: "string" },
      out: { type: "string" },
      help: { type: "boolean" },
    },
  });
  if (values.help) { output.write(help); return; }
  const session = new WingmanSession(driver, workspace, values.model ?? "");
  const directory = values.out ?? path.join(workspace, "specs", `${new Date().toISOString().replace(/[:.]/g, "-")}-${randomUUID().slice(0, 8)}`);
  const printReply = (reply: Awaited<ReturnType<WingmanSession["discuss"]>>) => {
    output.write(`\nWingman: ${reply.message}\n`);
    for (const question of reply.questions) output.write(`  ? ${question}\n`);
  };
  output.write("Architecture wingman | discussion -> draft -> human approval -> specifications\nInputs go to Copilot. No code execution or automatic factory launch.\n");
  for (const file of values.input ?? []) {
    const evidence = await session.addFile(file);
    output.write(`Added ${evidence.id}: ${evidence.label} (${evidence.kind})\n`);
  }
  for (const constraint of values.constraint ?? []) session.addConstraint(constraint);
  const lines = createInterface({
    input, output, crlfDelay: Infinity,
    terminal: Boolean((input as Readable & { isTTY?: boolean }).isTTY && (output as Writable & { isTTY?: boolean }).isTTY),
  });
  const stop = () => lines.close();
  signal.addEventListener("abort", stop, { once: true });
  const iterator = lines[Symbol.asyncIterator]();
  try {
    if (values.brief) {
      output.write("Thinking...\n");
      printReply(await session.discuss(values.brief, signal));
    }
    output.write("\nDescribe the problem or add context. /help lists commands.\n");
    while (!signal.aborted) {
      output.write("\nYou> ");
      const next = await iterator.next();
      if (next.done) break;
      const line = next.value.trim();
      if (!line) continue;
      if (line === "/quit") { output.write("Exited without starting the factory.\n"); break; }
      if (line === "/help") { output.write(help); continue; }
      try {
        if (line.startsWith("/add ")) {
          const evidence = await session.addFile(unquote(line.slice(5).trim()));
          output.write(`Added ${evidence.id}: ${evidence.label}. Regenerate with /spec before approval.\n`);
        } else if (line.startsWith("/constraint ")) {
          session.addConstraint(line.slice(12));
          output.write("Constraint added. Regenerate with /spec before approval.\n");
        } else if (line === "/spec") {
          output.write("Drafting specifications...\n");
          printReply(await session.specify(signal));
          output.write(`\n--- DRAFT (not approved) ---\n${JSON.stringify(session.draft, null, 2)}\n--- END DRAFT ---\nReview the draft. Continue discussing to revise, or /approve to save only.\n`);
        } else if (line === "/approve") {
          const saved = await session.approve(directory);
          output.write(`\nApproved specifications saved: ${saved}\nFactory manifest: ${path.join(saved, "manifest.json")}\nFactory execution has NOT started. Import the manifest in the factory UI when ready.\n`);
          break;
        } else if (line.startsWith("/")) {
          output.write("Unknown command. Use /help.\n");
        } else {
          output.write("Thinking...\n");
          printReply(await session.discuss(line, signal));
        }
      } catch (error) {
        if (signal.aborted) break;
        output.write(`\nError: ${error instanceof Error ? error.message : String(error)}\n`);
      }
    }
  } finally {
    signal.removeEventListener("abort", stop);
    lines.close();
  }
}
