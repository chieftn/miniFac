import { CopilotDriver } from "../server/agents.js";
import { runWingmanCli } from "./cli.js";

const controller = new AbortController();
const cancel = () => controller.abort(new Error("Interrupted"));
process.on("SIGINT", cancel);
process.on("SIGTERM", cancel);
const driver = new CopilotDriver();
try {
  await runWingmanCli(process.argv.slice(2), driver, process.stdin, process.stdout, process.cwd(), controller.signal);
} catch (error) {
  if (!controller.signal.aborted) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
} finally {
  await driver.close();
  process.removeListener("SIGINT", cancel);
  process.removeListener("SIGTERM", cancel);
}
