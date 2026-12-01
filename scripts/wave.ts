import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import type { SessionView } from "../shared/sessions.js";

type WaveCommand = { command: string; args: string[] };
export function wavePlan(session: SessionView, base: string, resume = false): WaveCommand[] {
  const command = process.platform === "win32" ? "wsh.exe" : "wsh";
  const shell = process.platform === "win32" ? "powershell.exe" : process.env.SHELL || "bash";
  return [
    { command, args: ["web", "open", `${base}/sessions?session=${encodeURIComponent(session.id)}`] },
    { command, args: ["run", "--cwd", session.projectPath ?? process.cwd(), "--", "copilot", resume ? "--resume" : "--name", `devr-${session.id}`] },
    { command, args: ["run", "--cwd", session.projectPath ?? process.cwd(), "--", shell, ...(process.platform === "win32" ? ["-NoExit"] : [])] },
  ];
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
  if (!values.session || !/^[a-f0-9-]{36}$/.test(values.session)) throw new Error("Usage: npm run wave -- --session <session-id> [--print | --context] [--url <loopback-url>]");
  const base = localBase(values.url!);
  async function get<T>(suffix: string): Promise<T> {
    const response = await fetch(`${base}/api/sessions/${values.session}${suffix}`, { signal: AbortSignal.timeout(10000) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error ?? `Factory returned ${response.status}`);
    return result;
  }
  const session = await get<SessionView>("");
  const context = await get<{ content: string }>("/context");
  if (values.context) { console.log(context.content); return; }
  const commands = wavePlan(session, base, values.resume);
  if (values.print) { console.log(JSON.stringify(commands, null, 2)); return; }
  const directory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", ".devr", "session-context");
  await mkdir(directory, { recursive: true });
  const contextFile = path.join(directory, `${session.id}.txt`);
  await writeFile(contextFile, context.content, "utf8");
  for (const { command, args } of commands) {
    await new Promise<void>((resolve, reject) => {
      const child = spawn(command, args, { stdio: "inherit", shell: false });
      child.once("error", (error) => reject(new Error(`Run this launcher inside a Wave terminal with wsh available: ${error.message}`)));
      child.once("close", (code) => code === 0 ? resolve() : reject(new Error(`Wave command exited with ${code}. Some blocks may already be open.`)));
    });
  }
  console.log(`Session context: ${contextFile}`);
  console.log("Ask Copilot to read this context file. It is a point-in-time handoff, not automatic conversation synchronization.");
  console.log(`Refresh live context from the factory directory: npm run wave -- --session ${session.id} --context`);
  console.log("Arrange the three Wave blocks as desired. Re-running opens additional blocks, not duplicate factory sessions.");
  if (!session.projectPath) console.log("No project exists yet. The initial shell uses the factory directory; reopen the workspace after buildout to open project-local shells.");
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error: unknown) => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
}
