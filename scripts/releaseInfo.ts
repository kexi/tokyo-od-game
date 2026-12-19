import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Plugin } from "vite";
import { gitRelease, type Release } from "../src/release.ts";

/** The release of the checkout at `root`: package.json's version, the commit and its day in Japan. */
export function readRelease(root: string): Release {
  const run = (command: string, args: readonly string[]) =>
    execFileSync(command, args, {
      cwd: root,
      encoding: "utf8",
      env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" },
      stdio: ["ignore", "pipe", "ignore"],
    });
  const version = (JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { version?: string })
    .version;
  return gitRelease(run, version ?? "0");
}

/** `__RELEASE__` for the title screen's version line (src/release.ts), read once per build. */
export function releaseInfo(root: string): Plugin {
  return {
    name: "release-info",
    config: () => ({ define: { __RELEASE__: JSON.stringify(readRelease(root)) } }),
  };
}
