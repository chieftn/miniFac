import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { createServer } from "node:net";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import os from "node:os";
import path from "node:path";
import { createWaveLayout, WavePaneCreationUncertainError } from "../../scripts/wave-layout.js";
import { watchProjectFolder } from "../../scripts/wave-project.js";

type Packet = { command: string; reqid: string; route?: string; data?: any };
const execute = promisify(execFile);
function context(socket: string) {
  const blockid = randomUUID();
  const tabid = randomUUID();
  const token = `fixture.${Buffer.from(JSON.stringify({ sock: socket, blockid, procroute: true })).toString("base64url")}.test-only`;
  return { ...process.env, WAVETERM_BLOCKID: blockid, WAVETERM_TABID: tabid, WAVETERM_JWT: token };
}
async function root(t: TestContext) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "devr-layout-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}
async function peer(t: TestContext, options: { failAuth?: boolean; failFocus?: boolean; dropCreateResponse?: boolean } = {}) {
  const directory = await root(t);
  const socketPath = process.platform === "win32" ? `\\\\.\\pipe\\devr-layout-${randomUUID()}` : path.join(directory, "peer.sock");
  const records: Packet[] = [];
  const sockets = new Set<import("node:net").Socket>();
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.setEncoding("utf8");
    let pending = "";
    socket.on("data", (chunk) => {
      pending += chunk;
      let end: number;
      while ((end = pending.indexOf("\n")) >= 0) {
        const request = JSON.parse(pending.slice(0, end)) as Packet;
        pending = pending.slice(end + 1);
        records.push(request);
        if (request.command === "createblock" && options.dropCreateResponse) { socket.end(); continue; }
        const response: Record<string, unknown> = { resid: request.reqid };
        if (request.command === "authenticate") {
          if (options.failAuth) response.error = `rejected ${request.data}`;
          else response.data = { routeid: `proc:${randomUUID()}` };
        } else if (request.command === "createblock") response.data = `block:${randomUUID()}`;
        else if (request.command === "setblockfocus" && options.failFocus) response.error = "Focus unavailable";
        const data = `${JSON.stringify(response)}\n`;
        socket.write(data.slice(0, 7));
        socket.write(data.slice(7));
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(socketPath, resolve));
  t.after(async () => {
    for (const socket of sockets) socket.destroy();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  return { socketPath, records };
}
test("layout RPC authenticates and anchors left UI and right explorer to the existing terminal only", async (t) => {
  const p = await peer(t);
  const env = context(p.socketPath);
  let versionChecks = 0;
  const place = createWaveLayout({
    wshCommand: "fixture-wsh", env, platform: "linux",
    execute: async () => { versionChecks++; return { stdout: "wsh v0.14.5\n" }; },
  });
  const url = "http://127.0.0.1:4310/sessions?session=fixture";
  const directory = path.resolve("project's files");
  const left = await place({ side: "left", url });
  const right = await place({ side: "right", directory });
  assert.equal(left.focusRestored, true);
  assert.equal(right.focusRestored, true);
  assert.equal(versionChecks, 1);
  assert.deepEqual(p.records.map((message) => message.command), [
    "authenticate", "createblock", "setblockfocus", "authenticate", "createblock", "setblockfocus",
  ]);
  for (const message of p.records.filter((message) => message.command === "authenticate")) {
    assert.equal(message.route, "$control");
    assert.equal(message.data, env.WAVETERM_JWT);
  }
  const created = p.records.filter((message) => message.command === "createblock").map((message) => message.data);
  assert.deepEqual(created, [
    { tabid: env.WAVETERM_TABID, targetblockid: env.WAVETERM_BLOCKID, targetaction: "splitleft", focused: false, blockdef: { meta: { view: "web", url } } },
    { tabid: env.WAVETERM_TABID, targetblockid: env.WAVETERM_BLOCKID, targetaction: "splitright", focused: false, blockdef: { meta: { view: "preview", file: directory } } },
  ]);
  for (const message of p.records.filter((message) => message.command === "setblockfocus")) {
    assert.equal(message.route, `tab:${env.WAVETERM_TABID}`);
    assert.equal(message.data, env.WAVETERM_BLOCKID);
  }
});
test("unsupported versions and mismatched terminal context do not create or rearrange panes", async (t) => {
  const p = await peer(t);
  const env = context(p.socketPath);
  const pane = { side: "left" as const, url: "http://127.0.0.1:4310/sessions" };
  await assert.rejects(createWaveLayout({
    wshCommand: "fixture-wsh", env, platform: "linux", execute: async () => ({ stdout: "wsh v0.15.0\n" }),
  })(pane), /0\.14\.5 only/);
  await assert.rejects(createWaveLayout({
    wshCommand: "fixture-wsh", env: { ...env, WAVETERM_BLOCKID: randomUUID() }, platform: "linux",
    execute: async () => assert.fail("invalid context must fail before invoking tools"),
  })(pane), /authentication context/);
  assert.equal(p.records.length, 0);
});
test("authentication errors do not expose credentials, and focus failure does not duplicate a created pane", async (t) => {
  const rejected = await peer(t, { failAuth: true });
  const env = context(rejected.socketPath);
  const pane = { side: "left" as const, url: "http://127.0.0.1:4310/sessions" };
  const make = (environment: NodeJS.ProcessEnv) => createWaveLayout({
    wshCommand: "fixture-wsh", env: environment, platform: "linux", execute: async () => ({ stdout: "wsh v0.14.5" }),
  });
  await assert.rejects(make(env)(pane), (error: Error) => {
    assert.equal(error.message.includes(env.WAVETERM_JWT), false);
    return true;
  });
  assert.deepEqual(rejected.records.map((packet) => packet.command), ["authenticate"]);
  const focus = await peer(t, { failFocus: true });
  const result = await make(context(focus.socketPath))(pane);
  assert.equal(result.focusRestored, false);
  assert.equal(focus.records.filter((packet) => packet.command === "createblock").length, 1);
});
test("lost creation responses stop explorer retries, while connection failures are recoverable", async (t) => {
  const p = await peer(t, { dropCreateResponse: true });
  const place = createWaveLayout({
    wshCommand: "fixture-wsh", env: context(p.socketPath), platform: "linux",
    execute: async () => ({ stdout: "wsh v0.14.5" }),
  });
  const directory = await root(t);
  const warnings: string[] = [];
  await watchProjectFolder({
    projectPath: async () => directory, open: (directory) => place({ side: "right", directory }).then(() => {}),
    signal: AbortSignal.timeout(2000), pollMs: 1, warn: (message) => warnings.push(message),
    shouldRetry: (error) => !(error instanceof WavePaneCreationUncertainError),
  });
  assert.equal(p.records.filter((packet) => packet.command === "createblock").length, 1);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /automatic retry is disabled/);
  const missing = process.platform === "win32" ? `\\\\.\\pipe\\devr-missing-${randomUUID()}` : path.join(directory, "missing.sock");
  await assert.rejects(createWaveLayout({
    wshCommand: "fixture-wsh", env: context(missing), platform: "linux",
    execute: async () => ({ stdout: "wsh v0.14.5" }),
  })({ side: "right", directory }), (error) => !(error instanceof WavePaneCreationUncertainError));
});
for (const mode of ["normal", "focus-failure", "creation-disconnect"]) {
  const failFocus = mode === "focus-failure";
  const disconnected = mode === "creation-disconnect";
  test(`Windows native AF_UNIX layout: ${mode}`, { skip: process.platform !== "win32", timeout: 25000 }, async (t) => {
    const directory = await root(t);
    const socketPath = path.join(directory, "peer.sock");
    const ready = path.join(directory, "ready");
    const record = path.join(directory, "record.json");
    const child = spawn("pwsh.exe", [
      "-NoLogo", "-NoProfile", "-File", path.resolve("tests", "fixtures", "wave-layout-peer.ps1"),
      "-SocketPath", socketPath, "-ReadyFile", ready, "-RecordFile", record, "-Connections", disconnected ? "1" : "2",
      ...(failFocus ? ["-FailFocus"] : []),
      ...(disconnected ? ["-DropCreateResponse"] : []),
    ], { stdio: ["ignore", "pipe", "pipe"], timeout: 20000 });
    let errors = "";
    child.stdout.resume();
    child.stderr.on("data", (chunk) => { errors += chunk; });
    const closed = new Promise<number | null>((resolve, reject) => {
      child.once("error", reject); child.once("close", resolve);
    });
    t.after(async () => { await closed; });
    for (let attempt = 0; ; attempt++) {
      if (await readFile(ready, "utf8").catch(() => "") === "ready") break;
      assert.ok(attempt < 200 && child.exitCode === null, `Native fixture did not start: ${errors}`);
      await delay(20);
    }
    const env = context(socketPath);
    const place = createWaveLayout({
      wshCommand: "fixture-wsh", env,
      execute: async (command, args, options) => command === "fixture-wsh"
        ? { stdout: "wsh v0.14.5\n" } : execute(command, args, options),
    });
    if (disconnected) {
      await assert.rejects(place({ side: "right", directory }), WavePaneCreationUncertainError);
      assert.equal(await closed, 0, errors);
      const packets = JSON.parse(await readFile(record, "utf8")) as Packet[];
      assert.deepEqual(packets.map((packet) => packet.command), ["authenticate", "createblock"]);
      return;
    }
    const results = [
      await place({ side: "left", url: "http://127.0.0.1:4310/sessions" }),
      await place({ side: "right", directory: path.join(directory, "project's files") }),
    ];
    assert.equal(await closed, 0, errors);
    assert.deepEqual(results.map((result) => result.focusRestored), [!failFocus, !failFocus]);
    const packets = JSON.parse(await readFile(record, "utf8")) as Packet[];
    const created = packets.filter((packet) => packet.command === "createblock");
    assert.deepEqual(created.map((packet) => packet.data.targetaction), ["splitleft", "splitright"]);
    assert.ok(created.every((packet) => packet.data.targetblockid === env.WAVETERM_BLOCKID && packet.data.tabid === env.WAVETERM_TABID));
    assert.deepEqual(packets.filter((packet) => packet.command === "setblockfocus").map((packet) => packet.data), [env.WAVETERM_BLOCKID, env.WAVETERM_BLOCKID]);
  });
}
