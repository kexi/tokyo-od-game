import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { compareVersions, notePath, releaseBody } from "../src/releaseNotes.ts";

/**
 * Prints the GitHub Release's text for a version from release-notes/<version>.{ja,en}.md
 * (`just release-notes 1.4.0 > notes.md`, then `gh release create v1.4.0 --notes-file notes.md`).
 * Without a version, the one in package.json. knowledge/release-version.md「リリースの手順」.
 */
const root = join(import.meta.dirname, "..");
const dir = join(root, "release-notes");
const version =
  process.argv[2] ??
  (JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { version: string }).version;
const versions = [
  ...new Set(
    readdirSync(dir)
      .map((name) => notePath(name)?.version)
      .filter((v): v is string => v !== undefined),
  ),
].sort(compareVersions);
if (!versions.includes(version)) {
  process.stderr.write(`release-notes/${version}.ja.md and .en.md are missing\n`);
  process.exit(1);
}
const previous = versions[versions.indexOf(version) + 1] ?? null;
const read = (locale: string) => readFileSync(join(dir, `${version}.${locale}.md`), "utf8");
process.stdout.write(releaseBody(version, { ja: read("ja"), en: read("en") }, previous));
