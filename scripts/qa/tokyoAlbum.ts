import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { readReviews } from "./readReviews.ts";
import { isCompleteRun } from "./runRecord.ts";
import { checkRound, rounds, streetViewLink } from "./tokyoSurvey.ts";
import { bearing, elevation, readStations, tableFor, TOKYO_DIR, TOKYO_TABLES } from "./tokyoViews.ts";
import { loadLook, loadsOf, parseViewTable, shotKey, shotKeys, type ViewTable } from "./viewTable.ts";

const root = join(TOKYO_DIR, "..");
const sites = readStations();
const json = (file: string) => JSON.parse(readFileSync(file, "utf8"));
const auxiliary = (name: string) => parseViewTable(json(join(import.meta.dirname, "views", name + ".json")));
const numberOf = (folder: string) => Number(folder.slice(6));
const names: Record<string, string> = {
  "tokyo-west": "丸の内側",
  "tokyo-east": "八重洲側",
  "tokyo-oblique": "八重洲側の別角度",
  winter: "冬景",
};
const pending: string[] = [];
const labels: Record<string, string> = {
  driver: "運転席",
  tread: "轍",
  crossing: "交差点俯瞰",
  reverse: "歩道から",
  station: "駅前の運転席",
  sidewalk: "歩道",
  fall: "昼の降雪",
  pack: "雪上がり",
  night: "夜の降雪",
  dusk: "夕方の降雪",
};

function collect(table: ViewTable) {
  const { name } = table;
  const dir = join(root, "views", name);
  const folders = readdirSync(dir)
    .filter((f) => /^round-\d+$/.test(f))
    .toSorted((a, b) => numberOf(a) - numberOf(b));
  const main = TOKYO_TABLES.find((k) => k === name);
  const expected = shotKeys(table);
  const runs = main ? rounds(main) : folders.filter((f) => existsSync(join(dir, f, "run.json")));
  const complete = runs
    .filter((folder) => {
      const run = json(join(dir, folder, "run.json"));
      return (
        run.table === name &&
        run.round === numberOf(folder) &&
        isCompleteRun(run, expected) &&
        run.shots.length === expected.length
      );
    })
    .toSorted((a, b) => numberOf(a) - numberOf(b));
  const first = complete.at(0),
    latest = complete.at(-1);
  if (!first || !latest) throw new Error("撮影が完了していません " + name);
  const pair = [...new Set([first, latest])];
  if (main) for (const folder of pair) checkRound(main, numberOf(folder), sites);

  // A newly started run invalidates the preceding verdict, even before run.json exists.
  const review = readReviews(table, join(root, "reviews", name), dir);
  const current =
    review &&
    latest === folders.at(-1) &&
    review.round === numberOf(latest) &&
    (review.verdict !== "converged" || complete.some((f) => numberOf(f) === review.round - 1));
  const status = current
    ? { converged: "収束", continue: "確認継続", escalate: "再設計" }[review.verdict]
    : "未判定";
  const converged = current && review.verdict === "converged";
  if (!converged) pending.push(name);
  const diff = current ? review.diffs.at(-1) : null;
  const open = diff ? [...diff.new, ...diff.kept, ...diff.carried] : [];
  return loadsOf(table).flatMap((load) =>
    load.session.views.map((view) => {
      const key = shotKey(load, view);
      const frames = pair.map((folder) => {
        const shot = json(join(dir, folder, key + ".json"));
        const camera = shot.scene.camera;
        const { x, y, z } = camera.forward;
        const { lat, lon, h } = camera.geo;
        const heading = bearing(x, z),
          pitch = elevation(y, Math.hypot(x, z));
        const valid =
          shot.table === name &&
          shot.shot === key &&
          shot.image === key + ".jpg" &&
          shot.round === numberOf(folder) &&
          shot.settled?.isSettled &&
          camera.isPlaced &&
          isDeepStrictEqual(shot.view, view) &&
          isDeepStrictEqual(shot.look, loadLook(table, load)) &&
          shot.scene.weather === shot.look.weather &&
          [lat, lon, h, heading, pitch, camera.fovDeg].every(Number.isFinite) &&
          statSync(join(dir, folder, shot.image)).size > 2000;
        if (!valid) throw new Error("撮影条件を確認してください " + name + "/" + folder + "/" + key);
        const frame = {
          src: ["views", name, folder, shot.image].join("/"),
          round: shot.round,
          lat,
          lon,
          h,
          heading,
          pitch,
          fov: camera.fovDeg,
        };
        return { ...frame, panorama: main ? streetViewLink(frame, table.defaults) : undefined };
      });
      const winter = name === "winter";
      const side = winter ? (load.session.id === "chiba" ? "千葉" : "丸の内") : names[name];
      const title = winter
        ? [side, labels[load.look!.id], labels[view.id]].join(" · ")
        : main
          ? view.id + " · " + side
          : view.id.slice(0, 4) + (view.id.endsWith("-road") ? " · 通りの方向" : " · 別地点から同じ棟");
      const building = view.note?.startsWith("bldg_") ? view.note : null;
      return {
        id: winter ? key : view.id,
        title,
        group: names[name],
        status,
        frames,
        building,
        notes: open.filter((f) => f.view === key).map((f) => f.finding),
      };
    }),
  );
}
const data = {
  points: TOKYO_TABLES.flatMap((name) => collect(tableFor(name, sites))).toSorted((a, b) =>
    a.id.localeCompare(b.id),
  ),
  winter: collect(auxiliary("winter")),
  angles: collect(auxiliary("tokyo-oblique")),
};
const file = join(root, "tokyo500.html");
const template = readFileSync(join(import.meta.dirname, "tokyoAlbum.html"), "utf8");
const payload = JSON.stringify(data).replaceAll("<", "\\u003c");
writeFileSync(
  file,
  template.replace("/*DATA*/", () => payload),
);
process.stdout.write(
  JSON.stringify({
    file,
    points: data.points.length,
    winter: data.winter.length,
    angles: data.angles.length,
    pending,
  }) + "\n",
);
const unfinished = process.argv.includes("--require-converged") && pending.length > 0;
if (unfinished) process.exitCode = 1;
