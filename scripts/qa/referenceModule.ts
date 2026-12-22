import { readFileSync } from "node:fs";
import { join } from "node:path";

// An old commit's source, for the scripts that run it in the page next to today's code: its imports
// rewritten so that the dev server can serve it from .qa/.

const ROOT = join(import.meta.dirname, "..", "..");

/** Where the game's names from before src/gpu (2026-12-13) live now. */
const OLD_PACKAGES: Readonly<Record<string, string>> = {
  three: "src/gpu/index.ts",
  "three/webgpu": "src/gpu/index.ts",
  "three/tsl": "src/gpu/shader.ts",
  "3d-tiles-renderer": "src/tiles/index.ts",
  "3d-tiles-renderer/three": "src/tiles/index.ts",
  "3d-tiles-renderer/plugins": "src/tiles/index.ts",
};

/** The file a relative import names, with its extension. */
function withExtension(path: string): string {
  const hasExtension = /\.(ts|js|json)$/.test(path);
  if (hasExtension) return path;
  for (const found of [`${path}.ts`, `${path}/index.ts`]) {
    try {
      readFileSync(join(ROOT, found));
      return found;
    } catch {
      // The next one.
    }
  }
  return `${path}.ts`;
}

/**
 * `source`, which was `file` (a path from the repository's root) in an old commit, with its relative
 * imports pointed at the tree served at `base` and three.js at src/gpu. `own` names what comes from
 * elsewhere instead: a specifier as the source spells it, and the address to put there.
 * Why the extension is spelled out: the dev server answers `src/gpu/scene` too, but as a second
 * module beside the game's `src/gpu/scene.ts`, with classes of its own that no `instanceof` matches.
 */
export function servedReference(
  source: string,
  file: string,
  base: string | URL,
  own: Readonly<Record<string, string>> = {},
): string {
  return source.replace(/\bfrom (["'])([^"'\n]+)\1/g, (written, _quote, specifier: string) => {
    if (Object.hasOwn(own, specifier)) return `from ${JSON.stringify(own[specifier])}`;
    const isOldPackage = Object.hasOwn(OLD_PACKAGES, specifier);
    const isRelative = specifier.startsWith(".");
    if (!isOldPackage && !isRelative) return written;
    const path = isOldPackage
      ? OLD_PACKAGES[specifier]
      : withExtension(new URL(specifier, `http://tree/${file}`).pathname.slice(1));
    return `from ${JSON.stringify(new URL(path, base).href)}`;
  });
}
