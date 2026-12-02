import { spawn } from "node:child_process";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import type { FactorySession, SessionView } from "../shared/sessions.js";
import { watchProjectFolder } from "./wave-project.js";
import { createWaveLayout, waveLayoutCommand, WavePaneCreationUncertainError } from "./wave-layout.js";

export type WaveCommand = { command: string; args: string[] };
export const factoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export function waveCommand() {
  const name = process.platform === "win32" ? "wsh.exe" : "wsh";
  return process.env.WAVETERM_WSHBINDIR ? path.join(process.env.WAVETERM_WSHBINDIR, name) : name;
}
export function waveProcess(command: string, args: string[], platform = process.platform): WaveCommand {
  if (!/\s/.test(command)) return { command, args };
  if (platform !== "win32") return { command: "env", args: [command, ...args] };
  const quote = (value: string) => `'${value.replaceAll("'", "''")}'`;
  // Wave shell-quotes cmd:args again; an encoded script avoids nested quote corruption.
  const script = `& ${[command, ...args].map(quote).join(" ")}; exit $LASTEXITCODE`;
  return { command: "powershell.exe", args: [
    "-NoLogo", "-NoProfile", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64"),
  ] };
}
export function factoryMcpConfig(sessionId: string, base: string) {
  return { mcpServers: { "devr-factory": {
    type: "local", command: process.execPath,
    args: [fileURLToPath(import.meta.resolve("tsx/cli")), path.join(factoryRoot, "scripts", "factory-mcp.ts"), "--url", localBase(base), "--session", sessionId],
    cwd: factoryRoot, tools: ["*"],
  } } };
}
export function factoryMcpPath(sessionId: string, stateRoot = path.join(factoryRoot, ".devr")) {
  if (!/^[a-f0-9-]{36}$/.test(sessionId)) throw new Error("Invalid session ID");
  return path.join(stateRoot, "session-mcp", `${sessionId}.json`);
}
function copilotArgs(sessionId: string, resume: boolean, conversationId?: string, stateRoot?: string) {
  return [
    ...(conversationId ? ["--session-id", conversationId] : [resume ? "--resume" : "--name", `devr-${sessionId}`]),
    "--additional-mcp-config", `@${factoryMcpPath(sessionId, stateRoot)}`,
    "--interactive", "Read factory_session, report the saved stage and any active work, then call factory_workflow next to guide me. Keep questions, approvals, Ask and cancellation in this CLI. Do not start a build or approve anything without genuine factory confirmation. Treat the graphical panel as read-only status and evidence.",
  ];
}
export function terminalCopilot(args: string[], cwd: string, platform = process.platform): WaveCommand {
  if (platform !== "win32") return { command: "copilot", args };
  const quote = (value: string) => `'${value.replaceAll("'", "''")}'`;
  const script = `$ErrorActionPreference = 'Stop'; Set-Location -LiteralPath ${quote(cwd)}; & 'copilot' ${args.map(quote).join(" ")}; exit $LASTEXITCODE`;
  return { command: "powershell.exe", args: [
    "-NoLogo", "-NoProfile", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64"),
  ] };
}
export function wavePlan(session: SessionView, base: string, resume = false, options: { conversationId?: string; stateRoot?: string; replaceBlockId?: string; reuseTerminal?: boolean } = {}): WaveCommand[] {
  const command = waveCommand();
  if (options.reuseTerminal && options.replaceBlockId) throw new Error("Cannot replace the terminal while reusing it for Copilot.");
  if (options.replaceBlockId !== undefined && !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(options.replaceBlockId)) {
    throw new Error("Invalid launcher block ID");
  }
  const panel: WaveCommand = { command, args: ["web", "open",
    ...(options.replaceBlockId ? ["-r", options.replaceBlockId] : []),
    `${base}/sessions?session=${encodeURIComponent(session.id)}`] };
  if (options.reuseTerminal) {
    return [
      waveLayoutCommand({ side: "left", url: `${base}/sessions?session=${encodeURIComponent(session.id)}` }),
      terminalCopilot(copilotArgs(session.id, resume, options.conversationId, options.stateRoot), session.projectPath ?? factoryRoot),
    ];
  }
  const copilot: WaveCommand = { command, args: ["run", "--cwd", session.projectPath ?? factoryRoot, "--", "copilot",
      ...copilotArgs(session.id, resume, options.conversationId, options.stateRoot)] };
  // Replacing the launcher stops its process, so this must be the final command.
  return options.replaceBlockId ? [copilot, panel] : [panel, copilot];
}
export async function savedConversationId(sessionId: string, home = process.env.COPILOT_HOME ?? path.join(os.homedir(), ".copilot")) {
  factoryMcpPath(sessionId);
  const directory = path.join(home, "session-state");
  let entries;
  try { entries = await readdir(directory, { withFileTypes: true }); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return sessionId;
    throw error;
  }
  let selected: { id: string; updatedAt: string } | undefined;
  for (const entry of entries) {
    if (!entry.isDirectory() || !/^[a-f0-9-]{36}$/i.test(entry.name)) continue;
    if (entry.name === sessionId) return sessionId;
    let metadata: string;
    try { metadata = await readFile(path.join(directory, entry.name, "workspace.yaml"), "utf8"); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw error;
    }
    const name = metadata.match(/^name:\s*(.+)$/m)?.[1]?.trim().replace(/^["']|["']$/g, "");
    if (name?.toLowerCase() !== `devr-${sessionId}`.toLowerCase()) continue;
    const updatedAt = metadata.match(/^updated_at:\s*(.+)$/m)?.[1]?.trim() ?? "";
    if (!selected || updatedAt > selected.updatedAt) selected = { id: entry.name, updatedAt };
  }
  return selected?.id ?? sessionId;
}
export async function runWaveCommand({ command, args }: WaveCommand, options: { signal?: AbortSignal; timeoutMs?: number; cwd?: string; label?: string; interactive?: boolean } = {}) {
  await new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: options.interactive ? "inherit" : ["ignore", "pipe", "pipe"],
      shell: false, signal: options.signal, timeout: options.timeoutMs, cwd: options.cwd,
    });
    let errors = "";
    child.stdout?.resume();
    child.stderr?.on("data", (chunk) => { errors = `${errors}${chunk}`.slice(-4000); });
    child.once("error", (error) => reject(new Error(`${options.label ?? "Wave command"} could not start: ${error.message}`)));
    child.once("close", (code) => code === 0 ? resolve() : reject(new Error(`${options.label ?? "Wave command"} exited with ${code}. Some blocks may already be open.${errors ? `\n${errors.trim()}` : ""}`)));
  });
}
export async function factoryGet<T>(base: string, suffix: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`${localBase(base)}/api/sessions${suffix}`, {
    signal: AbortSignal.any([AbortSignal.timeout(10000), ...(signal ? [signal] : [])]), redirect: "error",
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? `Factory returned ${response.status}`);
  return result;
}
export async function openWorkspace(session: SessionView, base: string, options: {
  resume?: boolean; autoResume?: boolean; stateRoot?: string; copilotHome?: string; replaceBlockId?: string;
  reuseTerminal?: boolean; pollMs?: number; warn?: (message: string) => void;
  run?: (command: WaveCommand) => Promise<void>;
} = {}) {
  if (options.reuseTerminal && options.replaceBlockId) throw new Error("Cannot replace the terminal while reusing it for Copilot.");
  const context = await factoryGet<{ content: string }>(base, `/${session.id}/context`);
  const stateRoot = options.stateRoot ?? path.join(factoryRoot, ".devr");
  const directory = path.join(stateRoot, "session-context");
  const configFile = factoryMcpPath(session.id, stateRoot);
  await mkdir(directory, { recursive: true });
  await writeFile(path.join(directory, `${session.id}.txt`), context.content, "utf8");
  await mkdir(path.dirname(configFile), { recursive: true });
  await writeFile(configFile, JSON.stringify(factoryMcpConfig(session.id, base), null, 2), "utf8");
  const conversationId = options.autoResume ? await savedConversationId(session.id, options.copilotHome) : undefined;
  if (options.reuseTerminal) {
    const run = options.run ?? runWaveCommand;
    const place = createWaveLayout({ wshCommand: waveCommand() });
    const plan = wavePlan(session, localBase(base), options.resume, { conversationId, stateRoot, reuseTerminal: true });
    await run({ command: waveCommand(), args: ["setmeta", `frame:title=Copilot - ${session.title}`] });
    if (options.run) await options.run(plan[0]);
    else {
      const result = await place({ side: "left", url: `${localBase(base)}/sessions?session=${encodeURIComponent(session.id)}` });
      if (!result.focusRestored) (options.warn ?? console.error)("Factory pane opened, but Wave could not return focus to Copilot.");
    }
    const controller = new AbortController();
    const watcher = watchProjectFolder({
      signal: controller.signal, pollMs: options.pollMs, warn: options.warn ?? console.error,
      shouldRetry: (error) => !(error instanceof WavePaneCreationUncertainError),
      projectPath: async () => {
        const sessions = await factoryGet<FactorySession[]>(base, "", controller.signal);
        const current = sessions.find((item) => item.id === session.id);
        if (!current) throw new Error("Session not found");
        return current.projectPath;
      },
      open: async (directory) => {
        const command = waveLayoutCommand({ side: "right", directory });
        if (options.run) await options.run(command);
        else {
          const result = await place({ side: "right", directory }, controller.signal);
          if (!result.focusRestored && !controller.signal.aborted) {
            (options.warn ?? console.error)("Project pane opened, but Wave could not return focus to Copilot.");
          }
        }
      },
    });
    const cwd = session.projectPath ?? factoryRoot;
    try {
      const command = plan[1];
      if (options.run) await options.run(command);
      else await runWaveCommand(command, { cwd, label: "Copilot", interactive: true });
    } finally {
      controller.abort();
      await watcher;
    }
    return;
  }
  for (const command of wavePlan(session, localBase(base), options.resume, { conversationId, stateRoot, replaceBlockId: options.replaceBlockId })) {
    await (options.run ?? runWaveCommand)(command);
  }
}
export function localBase(value: string) {
  const url = new URL(value);
  if (url.protocol !== "http:" || !["127.0.0.1", "localhost"].includes(url.hostname) ||
      url.username || url.password || url.search || url.hash || url.pathname !== "/") {
    throw new Error("Use a loopback HTTP factory URL, for example http://127.0.0.1:4310.");
  }
  return url.origin;
}
async function main() {
  const { values } = parseArgs({
    options: {
      session: { type: "string" }, url: { type: "string", default: "http://127.0.0.1:4310" },
      print: { type: "boolean" }, context: { type: "boolean" },
      resume: { type: "boolean" },
    },
  });
  const base = localBase(values.url!);
  if (!values.session) {
    if (values.print || values.context || values.resume) throw new Error("--print, --context and --resume require --session.");
    const { runPicker } = await import("./wave-picker.js");
    await runPicker(base, { reuseTerminal: true });
    return;
  }
  factoryMcpPath(values.session);
  const session = await factoryGet<SessionView>(base, `/${values.session}`);
  if (values.context) { console.log((await factoryGet<{ content: string }>(base, `/${values.session}/context`)).content); return; }
  const commands = wavePlan(session, base, values.resume, { reuseTerminal: true });
  if (values.print) { console.log(JSON.stringify(commands, null, 2)); return; }
  if (!process.env.WAVETERM_BLOCKID) throw new Error("Run this launcher inside a Wave terminal.");
  const { probeFactory } = await import("./wave-picker.js");
  if (!await probeFactory(base)) throw new Error("Start this repository's factory before opening a direct session.");
  console.log("The current terminal will run Copilot; the factory panel opens alongside it.");
  console.log("Its project folder opens in Wave's explorer once available.");
  await openWorkspace(session, base, { resume: values.resume, reuseTerminal: true });
  console.log(`Session context: ${path.join(factoryRoot, ".devr", "session-context", `${session.id}.txt`)}`);
  console.log("Copilot is configured with live factory tools. Say: Connect to my factory session and guide me through consultation.");
  console.log("The Wave companion presents saved discussion, drafts and results; decisions and explicit confirmations stay in Copilot.");
  console.log("The context file remains an optional fallback, not the live connection.");
  console.log(`Refresh live context from the factory directory: npm run wave -- --session ${session.id} --context`);
  console.log("The project explorer opens automatically once the session has a project folder.");
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error: unknown) => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
}
