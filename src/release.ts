import type { Run } from "./buildLabel";

/**
 * Which release a player is on: the version (package.json), the commit it was built from and the
 * release date, shown under スタート on the title screen and at the top of the credits.
 *
 * The release date is the commit's committer date in Japan time: main deploys on every push
 * (deploy.yml), so the merge commit's date is the day that build went out, and a re-run of the
 * same commit shows the same date. Why not the build's clock: two builds of one commit would then
 * disagree, and a dev build would always say "today".
 *
 * Pure parts here; vite.config.ts asks git through Node and hands the result in as `__RELEASE__`.
 */
export type Release = { version: string; commit: string; date: string };

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

/** An ISO date-time (any offset) as the calendar day in Japan, `YYYY-MM-DD`; "" when unreadable. */
export function jstDay(iso: string): string {
  const ms = Date.parse(iso.trim());
  if (!Number.isFinite(ms)) return "";
  return new Date(ms + JST_OFFSET_MS).toISOString().slice(0, 10);
}

/** The release of the checkout git answers for (vite.config.ts at build time). */
export function gitRelease(run: Run, version: string): Release {
  const ask = (args: readonly string[]) => {
    try {
      return run("git", args).trim();
    } catch {
      return "";
    }
  };
  return {
    version,
    commit: ask(["rev-parse", "--short", "HEAD"]) || "nogit",
    date: jstDay(ask(["log", "-1", "--format=%cI", "HEAD"])),
  };
}

declare const __RELEASE__: Release | undefined;

/** This build's release (outside Vite, e.g. a tsx script, there is no define). */
export const RELEASE: Release =
  typeof __RELEASE__ === "object" && __RELEASE__ !== null
    ? __RELEASE__
    : { version: "0", commit: "nogit", date: "" };
