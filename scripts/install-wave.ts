import { copyFile, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { constants } from "node:fs";
import { randomUUID } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { factoryRoot, localBase } from "./wave.js";

export function factoryWidget(base = "http://127.0.0.1:4310") {
  const args = [
    fileURLToPath(import.meta.resolve("tsx/cli")), path.join(factoryRoot, "scripts", "wave-picker.ts"), "--url", localBase(base),
  ];
  const quote = (value: string) => `'${value.replaceAll("'", process.platform === "win32" ? "''" : "'\\''")}'`;
  const launch = `${process.platform === "win32" ? "& " : ""}${[process.execPath, ...args].map(quote).join(" ")}`;
  return {
    icon: "industry", label: "Factory Sessions",
    description: "Select a devr engagement; start its factory and open or resume its workspace.",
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
export async function installWidget(directory: string, base = "http://127.0.0.1:4310") {
  const file = path.join(directory, "widgets.json");
  let original: string | undefined;
  try { original = await readFile(file, "utf8"); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  const widgets = original === undefined ? {} : JSON.parse(original);
  if (!widgets || typeof widgets !== "object" || Array.isArray(widgets)) throw new Error("Wave widgets.json must contain a JSON object; it was not changed.");
  const widget = factoryWidget(base);
  const key = "devr-factory-sessions";
  const commandArgs = widgets[key]?.blockdef?.meta?.["cmd:args"];
  const pickerPath = path.join(factoryRoot, "scripts", "wave-picker.ts");
  const ownsPath = (text: unknown) => typeof text === "string" &&
    (text.includes(pickerPath) || text.includes(pickerPath.replaceAll("'", process.platform === "win32" ? "''" : "'\\''")));
  const ownShell = ["cmd:initscript.pwsh", "cmd:initscript.sh", "cmd:initscript.zsh"].some((keyName) => ownsPath(widgets[key]?.blockdef?.meta?.[keyName]));
  const ownCommand = Array.isArray(commandArgs) && commandArgs.some((arg, index) => {
    if (typeof arg !== "string") return false;
    const text = commandArgs[index - 1] === "-EncodedCommand" ? Buffer.from(arg, "base64").toString("utf16le") : arg;
    return ownsPath(text);
  });
  if (widgets[key] && !ownShell && !ownCommand) {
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
  const { values } = parseArgs({ options: {
    "config-dir": { type: "string", default: path.join(os.homedir(), ".config", "waveterm") },
    url: { type: "string", default: "http://127.0.0.1:4310" }, print: { type: "boolean" },
  } });
  if (values.print) { console.log(JSON.stringify({ "devr-factory-sessions": factoryWidget(values.url) }, null, 2)); return; }
  console.log(`Installed: ${await installWidget(values["config-dir"]!, values.url)}`);
  console.log("In Wave's widget bar, click Factory Sessions once. Leave the widget open; the picker runs again when Wave starts.");
  console.log("Other widgets and Wave settings are unchanged. Existing widgets.json was backed up before the first change.");
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error: unknown) => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
}
