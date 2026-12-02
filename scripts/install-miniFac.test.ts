import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { installProfile, profileBlock } from "./install-miniFac.js";

async function temporary(t: TestContext) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "miniFac-unit-"));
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
