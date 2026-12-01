import { copyFile, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { constants } from "node:fs";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { factoryRoot, localBase } from "./wave.js";

export function factoryWidget(base = "http://127.0.0.1:4310") {
  const args = [
    fileURLToPath(import.meta.resolve("tsx/cli")), path.join(factoryRoot, "scripts", "wave-picker.ts"), "--url", localBase(base), "--reuse-terminal",
  ];
  const quote = (value: string) => `'${value.replaceAll("'", process.platform === "win32" ? "''" : "'\\''")}'`;
  const launch = `${process.platform === "win32" ? "& " : ""}${[process.execPath, ...args].map(quote).join(" ")}`;
  return {
    icon: "industry", label: "Factory Sessions",
    description: "Select a devr engagement; the picker becomes Copilot with its factory panel and project explorer.",
    blockdef: { meta: {
      view: "term", controller: "shell",
      "cmd:cwd": factoryRoot,
      ...(process.platform === "win32" ? {
        "term:localshellpath": path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
        "cmd:initscript.pwsh": launch,
      } : { "cmd:initscript.sh": launch, "cmd:initscript.zsh": launch }),
      "cmd:runonstart": true, "cmd:runonce": false,
      "cmd:clearonstart": true, "cmd:closeonexit": false, "frame:title": "Factory Sessions",
    } },
  };
}
function ownsWidget(widget: any) {
  const commandArgs = widget?.blockdef?.meta?.["cmd:args"];
  const pickerPath = path.join(factoryRoot, "scripts", "wave-picker.ts");
  const ownsPath = (text: unknown) => typeof text === "string" &&
    (text.includes(pickerPath) || text.includes(pickerPath.replaceAll("'", process.platform === "win32" ? "''" : "'\\''")));
  const ownShell = ["cmd:initscript.pwsh", "cmd:initscript.sh", "cmd:initscript.zsh"].some((key) => ownsPath(widget?.blockdef?.meta?.[key]));
  const ownCommand = Array.isArray(commandArgs) && commandArgs.some((arg, index) => {
    if (typeof arg !== "string") return false;
    return ownsPath(commandArgs[index - 1] === "-EncodedCommand" ? Buffer.from(arg, "base64").toString("utf16le") : arg);
  });
  return ownShell || ownCommand;
}
export async function removeWidget(directory: string) {
  const file = path.join(directory, "widgets.json");
  let original: string;
  try { original = await readFile(file, "utf8"); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return false; throw error; }
  const widgets = JSON.parse(original);
  if (!widgets || typeof widgets !== "object" || Array.isArray(widgets)) throw new Error("Wave widgets.json must contain a JSON object; it was not changed.");
  if (!widgets["devr-factory-sessions"]) return false;
  if (!ownsWidget(widgets["devr-factory-sessions"])) throw new Error("An unrelated devr-factory-sessions widget was not removed.");
  try { await copyFile(file, `${file}.devr-launcher-backup`, constants.COPYFILE_EXCL); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
  delete widgets["devr-factory-sessions"];
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, `${JSON.stringify(widgets, null, 2)}\n`, { flag: "wx" });
    await rename(temporary, file);
  } finally { await rm(temporary, { force: true }); }
  return true;
}
export async function installWidget(directory: string, base = "http://127.0.0.1:4310") {
  const file = path.join(directory, "widgets.json");
  let original: string | undefined;
  try { original = await readFile(file, "utf8"); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  const widgets = original === undefined ? {} : JSON.parse(original);
  if (!widgets || typeof widgets !== "object" || Array.isArray(widgets)) throw new Error("Wave widgets.json must contain a JSON object; it was not changed.");
  const widget = factoryWidget(base);
  const key = "devr-factory-sessions";
  if (widgets[key] && !ownsWidget(widgets[key])) {
    throw new Error("A different devr-factory-sessions widget already exists; it was not overwritten.");
  }
  if (original !== undefined) {
    try { await copyFile(file, `${file}.devr-backup`, constants.COPYFILE_EXCL); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
  }
  widgets[key] = widget;
  await mkdir(directory, { recursive: true });
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, `${JSON.stringify(widgets, null, 2)}\n`, { encoding: "utf8", flag: "wx" });
    await rename(temporary, file);
  } finally { await rm(temporary, { force: true }); }
  return file;
}
async function main() {
  const { installDevrMain } = await import("./install-devr.js");
  await installDevrMain();
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error: unknown) => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
}
