import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { ensureFactory, probeFactory, runPicker } from "../scripts/wave-picker.js";
import { factoryRoot, openWorkspace, savedConversationId, waveProcess, type WaveCommand } from "../scripts/wave.js";
import { factoryWidget, installWidget } from "../scripts/install-wave.js";
import type { SessionView } from "../shared/sessions.js";

async function temporary(t: TestContext) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "devr-wave-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}
async function api(t: TestContext) {
  const sessions: SessionView[] = [];
  let health: unknown = { ok: true, factoryRoot };
  const server = createServer(async (request, response) => {
    response.setHeader("Content-Type", "application/json");
    const url = new URL(request.url!, "http://localhost");
    if (url.pathname === "/api/health") { response.end(JSON.stringify(health)); return; }
    if (request.method === "POST") {
      let data = "";
      for await (const part of request) data += part;
      const { title } = JSON.parse(data);
      sessions.push(session(title));
      response.end(JSON.stringify(sessions.at(-1))); return;
    }
    if (url.pathname === "/api/sessions") { response.end(JSON.stringify(sessions)); return; }
    if (url.pathname.endsWith("/context")) { response.end(JSON.stringify({ content: "Fixture session context" })); return; }
    const selected = sessions.find((item) => url.pathname.endsWith(`/${item.id}`));
    response.statusCode = selected ? 200 : 404;
    response.end(JSON.stringify(selected ?? { error: "Session not found" }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return { sessions, base: `http://127.0.0.1:${address.port}`, health: (value: unknown) => { health = value; } };
}
function session(title: string, updatedAt = "2026-01-01T00:00:00.000Z"): SessionView {
  return {
    id: randomUUID(), title, notes: "", model: "", stage: "consultation", createdAt: updatedAt, updatedAt,
    revisions: [], cycles: [{ number: 1, startedAt: updatedAt, objective: title, runIds: [] }],
    messages: [], improvements: [], guidance: [], application: { status: "stopped", output: "" },
  };
}
function commandText(args: string[]) {
  const encoded = args.indexOf("-EncodedCommand");
  return encoded < 0 ? args.join(" ") : Buffer.from(args[encoded + 1], "base64").toString("utf16le");
}
const widgetScript = (meta: ReturnType<typeof factoryWidget>["blockdef"]["meta"]) =>
  "cmd:initscript.pwsh" in meta ? meta["cmd:initscript.pwsh"] : meta["cmd:initscript.sh"];
test("startup reuses its own ready factory or starts exactly one Wave-owned service and waits for readiness", async () => {
  const commands: WaveCommand[] = [];
  const run = async (command: WaveCommand) => { commands.push(command); };
  await ensureFactory("http://127.0.0.1:4311", { run, probe: async () => true });
  assert.equal(commands.length, 0);
  let probes = 0;
  await ensureFactory("http://127.0.0.1:4311", { run, probe: async () => ++probes >= 4, pollMs: 1 });
  assert.equal(commands.length, 1);
  assert.doesNotMatch(commands[0].args[4], /\s/, "Wave rejects whitespace in a direct command, even in an absolute executable path");
  assert.ok(commandText(commands[0].args).includes(path.join(factoryRoot, "server", "index.ts")));
  assert.ok(commandText(commands[0].args).includes(process.execPath));
  assert.ok(commandText(commands[0].args).includes("4311"));
  assert.equal(probes, 4);
  await assert.rejects(ensureFactory("http://127.0.0.1:4311", { run, probe: async () => false, timeoutMs: 5, pollMs: 1 }), /timed out/);
  assert.equal(commands.length, 2, "readiness failure must not spawn endless duplicate services");
});
test("startup refuses unrelated or outdated listeners and never replaces an occupied port", async (t) => {
  const f = await api(t);
  assert.equal(await probeFactory(f.base), true);
  f.health({ ok: true, factoryRoot: path.join(factoryRoot, "another-checkout") });
  let starts = 0;
  await assert.rejects(ensureFactory(f.base, { run: async () => { starts++; } }), /Another checkout/);
  f.health({ ok: true });
  await assert.rejects(ensureFactory(f.base, { run: async () => { starts++; } }), /older factory/);
  assert.equal(starts, 0);
  await assert.rejects(ensureFactory("https://example.com", { run: async () => { starts++; } }), /loopback/);
});
test("session picker selects by name/number, creates sessions and guards duplicate workspace launches", async (t) => {
  const f = await api(t);
  f.sessions.push(session("Older engagement"), session("Latest engagement", "2026-11-30T00:00:00.000Z"));
  const output: string[] = [];
  const answers = ["invalid", "0", "999", "1", "1", "n", "n", "   ", "n", "New engagement", "r", "q"];
  const opened: string[] = [];
  let ensured = 0;
  await runPicker(f.base, {
    ensure: async () => { ensured++; },
    print: (value) => output.push(value),
    ask: async () => { assert.ok(answers.length, "picker must finish the supplied interactions"); return answers.shift()!; },
    open: async (view) => { opened.push(view.title); },
  });
  assert.equal(ensured, 1);
  assert.deepEqual(opened, ["Latest engagement", "New engagement"]);
  assert.equal(f.sessions.length, 3);
  assert.ok(output.some((line) => line.startsWith("1. Latest engagement")));
  assert.ok(output.some((line) => line.includes("Choose a listed session")));
  assert.equal(answers.length, 0);
});
test("picker reports failed launches and allows retry without creating another engagement", async (t) => {
  const f = await api(t);
  f.sessions.push(session("Saved engagement"));
  const answers = ["1", "", "1", "q"];
  const output: string[] = [];
  let attempts = 0;
  await runPicker(f.base, {
    ensure: async () => {}, print: (line) => output.push(line),
    ask: async () => { assert.ok(answers.length); return answers.shift()!; },
    open: async () => { if (++attempts === 1) throw new Error("Wave could not create the CLI block"); },
  });
  assert.equal(attempts, 2);
  assert.equal(f.sessions.length, 1);
  assert.ok(output.some((line) => line.includes("Wave could not create")));
});
test("automatic workspace opening migrates a saved named conversation and uses a stable ID on first use", async (t) => {
  const root = await temporary(t);
  const f = await api(t);
  const view = session("Saved project");
  view.projectPath = path.join(root, "project with spaces");
  f.sessions.push(view);
  const home = path.join(root, "copilot-home");
  assert.equal(await savedConversationId(view.id, home), view.id);
  const oldId = randomUUID();
  const newerId = randomUUID();
  for (const [id, at] of [[oldId, "2026-01-01"], [newerId, "2026-11-30"]]) {
    const directory = path.join(home, "session-state", id);
    await mkdir(directory, { recursive: true });
    await writeFile(path.join(directory, "workspace.yaml"), `name: "devr-${view.id}"\nupdated_at: ${at}\n`);
  }
  assert.equal(await savedConversationId(view.id, home), newerId);
  const commands: WaveCommand[] = [];
  await openWorkspace(view, f.base, {
    autoResume: true, stateRoot: path.join(root, "state"), copilotHome: home,
    run: async (command) => { commands.push(command); },
  });
  assert.equal(commands.length, 3);
  const copilot = commands[1];
  assert.equal(copilot.args[copilot.args.indexOf("--session-id") + 1], newerId);
  assert.equal(copilot.args.includes("--name"), false, "Copilot rejects renaming an existing session during --session-id resume");
  assert.equal(copilot.args[copilot.args.indexOf("--cwd") + 1], view.projectPath);
  const config = JSON.parse(await readFile(path.join(root, "state", "session-mcp", `${view.id}.json`), "utf8"));
  assert.ok(config.mcpServers["devr-factory"].args.includes(view.id));
  assert.ok(config.mcpServers["devr-factory"].args.includes(f.base));
  const fixed = path.join(home, "session-state", view.id);
  await mkdir(fixed);
  await writeFile(path.join(fixed, "workspace.yaml"), "name: Stable conversation\n");
  assert.equal(await savedConversationId(view.id, home), view.id);
  const fresh = session("New project");
  f.sessions.push(fresh);
  commands.length = 0;
  await openWorkspace(fresh, f.base, { autoResume: true, stateRoot: path.join(root, "state"), copilotHome: home,
    run: async (command) => { commands.push(command); } });
  assert.equal(commands[1].args[commands[1].args.indexOf("--session-id") + 1], fresh.id);
  assert.equal(commands[1].args[commands[1].args.indexOf("--cwd") + 1], factoryRoot);
});
test("widget installation preserves other configuration, backs it up and restores the picker on Wave startup", async (t) => {
  const root = await temporary(t);
  const directory = path.join(root, "wave-config");
  await mkdir(directory);
  const file = path.join(directory, "widgets.json");
  const original = JSON.stringify({ custom: { label: "Existing", blockdef: { meta: { view: "web", url: "http://localhost" } } } });
  await writeFile(file, original);
  await installWidget(directory);
  const installed = JSON.parse(await readFile(file, "utf8"));
  assert.deepEqual(installed.custom, JSON.parse(original).custom);
  assert.equal(await readFile(`${file}.devr-backup`, "utf8"), original);
  const meta = installed["devr-factory-sessions"].blockdef.meta;
  assert.equal(meta["cmd:runonstart"], true);
  assert.equal(meta["cmd:closeonexit"], false);
  assert.equal(meta.controller, "shell", "raw command blocks skip Wave's token exchange and environment initialization");
  assert.ok(widgetScript(meta).includes(path.join(factoryRoot, "scripts", "wave-picker.ts")));
  await installWidget(directory, "http://127.0.0.1:4311");
  assert.equal(await readFile(`${file}.devr-backup`, "utf8"), original);
  assert.ok(widgetScript(JSON.parse(await readFile(file, "utf8"))["devr-factory-sessions"].blockdef.meta).includes("http://127.0.0.1:4311"));
  await writeFile(file, JSON.stringify({ "devr-factory-sessions": { label: "Unrelated widget" } }));
  const unrelated = await readFile(file, "utf8");
  await assert.rejects(installWidget(directory), /not overwritten/);
  assert.equal(await readFile(file, "utf8"), unrelated);
  await writeFile(file, "{ invalid JSON");
  await assert.rejects(installWidget(directory));
  assert.equal(await readFile(file, "utf8"), "{ invalid JSON");
  assert.throws(() => factoryWidget("http://untrusted.example"), /loopback/);
});
test("the shell-init command lists sessions after Wave context is initialized, without launching a model", async (t) => {
  const f = await api(t);
  f.sessions.push(session("Visible saved session"));
  const meta = factoryWidget(f.base).blockdef.meta;
  assert.equal(meta.controller, "shell");
  const command = "term:localshellpath" in meta ? meta["term:localshellpath"] : "/bin/bash";
  const args = process.platform === "win32"
    ? ["-NoLogo", "-NoProfile", "-EncodedCommand", Buffer.from(widgetScript(meta), "utf16le").toString("base64")]
    : ["-c", widgetScript(meta)];
  const child = spawn(command, args, {
    cwd: meta["cmd:cwd"], env: { ...process.env, WAVETERM_BLOCKID: randomUUID() },
    stdio: ["pipe", "pipe", "pipe"], timeout: 15000,
  });
  let output = "";
  let errors = "";
  let answered = false;
  child.stdout.on("data", (chunk) => {
    output += chunk;
    if (!answered && output.includes("Session: ")) { answered = true; child.stdin.write("q\n"); }
  });
  child.stderr.on("data", (chunk) => { errors += chunk; });
  const code = await new Promise<number | null>((resolve, reject) => {
    child.once("error", reject); child.once("close", resolve);
  });
  assert.equal(code, 0, `Generated widget failed:\n${output}\n${errors}`);
  assert.equal(answered, true);
  assert.match(output, /1\. Visible saved session/);
});
test("Wave process wrapping preserves Windows paths, apostrophes and literal arguments", () => {
  const command = "C:\\Program Files\\nodejs\\node.exe";
  const args = ["C:\\repo's files\\picker.ts", "--url", "http://127.0.0.1:4310"];
  const launch = waveProcess(command, args, "win32");
  assert.equal(launch.command, "powershell.exe");
  assert.match(commandText(launch.args), /'C:\\repo''s files\\picker.ts'/);
  assert.match(commandText(launch.args), /; exit \$LASTEXITCODE$/);
  assert.deepEqual(waveProcess("/opt/my tools/node", args, "linux"), { command: "env", args: ["/opt/my tools/node", ...args] });
  assert.deepEqual(waveProcess("copilot", args, "win32"), { command: "copilot", args });
});
