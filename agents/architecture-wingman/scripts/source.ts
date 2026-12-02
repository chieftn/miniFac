import { parseArgs } from "node:util";
import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { evidenceSchema } from "../../../src/shared/specifications.js";

try {
  const { values } = parseArgs({
    options: { file: { type: "string" }, text: { type: "string" }, id: { type: "string" } },
  });
  if ((values.file === undefined) === (values.text === undefined) || !values.id) {
    throw new Error("Supply --id and exactly one of --file or --text. Use non-sensitive evidence only.");
  }
  let content: Buffer;
  if (values.file) {
    const metadata = await stat(values.file);
    if (!metadata.isFile() || metadata.size > 20000000) throw new Error("Evidence must be a file at most 20 MB.");
    content = await readFile(values.file);
  } else content = Buffer.from(values.text!, "utf8");
  console.log(JSON.stringify(evidenceSchema.parse({
    id: values.id,
    label: values.file ? path.basename(values.file) : "Confirmed discussion statement",
    kind: values.file ? /\.(png|jpe?g|webp)$/i.test(values.file) ? "image" : "text" : "discussion",
    sha256: createHash("sha256").update(content).digest("hex"),
  }), null, 2));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
