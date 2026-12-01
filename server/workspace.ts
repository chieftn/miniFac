import { lstat, mkdir, readdir, readFile, realpath, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { defineTool } from "@microsoft/copilot-sdk";
import { z } from "zod";
import { projectSource, sourceRevision, SourceConflictError, type ProjectSource } from "./project-history.js";

const ignored = new Set(["node_modules", ".git", "dist", ".env"]);
const MAX_FILE = 120000;
const isInside = (root: string, file: string) => {
  const relative = path.relative(root, file);
  return relative === "" || (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative));
};

export class Workspace {
  private writes: Promise<unknown> = Promise.resolve();
  private conflicted = false;
  private expectedSource?: ProjectSource;
  constructor(readonly root: string, private expectedRevision?: string) {}

  async assertUnchanged() {
    if (this.conflicted) throw new SourceConflictError();
    if (this.expectedRevision === undefined) return;
    const source = await projectSource(this.root);
    if (sourceRevision(source) !== this.expectedRevision) {
      this.conflicted = true;
      throw new SourceConflictError();
    }
    this.expectedSource = source;
  }

  async acceptGeneratedChanges(allowed: string[]) {
    if (this.expectedRevision === undefined) return;
    if (this.conflicted || !this.expectedSource) throw new SourceConflictError();
    const source = await projectSource(this.root);
    const comparable = new Map(source);
    for (const file of allowed) {
      const before = this.expectedSource.get(file);
      if (before) comparable.set(file, before);
      else comparable.delete(file);
    }
    if (sourceRevision(comparable) !== this.expectedRevision) {
      this.conflicted = true;
      throw new SourceConflictError();
    }
    this.expectedSource = source;
    this.expectedRevision = sourceRevision(source);
  }

