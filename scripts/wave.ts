import { spawn } from "node:child_process";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import type { SessionView } from "../shared/sessions.js";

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
export function wavePlan(session: SessionView, base: string, resume = false, options: { conversationId?: string; stateRoot?: string } = {}): WaveCommand[] {
  const command = waveCommand();
  const shell = process.platform === "win32" ? "powershell.exe" : process.env.SHELL || "bash";
  return [
    { command, args: ["web", "open", `${base}/sessions?session=${encodeURIComponent(session.id)}`] },
    { command, args: ["run", "--cwd", session.projectPath ?? factoryRoot, "--", "copilot",
      ...(options.conversationId ? ["--session-id", options.conversationId] : [resume ? "--resume" : "--name", `devr-${session.id}`]),
      "--additional-mcp-config", `@${factoryMcpPath(session.id, options.stateRoot)}`] },
    { command, args: ["run", "--cwd", session.projectPath ?? factoryRoot, "--", shell, ...(process.platform === "win32" ? ["-NoExit"] : [])] },
  ];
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
export async function runWaveCommand({ command, args }: WaveCommand) {
  await new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, { stdio: "inherit", shell: false });
    child.once("error", (error) => reject(new Error(`Run this launcher inside a Wave terminal with wsh available: ${error.message}`)));
    child.once("close", (code) => code === 0 ? resolve() : reject(new Error(`Wave command exited with ${code}. Some blocks may already be open.`)));
  });
}
export async function factoryGet<T>(base: string, suffix: string): Promise<T> {
  const response = await fetch(`${localBase(base)}/api/sessions${suffix}`, { signal: AbortSignal.timeout(10000), redirect: "error" });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? `Factory returned ${response.status}`);
  return result;
}
export async function openWorkspace(session: SessionView, base: string, options: {
  resume?: boolean; autoResume?: boolean; stateRoot?: string; copilotHome?: string;
  run?: (command: WaveCommand) => Promise<void>;
} = {}) {
  const context = await factoryGet<{ content: string }>(base, `/${session.id}/context`);
  const stateRoot = options.stateRoot ?? path.join(factoryRoot, ".devr");
  const directory = path.join(stateRoot, "session-context");
  const configFile = factoryMcpPath(session.id, stateRoot);
  await mkdir(directory, { recursive: true });
  await writeFile(path.join(directory, `${session.id}.txt`), context.content, "utf8");
  await mkdir(path.dirname(configFile), { recursive: true });
  await writeFile(configFile, JSON.stringify(factoryMcpConfig(session.id, base), null, 2), "utf8");
  const conversationId = options.autoResume ? await savedConversationId(session.id, options.copilotHome) : undefined;
  for (const command of wavePlan(session, localBase(base), options.resume, { conversationId, stateRoot })) {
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
    await runPicker(base);
    return;
  }
  factoryMcpPath(values.session);
  const session = await factoryGet<SessionView>(base, `/${values.session}`);
  if (values.context) { console.log((await factoryGet<{ content: string }>(base, `/${values.session}/context`)).content); return; }
  const commands = wavePlan(session, base, values.resume);
  if (values.print) { console.log(JSON.stringify(commands, null, 2)); return; }
  await openWorkspace(session, base, { resume: values.resume });
  console.log(`Session context: ${path.join(factoryRoot, ".devr", "session-context", `${session.id}.txt`)}`);
  console.log("Copilot is configured with live factory tools. Say: Connect to my factory session and guide me through consultation.");
  console.log("The Wave panel shows tool-reported discussion, published drafts and requests awaiting your explicit confirmation.");
  console.log("The context file remains an optional fallback, not the live connection.");
  console.log(`Refresh live context from the factory directory: npm run wave -- --session ${session.id} --context`);
  console.log("Arrange the three Wave blocks as desired. Re-running opens additional blocks, not duplicate factory sessions.");
  if (!session.projectPath) console.log("No project exists yet. The initial shell uses the factory directory; reopen the workspace after buildout to open project-local shells.");
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error: unknown) => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
}
