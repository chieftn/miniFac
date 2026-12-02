import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createConnection } from "node:net";
import { createInterface } from "node:readline";
import { randomUUID } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

export type WavePane = { side: "left"; url: string } | { side: "right"; directory: string };
type LayoutResult = { blockId: string; focusRestored: boolean };
export class WavePaneCreationUncertainError extends Error {
  constructor() {
    super("Wave pane creation could not be confirmed. Check Wave before reopening; automatic retry is disabled to avoid duplicate panes.");
  }
}
type LayoutRequest = { create: {
  tabid: string; targetblockid: string; targetaction: "splitleft" | "splitright";
  focused: false; blockdef: { meta: Record<string, string> };
}; focus: { blockid: string; tabid: string } };
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const execute = promisify(execFile);
type Execute = (command: string, args: string[], options: {
  env: NodeJS.ProcessEnv; timeout: number; windowsHide: boolean; signal?: AbortSignal; maxBuffer?: number;
}) => Promise<{ stdout: string | Buffer }>;

export function waveLayoutCommand(pane: WavePane) {
  return { command: process.execPath, args: [
    fileURLToPath(import.meta.resolve("tsx/cli")), fileURLToPath(import.meta.url), "--pane", JSON.stringify(pane),
  ] };
}

function waveContext(env: NodeJS.ProcessEnv) {
  const blockid = env.WAVETERM_BLOCKID;
  const tabid = env.WAVETERM_TABID;
  const token = env.WAVETERM_JWT;
  if (!blockid || !uuid.test(blockid) || !tabid || !uuid.test(tabid) || !token) {
    throw new Error("Automatic layout requires an initialized Wave terminal. Run miniFac inside Wave.");
  }
  let claims: { sock?: string; blockid?: string; procroute?: boolean; conn?: string };
  try { claims = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8")); }
  catch { throw new Error("Wave terminal authentication context is invalid."); }
  // Decode only the endpoint; Wave verifies the token during authentication.
  if (!claims || claims.blockid !== blockid || claims.procroute !== true || claims.conn || typeof claims.sock !== "string") {
    throw new Error("Automatic layout requires this local Wave terminal's authentication context.");
  }
  const socket = claims.sock.startsWith("~/") || claims.sock.startsWith("~\\")
    ? path.join(os.homedir(), claims.sock.slice(2)) : claims.sock;
  if (!path.isAbsolute(socket)) throw new Error("Wave RPC socket must be a local absolute path.");
  return { blockid, tabid, token, socket };
}

async function unixRequest(socketPath: string, token: string, request: LayoutRequest, signal?: AbortSignal): Promise<LayoutResult> {
  const socket = createConnection({ path: socketPath, signal });
  socket.setTimeout(5000, () => socket.destroy(new Error("Wave RPC timed out.")));
  const lines = createInterface({ input: socket, crlfDelay: Infinity });
  const iterator = lines[Symbol.asyncIterator]();
  const transportFailure = new Promise<never>((_, reject) => socket.on("error", reject));
  void transportFailure.catch(() => {});
  let creating = false;
  async function rpc(command: string, data: unknown, route = ""): Promise<any> {
    const reqid = randomUUID();
    socket.write(`${JSON.stringify({ command, data, route, reqid, timeout: 5000 })}\n`);
    while (true) {
      const line = await Promise.race([iterator.next(), transportFailure]);
      if (line.done) throw new Error("Wave RPC disconnected.");
      const message = JSON.parse(line.value);
      if (message.resid !== reqid) continue;
      if (message.error) throw new Error(`Wave ${command} request failed.`);
      if (message.data !== undefined || !message.cont) return message.data;
    }
  }
  try {
    await rpc("authenticate", token, "$control");
    creating = true;
    const reference = await rpc("createblock", request.create);
    if (typeof reference !== "string" || !reference.startsWith("block:") || !uuid.test(reference.slice(6))) {
      throw new Error("Wave returned an invalid pane reference.");
    }
    let focusRestored = true;
    try { await rpc("setblockfocus", request.focus.blockid, `tab:${request.focus.tabid}`); }
    catch { focusRestored = false; }
    return { blockId: reference.slice(6), focusRestored };
  } catch {
    if (creating) throw new WavePaneCreationUncertainError();
    throw new Error("Automatic Wave layout failed. No fallback placement was attempted.");
  } finally { lines.close(); socket.destroy(); }
}

export function createWaveLayout(options: {
  wshCommand: string; env?: NodeJS.ProcessEnv; platform?: NodeJS.Platform;
  execute?: Execute;
}) {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const run = options.execute ?? execute;
  let checked: Promise<void> | undefined;
  return async (pane: WavePane, signal?: AbortSignal): Promise<LayoutResult> => {
    if (pane.side === "left") {
      const url = new URL(pane.url);
      if (url.protocol !== "http:" || !["localhost", "127.0.0.1"].includes(url.hostname) || url.username || url.password) {
        throw new Error("Wave factory pane must use a loopback HTTP URL.");
      }
    } else if (pane.side !== "right" || !path.isAbsolute(pane.directory)) {
      throw new Error("Wave project pane requires an absolute directory path.");
    }
    const context = waveContext(env);
    checked ??= (async () => {
      const { stdout } = await run(options.wshCommand, ["version"], { env, timeout: 5000, windowsHide: true });
      if (String(stdout).trim() !== "wsh v0.14.5") {
        throw new Error("Automatic layout is verified for Wave 0.14.5 only; no panes were created.");
      }
    })();
    await checked;
    const request: LayoutRequest = {
      create: {
        tabid: context.tabid, targetblockid: context.blockid,
        targetaction: pane.side === "left" ? "splitleft" : "splitright", focused: false,
        blockdef: { meta: pane.side === "left"
          ? { view: "web", url: pane.url }
          : { view: "preview", file: pane.directory } },
      },
      focus: { blockid: context.blockid, tabid: context.tabid },
    };
    if (platform !== "win32") return unixRequest(context.socket, context.token, request, signal);
    try {
      const { stdout } = await run("pwsh.exe", [
        "-NoLogo", "-NoProfile", "-File", fileURLToPath(new URL("./wave-layout.ps1", import.meta.url)),
        "-RequestBase64", Buffer.from(JSON.stringify(request)).toString("base64"),
      ], { env, signal, timeout: 20000, maxBuffer: 64000, windowsHide: true });
      const result = JSON.parse(String(stdout)) as LayoutResult;
      if (!uuid.test(result.blockId) || typeof result.focusRestored !== "boolean") throw new Error("Invalid layout result.");
      return result;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") throw new Error("Automatic Wave layout on Windows requires PowerShell 7 (pwsh.exe).");
      const stage = String((error as { stderr?: unknown }).stderr).match(/Automatic Wave layout failed during (socket connection|authentication|pane creation)\./)?.[1];
      // A killed helper may already have created the pane before losing its reply.
      if ((error as { code?: unknown }).code !== 1 || stage === "pane creation") {
        throw new WavePaneCreationUncertainError();
      }
      throw new Error(`Automatic Wave layout failed${stage ? ` during ${stage}` : ""}. No fallback placement was attempted.`);
    }
  };
}

async function main() {
  const { values } = parseArgs({ options: { pane: { type: "string" } } });
  if (!values.pane) throw new Error("A Wave pane request is required.");
  const { waveCommand } = await import("./wave.js");
  const result = await createWaveLayout({ wshCommand: waveCommand() })(JSON.parse(values.pane));
  if (!result.focusRestored) console.error("Pane opened, but Wave could not return focus to Copilot.");
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error: unknown) => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
}
