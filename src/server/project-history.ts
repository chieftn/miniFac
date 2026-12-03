import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, open, opendir, realpath, rm, writeFile } from "node:fs/promises";
import path from "node:path";

const excluded = new Set(["node_modules", ".git", "dist"]);
const MAX_FILES = 500;
const MAX_TOTAL = 20 * 1024 * 1024;
const inside = (root: string, file: string) => {
  const relative = path.relative(root, file);
  return relative === "" || (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative));
};
export type ProjectSource = Map<string, Buffer>;

export class SourceConflictError extends Error {
  constructor() { super("Project source conflict: files changed since the approved revision. Inspect the project before authorizing another build."); }
}

export function sourceRevision(files: ProjectSource): string {
  const hash = createHash("sha256");
  for (const [file, content] of [...files].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) {
    hash.update(JSON.stringify([file, content.length])).update("\0").update(content);
  }
  return hash.digest("hex");
}

export async function projectSource(root: string): Promise<ProjectSource> {
  const rootStat = await lstat(root);
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) throw new Error("Project root must be a real directory, not a symbolic link");
  const canonical = await realpath(root);
  const files: ProjectSource = new Map();
  let total = 0;
  let entries = 0;
  const walk = async (directory: string, depth: number) => {
    if (depth > 8) throw new Error("Project source exceeds the directory depth limit");
    const children = await opendir(directory);
    for await (const entry of children) {
      if (++entries > 1000) throw new Error("Project source exceeds the entry limit");
      const lower = entry.name.toLowerCase();
      if (excluded.has(lower) || lower.startsWith(".env")) continue;
      if (entry.name.includes(":") || entry.name.includes("\\")) throw new Error("Unsafe project source path");
      const file = path.join(directory, entry.name);
      const stat = await lstat(file);
      if (stat.isSymbolicLink()) throw new Error("Symbolic links are not allowed in project source");
      if (stat.isDirectory()) { await walk(file, depth + 1); continue; }
      if (!stat.isFile() || stat.nlink !== 1) throw new Error("Only regular, non-hardlinked project source files are allowed");
      const relative = path.relative(root, file).split(path.sep).join("/");
      if (files.size >= MAX_FILES) {
        throw new Error(`Project source file count limit exceeded at "${relative}": ${files.size + 1} files; maximum ${MAX_FILES}.`);
      }
      if (total + stat.size > MAX_TOTAL) {
        throw new Error(`Project source total size limit exceeded at "${relative}": ${total + stat.size} bytes; maximum ${MAX_TOTAL} bytes.`);
      }
      if (await realpath(file) !== path.join(canonical, path.relative(root, file))) throw new SourceConflictError();
      // Check the opened identity as well, so replacing a file while reading cannot silently hash a different object.
      const handle = await open(file, "r");
      try {
        const opened = await handle.stat();
        if (opened.dev !== stat.dev || opened.ino !== stat.ino || opened.size !== stat.size) throw new SourceConflictError();
        const content = Buffer.alloc(stat.size + 1);
        const { bytesRead } = await handle.read(content, 0, content.length, 0);
        const after = await handle.stat();
        const current = await lstat(file);
        if (bytesRead !== stat.size || after.size !== stat.size || after.mtimeMs !== stat.mtimeMs ||
            current.isSymbolicLink() || current.dev !== opened.dev || current.ino !== opened.ino ||
            current.size !== opened.size || current.mtimeMs !== opened.mtimeMs ||
            await realpath(file) !== path.join(canonical, path.relative(root, file))) {
          throw new SourceConflictError();
        }
        total += bytesRead;
        files.set(relative, content.subarray(0, bytesRead));
      } finally { await handle.close(); }
    }
  };
  await walk(root, 0);
  return files;
}

export async function projectRevision(root: string): Promise<string> {
  return sourceRevision(await projectSource(root));
}

export async function snapshotProject(root: string, historyRoot: string, label: string, number: number, expectedRevision?: string) {
  const canonical = await realpath(root);
  if (inside(canonical, path.resolve(historyRoot))) throw new Error("Project history must be outside the output project");
  const source = await projectSource(root);
  const revision = sourceRevision(source);
  if (expectedRevision !== undefined && expectedRevision !== revision) throw new SourceConflictError();
  await mkdir(historyRoot, { recursive: true });
  if ((await lstat(historyRoot)).isSymbolicLink()) throw new Error("Project history must not be a symbolic link");
  const history = await realpath(historyRoot);
  if (inside(canonical, history)) {
    throw new Error("Project history must be outside the output project");
  }
  const id = randomUUID();
  const directory = path.join(history, `${String(number).padStart(4, "0")}-${id}`);
  await mkdir(directory);
  try {
    for (const [file, content] of source) {
      const target = path.join(directory, ...file.split("/"));
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, content, { flag: "wx", mode: 0o400 });
    }
    if (await projectRevision(root) !== revision) throw new SourceConflictError();
    return { id, at: new Date().toISOString(), label, revision, directory };
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
}
