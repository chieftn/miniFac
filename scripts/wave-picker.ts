import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { createInterface } from "node:readline/promises";
import { setTimeout as delay } from "node:timers/promises";
import { parseArgs } from "node:util";
import type { FactorySession, SessionView } from "../shared/sessions.js";
import { stageNames } from "../shared/sessions.js";
import { workflowProtocol } from "../shared/workflow.js";
import { factoryGet, factoryRoot, localBase, openWorkspace, runWaveCommand, waveCommand, waveProcess, type WaveCommand } from "./wave.js";

function refused(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const value = error as { code?: string; cause?: unknown; errors?: unknown[] };
  return value.code === "ECONNREFUSED" || (value.cause !== undefined && refused(value.cause)) ||
    (Array.isArray(value.errors) && value.errors.length > 0 && value.errors.every(refused));
}
export async function probeFactory(base: string, root = factoryRoot) {
  let response: Response;
  try { response = await fetch(`${localBase(base)}/api/health`, { signal: AbortSignal.timeout(2000), redirect: "error" }); }
  catch (error) {
    if (refused(error)) return false;
    throw new Error("The factory address is unresponsive. Check the existing service; no second factory was started.", { cause: error });
  }
  let health: { ok?: boolean; factoryRoot?: string; workflowProtocol?: number };
  try { health = await response.json(); }
  catch { throw new Error("Another or outdated service occupies the factory port. It was not stopped or replaced."); }
  const normalize = (value: string) => process.platform === "win32" ? path.resolve(value).toLowerCase() : path.resolve(value);
  if (!response.ok || !health.ok || typeof health.factoryRoot !== "string" || normalize(health.factoryRoot) !== normalize(root)) {
    throw new Error("Another checkout or an older factory occupies this port. Restart this repository's factory once to enable the picker. Nothing was stopped.");
  }
  if (health.workflowProtocol !== workflowProtocol) {
    throw new Error("This factory is outdated for the CLI workflow. Stop any managed application and restart this repository's factory, then run devr again. Nothing was stopped or replaced.");
  }
  return true;
}
export async function ensureFactory(base: string, options: {
  run?: (command: WaveCommand) => Promise<void>; probe?: () => Promise<boolean>;
  timeoutMs?: number; pollMs?: number; print?: (message: string) => void;
} = {}) {
  base = localBase(base);
  const probe = options.probe ?? (() => probeFactory(base));
  if (await probe()) return;
  options.print?.("Starting the factory in its own Wave terminal...");
  const server = waveProcess(process.execPath, [
    fileURLToPath(import.meta.resolve("tsx/cli")), path.join(factoryRoot, "server", "index.ts"),
    "--port", new URL(base).port || "80",
  ]);
  await (options.run ?? runWaveCommand)({
    command: waveCommand(),
    args: ["run", "--cwd", factoryRoot, "--", server.command, ...server.args],
  });
  const deadline = Date.now() + (options.timeoutMs ?? 45000);
  while (Date.now() < deadline) {
    if (await probe()) return;
    await delay(options.pollMs ?? 250);
  }
  throw new Error("Factory startup timed out. Inspect its Wave terminal; it was left open, not replaced by another process.");
}