  async resolve(relative: string) {
    const parts = relative.split(/[\\/]/);
    if (!relative || path.isAbsolute(relative) || /^[a-z]:/i.test(relative) ||
        parts.some((part) => part === ".." || ignored.has(part.toLowerCase()) || part.toLowerCase().startsWith(".env") || part.includes(":"))) {
      throw new Error("Only project-relative paths outside dependencies, secrets and Git metadata are allowed");
    }
    const root = await realpath(this.root);
    const file = path.resolve(root, relative);
    if (!isInside(root, file)) throw new Error("Path escapes project workspace");
    let current = root;
    for (const part of path.relative(root, file).split(path.sep)) {
      current = path.join(current, part);
      try {
        const stat = await lstat(current);
        if (stat.isSymbolicLink() || !isInside(root, await realpath(current))) throw new Error("Symbolic links are not allowed");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
    }
    return file;
  }

  async read(relative: string) {
    const file = await this.resolve(relative);
    const stat = await lstat(file);
    if (!stat.isFile() || stat.size > MAX_FILE) throw new Error("Not a text file or file exceeds 120 KB");
    return readFile(file, "utf8");
  }

  write(relative: string, content: string, signal?: AbortSignal) {
    const pending = this.writes.then(() => this.writeSource(relative, content, signal));
    this.writes = pending.catch((error: unknown) => { if (error instanceof SourceConflictError) this.conflicted = true; });
    return pending;
  }

  private async writeSource(relative: string, content: string, signal?: AbortSignal) {
    signal?.throwIfAborted();
    if (this.conflicted) throw new SourceConflictError();
    if (Buffer.byteLength(content) > MAX_FILE) throw new Error("File exceeds 120 KB");
    const file = await this.resolve(relative);
    const source = this.expectedRevision === undefined ? undefined : await projectSource(this.root);
    if (source && sourceRevision(source) !== this.expectedRevision) throw new SourceConflictError();
    await mkdir(path.dirname(file), { recursive: true });
    // Recheck after asynchronous directory creation, immediately before replacing source.
    await this.assertUnchanged();
    signal?.throwIfAborted();
    await this.resolve(relative);
    await writeFile(file, content, "utf8");
    if (source) {
      source.set(path.relative(this.root, file).split(path.sep).join("/"), Buffer.from(content));
      this.expectedRevision = sourceRevision(source);
      await this.assertUnchanged();
    }
    return `Wrote ${relative}`;
  }

  async list() {
    const files: string[] = [];
    const walk = async (directory: string, depth: number) => {
      if (depth > 8 || files.length >= 500) return;
      for (const entry of await readdir(directory, { withFileTypes: true })) {
        if (ignored.has(entry.name.toLowerCase()) || entry.name.toLowerCase().startsWith(".env") || entry.isSymbolicLink()) continue;
        const file = path.join(directory, entry.name);
        if (entry.isDirectory()) await walk(file, depth + 1);
        else if (files.length < 500) files.push(path.relative(this.root, file));
      }
    };
    await walk(this.root, 0);
    return files;
  }

  readTools(signal: AbortSignal) {
    return [
      defineTool("project_list", {
        description: "List source files in the target project.",
        parameters: z.object({}),
        skipPermission: true,
        handler: async () => { signal.throwIfAborted(); return this.list(); },
      }),
      defineTool("project_read", {
        description: "Read a target project text file.",
        parameters: z.object({ path: z.string() }),
        skipPermission: true,
        handler: async ({ path: file }) => { signal.throwIfAborted(); return this.read(file); },
      }),
    ];
  }

  writeTools(signal: AbortSignal) {
    return [
      ...this.readTools(signal),
      defineTool("project_write", {
        description: "Create or replace a target project source file. No access to the harness.",
        parameters: z.object({ path: z.string(), content: z.string() }),
        skipPermission: true,
        handler: async ({ path: file, content }) => { signal.throwIfAborted(); return this.write(file, content, signal); },
      }),
    ];
  }
}

export function npmCli() {
  const candidates = [
    process.env.npm_execpath,
    path.join(path.dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js"),
    path.resolve(path.dirname(process.execPath), "..", "lib", "node_modules", "npm", "bin", "npm-cli.js"),
  ];
  const found = candidates.find((file) => file && existsSync(file));
  if (!found) throw new Error("Cannot locate npm CLI. Launch the harness using npm run dev or npm start.");
  return found;
}

export async function runNpm(root: string, task: "install" | "test" | "build", signal: AbortSignal) {
  signal.throwIfAborted();
  const args = task === "install" ? ["install", "--ignore-scripts", "--no-audit", "--no-fund"] : ["run", task];
  const timeout = AbortSignal.timeout(180000);
  const combined = AbortSignal.any([signal, timeout]);
  return new Promise<{ exitCode: number; output: string }>((resolve, reject) => {
    const child = spawn(process.execPath, [npmCli(), ...args], {
      cwd: root,
      shell: false,
      windowsHide: true,
      detached: process.platform !== "win32",
      env: {
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot,
        TEMP: process.env.TEMP,
        TMP: process.env.TMP,
        HOME: process.env.HOME,
        USERPROFILE: process.env.USERPROFILE,
        CI: "true",
        NO_COLOR: "1",
        npm_config_ignore_scripts: "true",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    const collect = (chunk: Buffer) => { output = (output + chunk.toString()).slice(-24000); };
    child.stdout.on("data", collect);
    child.stderr.on("data", collect);
    const kill = () => {
      if (!child.pid || child.exitCode !== null) return;
      if (process.platform === "win32") {
        // npm scripts create descendants; terminate only this command's process tree.
        spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
      } else {
        try { process.kill(-child.pid, "SIGKILL"); } catch { child.kill("SIGKILL"); }
      }
    };
    combined.addEventListener("abort", kill, { once: true });
    child.on("error", (error) => {
      combined.removeEventListener("abort", kill);
      reject(error);
    });
    child.on("close", (code) => {
      combined.removeEventListener("abort", kill);
      if (signal.aborted) reject(signal.reason);
      else resolve({ exitCode: combined.aborted ? 124 : code ?? 1, output: combined.aborted ? `${output}\nCommand timed out after 180 seconds.` : output });
    });
    if (combined.aborted) kill();
  });
}
