import { parseArgs } from "node:util";
import { readJson, validateRecords, validateWorkspace } from "./records.js";

try {
  const { values, positionals } = parseArgs({
    allowPositionals: true, options: { workspace: { type: "string" } },
  });
  if (values.workspace) {
    await validateWorkspace(values.workspace);
    console.log("Architecture workspace is valid. Validation is not approval.");
  } else {
    if (positionals.length !== 2) throw new Error("Usage: npm run architecture:validate -- <schema-name> <file.json> OR --workspace <directory>");
    const records = await validateRecords(positionals[0], await readJson(positionals[1]));
    console.log(`Validated ${records.length} ${positionals[0]} record(s).`);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
