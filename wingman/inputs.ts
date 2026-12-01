import { createHash } from "node:crypto";
import { readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import type { MessageOptions } from "@microsoft/copilot-sdk";
import type { Evidence } from "../shared/specifications.js";

const imageTypes: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp" };
const textTypes = new Set([".md", ".txt", ".json", ".yaml", ".yml", ".mmd", ".csv", ".drawio", ".xml"]);
export type Input = { evidence: Evidence; text?: string; attachment?: NonNullable<MessageOptions["attachments"]>[number] };
export const hash = (content: string | Buffer) => createHash("sha256").update(content).digest("hex");

export async function loadInput(file: string, id: string): Promise<Input> {
  const resolved = await realpath(path.resolve(file));
  const parts = resolved.split(path.sep);
  if (parts.some((part) => part === ".git" || part === "node_modules" || part.startsWith(".env"))) {
    throw new Error("Do not supply secrets, Git metadata, or dependency files as interview inputs.");
  }
  const extension = path.extname(resolved).toLowerCase();
  const mimeType = imageTypes[extension];
  if (!mimeType && !textTypes.has(extension)) {
    throw new Error(`Unsupported input ${path.basename(file)}. Use PNG/JPEG/WebP images or Markdown/text/JSON/YAML/Mermaid/draw.io notes; export PDF/Word documents first.`);
  }
  const metadata = await stat(resolved);
  if (!metadata.isFile() || metadata.size > (mimeType ? 8_000_000 : 40_000)) {
    throw new Error("Each image must be at most 8 MB; each text input must be at most 40 KB.");
  }
  const data = await readFile(resolved);
  const label = path.basename(resolved);
  const evidence: Evidence = { id, label, kind: mimeType ? "image" : "text", sha256: hash(data) };
  if (mimeType) {
    return { evidence, attachment: { type: "blob", data: data.toString("base64"), mimeType, displayName: `${id}: ${label}` } };
  }
  if (data.includes(0)) throw new Error("Text input contains binary data. Export it as UTF-8 text.");
  return { evidence, text: data.toString("utf8") };
}
