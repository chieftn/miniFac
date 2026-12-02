import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { installProfile } from "../../scripts/install-miniFac.js";
import { factoryRoot } from "../../scripts/wave.js";
import { workflowProtocol } from "../../src/shared/workflow.js";

async function temporary(t: TestContext) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "miniFac-command-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}
for (const shell of process.platform === "win32" ? ["powershell.exe", "pwsh.exe"] : ["pwsh"]) {
  test(`installed miniFac command opens the picker from another directory in ${shell}, forwarding arguments without a model`, async (t) => {
    const root = await temporary(t);
    const server = createServer((request, response) => {
      response.setHeader("Content-Type", "application/json");
      response.end(JSON.stringify(request.url === "/api/health"
        ? { ok: true, factoryRoot, workflowProtocol }
        : [{ id: randomUUID(), title: "Command launch fixture", stage: "consultation", updatedAt: "2026-01-01", cycles: [{ number: 1 }] }]));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const base = `http://127.0.0.1:${address.port}`;
    const file = path.join(root, "profile's.ps1");
    await installProfile(file, "http://127.0.0.1:1");
    const cwd = path.join(root, "another directory");
    await mkdir(cwd);
    const quote = (value: string) => `'${value.replaceAll("'", "''")}'`;
    const script = `. ${quote(file)}; miniFac --url ${quote(base)}; exit $LASTEXITCODE`;
    const child = spawn(shell, ["-NoLogo", "-NoProfile", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")], {
      cwd, env: { ...process.env, WAVETERM_BLOCKID: randomUUID(), WAVETERM_WSHBINDIR: root },
      stdio: ["pipe", "pipe", "pipe"], timeout: 15000,
    });
    let output = "";
    let errors = "";
    let answered = false;
    let missing = false;
    child.stdout.on("data", (chunk) => {
      output += chunk;
      if (!answered && output.includes("Session: ")) { answered = true; child.stdin.write("q\n"); }
    });
    child.stderr.on("data", (chunk) => { errors += chunk; });
    const code = await new Promise<number | null>((resolve, reject) => {
      child.once("error", (error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") { missing = true; t.skip(`${shell} is not installed`); resolve(null); }
        else reject(error);
      });
      child.once("close", resolve);
    });
    if (missing) return;
    assert.equal(code, 0, `${errors}\n${output}`);
    assert.equal(answered, true);
    assert.match(output, /1\. Command launch fixture/);
    assert.doesNotMatch(output, /Starting the factory|Could not open workspace/);
  });
}
