import assert from "node:assert/strict";
import { test } from "node:test";
import { terminalCopilot, waveProcess } from "./wave.js";

function commandText(args: string[]) {
  const encoded = args.indexOf("-EncodedCommand");
  return encoded < 0 ? args.join(" ") : Buffer.from(args[encoded + 1], "base64").toString("utf16le");
}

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
