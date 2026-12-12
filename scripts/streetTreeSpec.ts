// Writes assets/trees/forms.json, the sizes scripts/blender/street_trees.py models the street trees to
// (src/world/streetTreeSpec.ts is the one definition; knowledge/street-trees.md).
// Run: just make-street-tree-model   (this script, oxfmt over the file, the texture, then Blender)
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { log } from "../src/log.ts";
import { TREE_MARKS, TREE_PIT, TREE_SPEC, TREE_SPEC_PATH } from "../src/world/streetTreeSpec.ts";

const file = join(import.meta.dirname, "..", TREE_SPEC_PATH);
await mkdir(dirname(file), { recursive: true });
await writeFile(file, `${JSON.stringify({ forms: TREE_SPEC, pit: TREE_PIT, marks: TREE_MARKS }, null, 2)}\n`);
log("street_tree_spec_written", { file: TREE_SPEC_PATH });
