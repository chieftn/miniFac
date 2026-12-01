import { stat } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

export async function watchProjectFolder(options: {
  projectPath: () => Promise<string | undefined>;
  open: (directory: string) => Promise<void>;
  signal: AbortSignal;
  warn: (message: string) => void;
  shouldRetry?: (error: unknown) => boolean;
  pollMs?: number;
}) {
  let warned = false;
  while (!options.signal.aborted) {
    try {
      const directory = await options.projectPath();
      if (options.signal.aborted) return;
      if (directory) {
        if (!path.isAbsolute(directory)) throw new Error("The session project path must be absolute.");
        const info = await stat(directory).catch((error: NodeJS.ErrnoException) => {
          if (error.code === "ENOENT") return undefined;
          throw error;
        });
        if (info && !info.isDirectory()) throw new Error("The session project path is not a directory.");
        if (info && !options.signal.aborted) {
          await options.open(directory);
          return;
        }
      }
    } catch (error) {
      if (options.signal.aborted) return;
      if (options.shouldRetry?.(error) === false) {
        options.warn(`Project explorer: ${error instanceof Error ? error.message : String(error)}`);
        return;
      }
      if (!warned) {
        options.warn(`Project explorer could not open yet; retrying: ${error instanceof Error ? error.message : String(error)}`);
        warned = true;
      }
    }
    await delay(options.pollMs ?? 1500, undefined, { signal: options.signal }).catch((error) => {
      if (!options.signal.aborted) throw error;
    });
  }
}
