import { mkdirSync, readdirSync } from "node:fs";
import path from "node:path";

export function reserveProject(directory: string) {
  const root = path.resolve(directory);
  mkdirSync(root, { recursive: true });
  let next = 1n;
  for (const name of readdirSync(root)) {
    const match = /^project([1-9]\d*)$/i.exec(name);
    if (match && BigInt(match[1]) >= next) next = BigInt(match[1]) + 1n;
  }
  for (;;) {
    const project = path.join(root, `project${next}`);
    try {
      mkdirSync(project);
      return project;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      next++;
    }
  }
}
