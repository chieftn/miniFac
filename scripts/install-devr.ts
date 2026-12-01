import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { copyFile, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { constants } from "node:fs";
import { randomUUID } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { factoryRoot, localBase } from "./wave.js";
import { removeWidget } from "./install-wave.js";

const start = "# >>> devr PowerShell launcher >>>";
const end = "# <<< devr PowerShell launcher <<<";
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`;
export function profileBlock(base = "http://127.0.0.1:4310") {
  const command = [process.execPath, fileURLToPath(import.meta.resolve("tsx/cli")),
    path.join(factoryRoot, "scripts", "wave-picker.ts"), "--url", localBase(base), "--reuse-terminal"];
  return `${start}
function global:devr {
    & ${command.map(quote).join(" ")} @args
}
${end}`;
}
export async function installProfile(file: string, base = "http://127.0.0.1:4310") {
  const block = profileBlock(base);
  let original: Buffer | undefined;
  try { original = await readFile(file); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  const utf16 = original?.subarray(0, 2).equals(Buffer.from([0xff, 0xfe]));
  const utf8Bom = original?.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf]));
  const bom = utf16 ? Buffer.from([0xff, 0xfe]) : utf8Bom || !original ? Buffer.from([0xef, 0xbb, 0xbf]) : Buffer.alloc(0);
  const encoding = utf16 ? "utf16le" : "utf8";
  const text = original?.subarray(bom.length).toString(encoding) ?? "";
  if (text.includes("\0")) throw new Error(`Unsupported profile encoding: ${file}. It was not changed.`);
  const first = text.indexOf(start);
  const last = text.indexOf(end);
  let updated: string;
  if (first >= 0 || last >= 0) {
    if (first < 0 || last < first || text.indexOf(start, first + start.length) >= 0 || text.indexOf(end, last + end.length) >= 0) {
      throw new Error(`Invalid devr profile markers: ${file}. It was not changed.`);
    }
    if (!text.slice(first, last).includes(quote(path.join(factoryRoot, "scripts", "wave-picker.ts")))) {
      throw new Error(`Another repository owns the devr profile block in ${file}. It was not changed.`);
    }
    const newline = text.includes("\r\n") ? "\r\n" : "\n";
    updated = text.slice(0, first) + block.replaceAll("\n", newline) + text.slice(last + end.length);
  } else {
    if (/^\s*(?:function|filter)\s+(?:(?:global|script):)?devr\b|^\s*(?:Set-Alias|New-Alias)\b[^\r\n]*\bdevr\b/im.test(text)) {
      throw new Error(`An existing devr command is defined in ${file}. It was not changed.`);
    }
    const newline = text.includes("\r\n") ? "\r\n" : "\n";
    updated = text + (text && !text.endsWith("\n") ? newline : "") + block.replaceAll("\n", newline) + newline;
  }
  const content = Buffer.concat([bom, Buffer.from(updated, encoding)]);
  if (original?.equals(content)) return file;
  if (original) {
    try { await copyFile(file, `${file}.devr-backup`, constants.COPYFILE_EXCL); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
  }
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, content, { flag: "wx" });
    await rename(temporary, file);
  } finally { await rm(temporary, { force: true }); }
  return file;
}
export async function powerShellProfiles() {
  const profiles: string[] = [];
  for (const shell of process.platform === "win32" ? ["powershell.exe", "pwsh.exe"] : ["pwsh"]) {
    try {
      const { stdout } = await promisify(execFile)(shell, ["-NoLogo", "-NoProfile", "-Command", "$PROFILE.CurrentUserAllHosts"], { timeout: 10000 });
      const file = stdout.trim();
      if (!path.isAbsolute(file)) throw new Error(`Could not resolve the startup profile for ${shell}.`);
      if (!profiles.includes(file)) profiles.push(file);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  if (!profiles.length) throw new Error("No PowerShell installation found. Use npm run wave inside Wave instead.");
  return profiles;
}
export async function installDevrMain() {
  const { values } = parseArgs({ options: {
    profile: { type: "string", multiple: true },
    "config-dir": { type: "string", default: path.join(os.homedir(), ".config", "waveterm") },
    url: { type: "string", default: "http://127.0.0.1:4310" }, print: { type: "boolean" },
  } });
  if (values.print) { console.log(profileBlock(values.url)); return; }
  for (const file of values.profile ?? await powerShellProfiles()) {
    console.log(`Installed devr command: ${await installProfile(path.resolve(file), values.url)}`);
  }
  console.log(await removeWidget(values["config-dir"]!) ? "Removed the managed Factory Sessions button." : "No managed Factory Sessions button to remove.");
  console.log("Open a new PowerShell terminal inside Wave and run: devr");
  console.log("Existing profile content and unrelated Wave widgets are preserved.");
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  installDevrMain().catch((error: unknown) => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
}
