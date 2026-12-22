/**
 * Page-side JS that counts the render pipelines the game's renderer makes (src/gpu/pipelines.ts): it
 * wraps the GPUDevice's createRenderPipeline and createRenderPipelineAsync once, so each pipeline
 * adds 1 to `window.__pipelines.n`, its page time (performance.now()) to `.at`, what it was built for
 * to `.kinds` (pipelineKind), the material it was first built for to `.labels`, whether a frame had to
 * wait for it (made by a draw, not by compileAsync ahead of one) to `.sync` and the main thread's time
 * in the call (ms) to `.ms`, all at the same index. Evaluates to true once the wrap is in (false while
 * the page has no `window.__game.renderer` yet: call again). Used by memory-buildings.ts (--counts),
 * shader-prebuild.ts and perf-road-streaming.mjs.
 * Why the times as well as a count: a window (the first 30 s of a drive, the second round a moment)
 * counts its own from them.
 */
export const COUNT_PIPELINES = `(() => {
  const device = window.__game?.renderer?.device;
  if (!device) return false;
  if (device.__counted) return true;
  const c = (window.__pipelines ??= { n: 0, at: [], kinds: [], labels: [], sync: [], ms: [] });
  const kindOf = ${PIPELINE_KIND_SOURCE()};
  for (const name of ["createRenderPipeline", "createRenderPipelineAsync"]) {
    const make = device[name].bind(device);
    device[name] = (descriptor) => {
      const at = performance.now();
      const made = make(descriptor);
      c.n++; c.at.push(at); c.kinds.push(kindOf(descriptor)); c.labels.push(descriptor.label ?? "");
      c.sync.push(name === "createRenderPipeline"); c.ms.push(performance.now() - at);
      return made;
    };
  }
  device.__counted = true;
  return true;
})()`;

/** The kinds a pipeline is counted under, for the shadow pass with "shadow:" in front. */
export const PIPELINE_KINDS = ["facade", "farFacade", "road", "instanced", "other"] as const;

/** What pipelineKind reads of a GPURenderPipelineDescriptor. */
type Descriptor = {
  label?: string;
  vertex?: { buffers?: Iterable<{ stepMode?: string } | null> };
  fragment?: { targets: Iterable<unknown> };
};

/**
 * What a render pipeline was built for, from its descriptor: the near town's façade, the far
 * skyline's, a street's or the ground's surface (StreetMaterial), any other instanced draw (street
 * furniture, lamps, trees), or other; "shadow:" in front when it draws no colour. By the label, which
 * is the name or the program key of the first material that asked for it: materials whose program and
 * fixed state are the same share one pipeline, the shadow pass's most of all.
 * Exported as a function for the tests; COUNT_PIPELINES puts its source in the page.
 */
export function pipelineKind(descriptor: Descriptor): string {
  const label = descriptor.label ?? "";
  const isShadow = [...(descriptor.fragment?.targets ?? [])].length === 0;
  const prefix = isShadow ? "shadow:" : "";
  if (label.includes("plateau-facade")) return `${prefix}facade`;
  if (label.includes("far-facade")) return `${prefix}farFacade`;
  if (label.includes(":street-")) return `${prefix}road`;
  const isInstanced = [...(descriptor.vertex?.buffers ?? [])].some((b) => b?.stepMode === "instance");
  return prefix + (isInstanced ? "instanced" : "other");
}

/** pipelineKind's source, as page-side JS (the TS types are gone once tsx has loaded this file). */
function PIPELINE_KIND_SOURCE(): string {
  return pipelineKind.toString();
}

/** The pipelines of `kinds` whose time in `at` is inside [from, to), counted by kind. */
export function countKinds(
  at: readonly number[],
  kinds: readonly string[] | undefined,
  from: number,
  to: number,
): Record<string, number> {
  const out: Record<string, number> = {};
  for (let i = 0; i < at.length; i++) {
    const isInside = at[i] >= from && at[i] < to;
    if (!isInside) continue;
    const kind = kinds?.[i] ?? "?";
    out[kind] = (out[kind] ?? 0) + 1;
  }
  return out;
}
