import { parseArgs } from "node:util";
import path from "node:path";
import { validateSpecDraft, validateSpecPackage } from "../../../src/shared/specifications.js";
import { exportSpecifications } from "../../../src/shared/specification-export.js";
import { readJson, validateWorkspace } from "./records.js";

try {
  const [command, ...args] = process.argv.slice(2);
  const { values, positionals } = parseArgs({
    args, allowPositionals: true,
    options: { draft: { type: "string" }, out: { type: "string" }, approve: { type: "boolean" } },
  });
  if (command === "validate") {
    if (positionals.length !== 1) throw new Error("Usage: npm run specs:validate -- <draft-or-manifest.json>");
    const value = await readJson(positionals[0]);
    if ((value as { format?: string })?.format === "devr-spec") validateSpecPackage(value);
    else validateSpecDraft(value);
    console.log("Specification is valid. Validation does not approve or launch execution.");
  } else if (command === "export") {
    if (!values.draft || !values.out || values.approve !== true || positionals.length) {
      throw new Error("Explicit human approval required. Usage: npm run specs:export -- --draft <draft.json> --out <new-directory> --approve");
    }
    if (path.basename(values.draft).toLowerCase() !== "draft.json") throw new Error("Place the factory draft in a file named draft.json with its optional record files.");
    const draft = await validateWorkspace(path.dirname(path.resolve(values.draft)));
    const pkg = validateSpecPackage({
      format: "devr-spec", version: 1, approval: "human", approvedAt: new Date().toISOString(),
      sources: draft.sources, specification: draft.specification,
    });
    const target = await exportSpecifications(pkg, values.out);
    console.log(`Approved specifications saved: ${target}\nFactory execution has NOT started.`);
  } else {
    throw new Error("Choose validate or export.");
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
