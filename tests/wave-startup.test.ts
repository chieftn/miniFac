import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { PassThrough } from "node:stream";
import { pathToFileURL } from "node:url";
import { ensureFactory, probeFactory, runPicker } from "../scripts/wave-picker.js";
import { factoryRoot, openWorkspace, savedConversationId, terminalCopilot, wavePlan, waveProcess, type WaveCommand } from "../scripts/wave.js";
import { watchProjectFolder } from "../scripts/wave-project.js";
import type { WavePane } from "../scripts/wave-layout.js";
import type { SessionView } from "../shared/sessions.js";
import { workflowProtocol } from "../shared/workflow.js";

async function temporary(t: TestContext) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "devr-wave-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}
async function api(t: TestContext) {
  const sessions: SessionView[] = [];
  let health: unknown = { ok: true, factoryRoot, workflowProtocol };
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
function layoutPane(command: WaveCommand): WavePane | undefined {
  const index = command.args.indexOf("--pane");
  return index < 0 ? undefined : JSON.parse(command.args[index + 1]);
}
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
  f.health({ ok: true, factoryRoot });
  await assert.rejects(ensureFactory(f.base, { run: async () => { starts++; } }), /outdated for the CLI workflow/);
  assert.equal(starts, 0);
  await assert.rejects(ensureFactory("https://example.com", { run: async () => { starts++; } }), /loopback/);
});
test("session picker validates a selection and hands over exactly once", async (t) => {
  const f = await api(t);
  f.sessions.push(session("Older engagement"), session("Latest engagement", "2026-11-30T00:00:00.000Z"));
  const output: string[] = [];
  const answers = ["invalid", "0", "999", "1"];
  const opened: string[] = [];
  let ensured = 0;
  await runPicker(f.base, {
    ensure: async () => { ensured++; },
    print: (value) => output.push(value),
    ask: async () => { assert.ok(answers.length, "picker must finish the supplied interactions"); return answers.shift()!; },
    open: async (view) => { opened.push(view.title); },
  });
  assert.equal(ensured, 1);
  assert.deepEqual(opened, ["Latest engagement"]);
  assert.equal(f.sessions.length, 2);
  assert.ok(output.some((line) => line.startsWith("1. Latest engagement")));
  assert.ok(output.some((line) => line.includes("Choose a listed session")));
  assert.equal(answers.length, 0);
});
test("picker can cancel a new-session title and then create a named engagement", async (t) => {
  const f = await api(t);
  f.sessions.push(session("Saved engagement"));
  const answers = ["n", "", "n", "New engagement"];
  const opened: string[] = [];
  await runPicker(f.base, {
    ensure: async () => {}, print: () => {},
    ask: async () => { assert.ok(answers.length); return answers.shift()!; },
    open: async (view) => { opened.push(view.title); },
  });
  assert.deepEqual(opened, ["New engagement"]);
  assert.equal(f.sessions.length, 2);
  assert.equal(answers.length, 0);
});
test("the native picker hands over its terminal without another prompt after Copilot exits", async (t) => {
  const f = await api(t);
  f.sessions.push(session("Saved engagement"));
  const answers = ["1"];
  let opened = 0;
  await runPicker(f.base, {
    ensure: async () => {}, print: () => {},
    ask: async () => { assert.ok(answers.length); return answers.shift()!; },
    open: async () => { opened++; },
  });
  assert.equal(opened, 1);
  assert.equal(answers.length, 0);
});
test("the picker releases its real readline input and raw mode before Copilot starts", async (t) => {
  const f = await api(t);
  f.sessions.push(session("Saved engagement"));
  const input = Object.assign(new PassThrough(), {
    isTTY: true, isRaw: false,
    setRawMode(mode: boolean) { this.isRaw = mode; return this; },
  });
  const output = Object.assign(new PassThrough(), { isTTY: true, columns: 80 });
  t.after(() => { input.destroy(); output.destroy(); });
  let answered = false;
  output.on("data", (chunk) => {
    if (!answered && chunk.toString().includes("Session: ")) {
      answered = true;
      assert.equal(input.isRaw, true);
      setImmediate(() => input.write("1\r"));
    }
  });
  let opened = false;
  await runPicker(f.base, {
    input, output, ensure: async () => {}, print: () => {},
    open: async () => {
      opened = true;
      assert.equal(input.isRaw, false, "picker must not hold console raw mode while Copilot runs");
      assert.equal(input.isPaused(), true, "picker must stop reading the shared console input");
      assert.equal(input.listenerCount("keypress"), 0, "picker must remove its keypress handler");
      await delay(5);
      assert.equal(input.isPaused(), true);
    },
  });
  assert.equal(opened, true);
});
test("a failed native handoff reports its error instead of reopening the closed input reader", async (t) => {
  const f = await api(t);
  f.sessions.push(session("Saved engagement"));
  let questions = 0;
  await assert.rejects(runPicker(f.base, {
    ensure: async () => {}, print: () => {},
    ask: async () => { questions++; return "1"; },
    open: async () => { throw new Error("Copilot unavailable"); },
  }), /Copilot unavailable/);
  assert.equal(questions, 1);
});
test("only interactive children inherit prompt input and emit terminal-control output", { timeout: 15000 }, async (t) => {
  const root = await temporary(t);
  const source = pathToFileURL(path.join(factoryRoot, "scripts", "wave.ts")).href;
  const payload = "\x1b[<35;33;18Mprompt text\r\n";
  for (const interactive of [false, true]) {
    const record = path.join(root, `stdin-${interactive}.json`);
    const childScript = `let input = ""; process.stdin.setEncoding("utf8"); process.stdin.on("data", chunk => input += chunk); process.stdin.on("end", () => { require("node:fs").writeFileSync(process.argv[1], JSON.stringify({ input })); process.stdout.write("\\x1b[6n"); }); process.stdin.resume();`;
    const fixture = path.join(root, `parent-${interactive}.mjs`);
    await writeFile(fixture, `import { runWaveCommand } from ${JSON.stringify(source)};
await runWaveCommand({ command: process.execPath, args: ["-e", ${JSON.stringify(childScript)}, ${JSON.stringify(record)}] }, { interactive: ${interactive}, timeoutMs: 5000 });\n`);
    const child = spawn(process.execPath, ["--import", "tsx", fixture], {
      cwd: factoryRoot, stdio: ["pipe", "pipe", "pipe"], timeout: 10000,
    });
    let output = "";
    let errors = "";
    child.stdout.on("data", (chunk) => { output += chunk; });
    child.stderr.on("data", (chunk) => { errors += chunk; });
    child.stdin.end(payload);
    const code = await new Promise<number | null>((resolve, reject) => {
      child.once("error", reject); child.once("close", resolve);
    });
    assert.equal(code, 0, errors);
    assert.equal(JSON.parse(await readFile(record, "utf8")).input, interactive ? payload : "");
    assert.equal(output, interactive ? "\x1b[6n" : "", "background Wave commands must not write terminal queries into Copilot's UI");
  }
});
test("native terminal opens the persisted project on launch or when it is created, once per opening", { timeout: 10000 }, async (t) => {
  const root = await temporary(t);
  const f = await api(t);
  const view = session("Saved engagement");
  f.sessions.push(view);
  const directory = path.join(root, "project with spaces");
  for (const existing of [false, true]) {
    let finish!: () => void;
    let started!: () => void;
    let explored!: () => void;
    const lifetime = new Promise<void>((resolve) => { finish = resolve; });
    const copilotStarted = new Promise<void>((resolve) => { started = resolve; });
    const explorerOpened = new Promise<void>((resolve) => { explored = resolve; });
    const commands: WaveCommand[] = [];
    const opening = openWorkspace(view, f.base, {
      autoResume: true, pollMs: 5, stateRoot: path.join(root, "state"), copilotHome: path.join(root, "copilot"),
      run: async (command) => {
        commands.push(command);
        if (command.args[0] === "setmeta" || layoutPane(command)?.side === "left") return;
        if (layoutPane(command)?.side === "right") { explored(); return; }
        started();
        await lifetime;
      },
    });
    try {
      await copilotStarted;
      if (!existing) {
        await delay(20);
        assert.equal(commands.some((command) => layoutPane(command)?.side === "right"), false, "never open the factory directory as the project");
        view.projectPath = directory;
        await delay(20);
        assert.equal(commands.some((command) => layoutPane(command)?.side === "right"), false, "wait for the actual directory, not just its path");
        await mkdir(directory);
      }
      await explorerOpened;
      await delay(20);
      assert.deepEqual(commands.map(layoutPane).filter(Boolean), [
        { side: "left", url: `${f.base}/sessions?session=${view.id}` },
        { side: "right", directory },
      ]);
      assert.equal(commands.some((command) => command.args[0] === "run"), false, "use the initialized terminal instead of creating another shell");
      const copilot = commands.find((command) => command.args[0] !== "setmeta" && !layoutPane(command))!;
      assert.ok(commandText(copilot.args).includes(view.id));
    } finally { finish(); await opening; }
  }
});
test("project explorer retries transient failures and stops watching when the CLI exits", async (t) => {
  const directory = await temporary(t);
  const warnings: string[] = [];
  const controller = new AbortController();
  let reads = 0;
  let attempts = 0;
  await watchProjectFolder({
    signal: controller.signal, pollMs: 1, warn: (message) => warnings.push(message),
    projectPath: async () => { if (++reads === 1) throw new Error("Factory restarting"); return directory; },
    open: async () => { if (++attempts === 1) throw new Error("Wave not ready"); },
  });
  assert.equal(attempts, 2);
  assert.equal(warnings.length, 1);
  const waiting = watchProjectFolder({
    signal: controller.signal, pollMs: 10000, warn: assert.fail,
    projectPath: async () => undefined, open: async () => assert.fail("no project exists"),
  });
  controller.abort();
  await waiting;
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
  for (const [id, at, brand] of [[oldId, "2026-01-01", "devr"], [newerId, "2026-11-30", "miniFac"]]) {
    const directory = path.join(home, "session-state", id);
    await mkdir(directory, { recursive: true });
    await writeFile(path.join(directory, "workspace.yaml"), `name: "${brand}-${view.id}"\nupdated_at: ${at}\n`);
    if (id === oldId) assert.equal(await savedConversationId(view.id, home), oldId, "legacy conversation remains discoverable");
  }
  assert.equal(await savedConversationId(view.id, home), newerId);
  const commands: WaveCommand[] = [];
  await openWorkspace(view, f.base, {
    autoResume: true, stateRoot: path.join(root, "state"), copilotHome: home,
    run: async (command) => { commands.push(command); },
  });
  assert.equal(commands.length, 3, "mark the original terminal, place its companion, and run Copilot without an extra project shell");
  assert.deepEqual(layoutPane(commands[1]), { side: "left", url: `${f.base}/sessions?session=${view.id}` });
  const copilot = commandText(commands[2].args);
  assert.ok(copilot.includes(newerId));
  assert.equal(copilot.includes("--name"), false, "Copilot rejects renaming an existing session during --session-id resume");
  assert.ok(copilot.includes(view.projectPath));
  const config = JSON.parse(await readFile(path.join(root, "state", "session-mcp", `${view.id}.json`), "utf8"));
  assert.ok(config.mcpServers["miniFac-factory"].args.includes(view.id));
  assert.ok(config.mcpServers["miniFac-factory"].args.includes(f.base));
  const fixed = path.join(home, "session-state", view.id);
  await mkdir(fixed);
  await writeFile(path.join(fixed, "workspace.yaml"), "name: Stable conversation\n");
  assert.equal(await savedConversationId(view.id, home), view.id);
  const fresh = session("New project");
  f.sessions.push(fresh);
  commands.length = 0;
  await openWorkspace(fresh, f.base, { autoResume: true, stateRoot: path.join(root, "state"), copilotHome: home,
    run: async (command) => { commands.push(command); } });
  assert.equal(commands.length, 3, "a session without a project must not open a fallback shell");
  assert.ok(commandText(commands[2].args).includes(fresh.id));
  assert.ok(commandText(commands[2].args).includes(factoryRoot));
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
  const terminal = terminalCopilot(["--session-id", "fixture", "--additional-mcp-config", "@C:\\repo's files\\mcp.json"], "C:\\repo's project", "win32");
  assert.match(commandText(terminal.args), /Set-Location -LiteralPath 'C:\\repo''s project'/);
  assert.match(commandText(terminal.args), /& 'copilot' '--session-id' 'fixture'/);
  assert.ok(commandText(terminal.args).includes("'@C:\\repo''s files\\mcp.json'"));
});
test("the inline Windows Copilot launcher preserves project cwd and MCP arguments through PowerShell", { skip: process.platform !== "win32" }, async (t) => {
  const root = await temporary(t);
  const directory = path.join(root, "project's files");
  await mkdir(directory);
  const fixture = path.join(root, "capture.mjs");
  await writeFile(fixture, "process.stdout.write(JSON.stringify({cwd: process.cwd(), args: process.argv.slice(2)}));\n");
  await writeFile(path.join(root, "copilot.cmd"), `@echo off\r\n"${process.execPath}" "${fixture}" %*\r\n`);
  const expected = ["--session-id", randomUUID(), "--additional-mcp-config", `@${path.join(directory, "bridge.json")}`];
  const launch = terminalCopilot(expected, directory);
  const child = spawn(launch.command, launch.args, {
    cwd: root, env: { ...process.env, PATH: `${root}${path.delimiter}${process.env.PATH ?? ""}` },
    stdio: ["ignore", "pipe", "pipe"], timeout: 15000,
  });
  let output = "";
  let errors = "";
  child.stdout.on("data", (chunk) => { output += chunk; });
  child.stderr.on("data", (chunk) => { errors += chunk; });
  const code = await new Promise<number | null>((resolve, reject) => {
    child.once("error", reject); child.once("close", resolve);
  });
  assert.equal(code, 0, errors);
  assert.deepEqual(JSON.parse(output), { cwd: directory, args: expected });
});