const display = (value: string) => value.replace(/[\u0000-\u001f\u007f-\u009f]/g, " ");
export async function runPicker(base = "http://127.0.0.1:4310", options: {
  ask?: (prompt: string) => Promise<string>; print?: (message: string) => void;
  input?: NodeJS.ReadableStream; output?: NodeJS.WritableStream;
  ensure?: () => Promise<void>; open?: (session: SessionView) => Promise<void>; replaceBlockId?: string; reuseTerminal?: boolean;
} = {}) {
  base = localBase(base);
  if (!options.ask && !options.input && !process.env.WAVETERM_BLOCKID) throw new Error("Run devr inside a Wave PowerShell terminal, or npm run wave in a Wave terminal.");
  const print = options.print ?? console.log;
  const terminal = options.ask ? undefined : createInterface({ input: options.input ?? process.stdin, output: options.output ?? process.stdout });
  let closed = false;
  let handedOff = false;
  terminal?.on("close", () => { closed = true; });
  const ask = options.ask ?? ((prompt: string) => terminal!.question(prompt));
  const open = options.open ?? ((session: SessionView) => openWorkspace(session, base, {
    autoResume: true, replaceBlockId: options.replaceBlockId, reuseTerminal: options.reuseTerminal,
  }));
  const opened = new Set<string>();
  try {
    await (options.ensure ?? (() => ensureFactory(base, { print })))();
    print("\nFACTORY SESSIONS\nChoose a saved engagement or create a new one. No session IDs needed.");
    print(options.reuseTerminal
      ? "Select a session: this terminal becomes Copilot, with the factory panel alongside.\n"
      : options.replaceBlockId
      ? "Select a session: this picker becomes its factory panel, with Copilot alongside.\n"
      : "This terminal picker stays open when terminal handoff is disabled.\n");
    while (!closed) {
      try {
        const sessions = (await factoryGet<FactorySession[]>(base, "")).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        if (!sessions.length) print("No saved sessions yet.");
        sessions.forEach((session, index) => print(`${index + 1}. ${display(session.title)} | ${stageNames[session.stage]} | Cycle ${session.cycles.at(-1)?.number ?? 1}${opened.has(session.id) ? " | opened here" : ""}`));
        print("\nN = new session    R = refresh    Q = close picker (workspaces stay open)");
        const choice = (await ask("Session: ")).trim();
        if (choice.toLowerCase() === "q") return;
        if (choice.toLowerCase() === "r") continue;
        let session: SessionView;
        if (choice.toLowerCase() === "n") {
          const title = (await ask("New session title (blank cancels): ")).trim();
          if (!title) continue;
          if (title.length > 160) { print("Use a title of 160 characters or fewer."); continue; }
          const response = await fetch(`${base}/api/sessions`, { method: "POST",
            headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title }),
            signal: AbortSignal.timeout(10000), redirect: "error" });
          const result = await response.json();
          if (!response.ok) throw new Error(result.error ?? `Factory returned ${response.status}`);
          session = result;
        } else {
          const index = /^\d+$/.test(choice) ? Number(choice) - 1 : -1;
          const selected = sessions[index];
          if (!selected) { print("Choose a listed session number, N, R or Q."); continue; }
          session = await factoryGet<SessionView>(base, `/${selected.id}`);
        }
        if (opened.has(session.id) && (await ask("This workspace was already opened here. Open additional panes? [y/N]: ")).trim().toLowerCase() !== "y") continue;
        if (options.reuseTerminal) {
          handedOff = true;
          // Release the console reader and raw mode before Copilot inherits stdin.
          terminal?.close();
        }
        await open(session);
        if (options.replaceBlockId || options.reuseTerminal) return;
        opened.add(session.id);
        print(`\nOpened ${display(session.title)}: session panel and Copilot conversation.`);
        print("Copilot resumes its saved conversation, or creates one on first use. Your project is not executed.\n");
      } catch (error) {
        if (handedOff) throw error;
        if (closed) return;
        print(`Could not open workspace: ${error instanceof Error ? error.message : String(error)}`);
        if ((await ask("Press Enter to retry, or Q to close the picker: ")).trim().toLowerCase() === "q") return;
      }
    }
  } finally { terminal?.close(); }
}
async function main() {
  const { values } = parseArgs({ options: {
    url: { type: "string", default: "http://127.0.0.1:4310" },
    "replace-launcher": { type: "boolean" },
    "reuse-terminal": { type: "boolean" },
  } });
  if (values["replace-launcher"] && !process.env.WAVETERM_BLOCKID) throw new Error("The temporary picker must run inside a Wave widget.");
  await runPicker(values.url, {
    replaceBlockId: values["replace-launcher"] ? process.env.WAVETERM_BLOCKID : undefined,
    reuseTerminal: values["reuse-terminal"] ?? !values["replace-launcher"],
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error: unknown) => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
}
