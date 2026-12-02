import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { installProfile, profileBlock } from "../scripts/install-miniFac.js";
import { factoryRoot } from "../scripts/wave.js";
import { workflowProtocol } from "../shared/workflow.js";

async function temporary(t: TestContext) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "miniFac-command-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}
test("PowerShell installation preserves profile content, encoding and backups and updates only its managed block", async (t) => {
  const root = await temporary(t);
  const file = path.join(root, "profile.ps1");
  const initial = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("Set-Alias ll Get-ChildItem\r\n", "utf16le")]);
  await writeFile(file, initial);
  await installProfile(file);
  assert.deepEqual(await readFile(`${file}.miniFac-backup`), initial);
  const installed = await readFile(file);
  assert.deepEqual(installed.subarray(0, initial.length), initial);
  await installProfile(file);
  assert.deepEqual(await readFile(file), installed);
  await installProfile(file, "http://127.0.0.1:4311");
  const updated = (await readFile(file)).subarray(2).toString("utf16le");
  assert.equal(updated.match(/function global:miniFac/g)?.length, 1);
  assert.ok(updated.includes("'http://127.0.0.1:4311'"));
  assert.deepEqual(await readFile(`${file}.miniFac-backup`), initial);
});
test("PowerShell installation refuses unmanaged commands and malformed managed blocks without modifying profiles", async (t) => {
  const root = await temporary(t);
  const file = path.join(root, "profile.ps1");
  for (const original of [
    "function miniFac { Write-Output 'existing' }\n",
    "Set-Alias MINIFAC Other-Command\n",
    "# >>> miniFac PowerShell launcher >>>\n",
    "# >>> devr PowerShell launcher >>>\n",
    profileBlock().replaceAll("wave-picker.ts", "another-repository.ts"),
    profileBlock().replaceAll("miniFac", "devr").replaceAll("wave-picker.ts", "another-repository.ts"),
    profileBlock().replaceAll("miniFac", "devr") + "\nfunction miniFac { Write-Output 'existing' }\n",
    profileBlock() + "\n" + profileBlock().replaceAll("miniFac", "devr"),
  ]) {
    await writeFile(file, original);
    await assert.rejects(installProfile(file));
    assert.equal(await readFile(file, "utf8"), original);
  }
});
test("installation migrates the owned devr block without changing unrelated content or old backups", async (t) => {
  const root = await temporary(t);
  for (const encoding of ["utf8", "utf16le"] as const) {
    const file = path.join(root, `legacy-${encoding}.ps1`);
    const prefix = "Set-Alias ll Get-ChildItem\r\n";
    const suffix = "\r\n$env:MY_SETTING = 'preserved'\r\n";
    const legacy = profileBlock().replaceAll("miniFac", "devr").replace(" @args", " '--reuse-terminal' @args").replaceAll("\n", "\r\n");
    const bom = encoding === "utf16le" ? Buffer.from([0xff, 0xfe]) : Buffer.from([0xef, 0xbb, 0xbf]);
    const original = Buffer.concat([bom, Buffer.from(prefix + legacy + suffix, encoding)]);
    await writeFile(file, original);
    await writeFile(`${file}.devr-backup`, "Earlier original profile");
    await installProfile(file);
    const expected = Buffer.concat([bom, Buffer.from(prefix + profileBlock().replaceAll("\n", "\r\n") + suffix, encoding)]);
    assert.deepEqual(await readFile(file), expected);
    assert.deepEqual(await readFile(`${file}.miniFac-backup`), original);
    assert.equal(await readFile(`${file}.devr-backup`, "utf8"), "Earlier original profile");
    await installProfile(file);
    assert.deepEqual(await readFile(file), expected);
  }
});
test("an unrelated unmanaged devr command is preserved when installing miniFac", async (t) => {
  const root = await temporary(t);
  const file = path.join(root, "profile.ps1");
  const original = "function devr { Write-Output 'unrelated command' }\n";
  await writeFile(file, original);
  await installProfile(file);
  assert.equal(await readFile(file, "utf8"), original + profileBlock() + "\n");
});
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
