import assert from "node:assert/strict";
import { test } from "node:test";
import path from "node:path";
import { ensureFactory } from "./wave-picker.js";
import { factoryRoot, type WaveCommand } from "./wave.js";

function commandText(args: string[]) {
  const encoded = args.indexOf("-EncodedCommand");
  return encoded < 0 ? args.join(" ") : Buffer.from(args[encoded + 1], "base64").toString("utf16le");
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
  assert.ok(commandText(commands[0].args).includes(path.join(factoryRoot, "src", "server", "index.ts")));
  assert.ok(commandText(commands[0].args).includes(process.execPath));
  assert.ok(commandText(commands[0].args).includes("4311"));
  assert.equal(probes, 4);
  await assert.rejects(ensureFactory("http://127.0.0.1:4311", { run, probe: async () => false, timeoutMs: 5, pollMs: 1 }), /timed out/);
  assert.equal(commands.length, 2, "readiness failure must not spawn endless duplicate services");
});
