import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { readReviews } from "./readReviews.ts";
import { readViewTable } from "./readViewTable.ts";
import { panoramaTables } from "./panoramaViews.ts";
import { isCompleteRun } from "./runRecord.ts";
import { loadsOf, loadLook, shotKey, shotKeys, type ViewTable } from "./viewTable.ts";

const areas: Record<string, string> = {
  "tokyo-junctions": "東京駅周辺の信号交差点",
  central: "丸の内・水道橋",
  shinjuku: "新宿",
  koenji: "高円寺",
  lanes: "東京の路地・交差点",
  trees: "戸越・表参道・外苑・青山",
  "chiba-station": "千葉駅・富士見",
  "chiba-street": "千葉の街路・モノレール",
  "chiba-port": "亥鼻・千葉港・踏切",
};

// Keep the machine-readable shot keys in URLs and review logs.
const placeNames: Record<string, string> = {
  "view-yaesu": "八重洲中央口前",
  "view-otemachi": "大手町駅前",
  "view-gofuku": "呉服橋",
  "citylook-marunouchi-3chome": "丸の内三丁目",
  "citylook-marunouchi-plaza": "東京駅 丸の内駅前広場",
  "citylook-suidobashi-hakusan": "水道橋 白山通り",
  "poles-marunouchi-naka": "丸の内仲通り",
  "roads-junction-driver": "丸の内 交差点",
  "citylook-shinjuku-shinjuku-dori": "新宿通り",
  "kerbside-shinjuku-alley": "新宿 路地の設備",
  "kerbside-shinjuku-mix": "新宿 路肩",
  "signboards-shinjuku-lane": "新宿 路地の看板",
  "signboards-shinjuku-avenue": "新宿 大通りの看板",
  "citylook-koenji-south": "高円寺 南口",
  "kerbside-koenji-lane": "高円寺 路地の設備",
  "kerbside-koenji-bikes": "高円寺 駐輪場",
  "signboards-koenji-station": "高円寺 駅前",
  "signboards-koenji-lane": "高円寺 路地の看板",
  "kerbside-koenji-road": "高円寺 南口の路肩",
  "poles-koenji-lane": "高円寺 路地の電柱",
  "poles-koenji-street": "高円寺 通り沿い",
  "poles-koenji-junction": "高円寺 交差点",
  "poles-asakusa-lane": "浅草 路地",
  "poles-asakusa-street": "浅草 通り沿い",
  "kerbside-setagaya-corner": "世田谷 街角",
  "kerbside-setagaya-machines": "世田谷 自動販売機",
  "roads-jiyugaoka-crossing": "自由が丘 横断歩道",
  "signboards-togoshi-ginza": "戸越銀座",
  "signboards-omotesando-avenue": "表参道 店頭の看板",
  "trees-omotesando-driver": "表参道 車道",
  "trees-omotesando-walk": "表参道 歩道",
  "trees-gaien-driver": "外苑 車道",
  "trees-gaien-walk": "外苑 歩道",
  "trees-aoyama-driver": "青山 並木道",
  "chiba-station-east-plaza": "千葉駅 東口広場",
  "chiba-plaza-foot": "千葉駅 広場の歩道",
  "chiba-ref-station-east": "千葉駅 東口",
  "chiba-ref-ekimae-odori": "駅前大通り 歩道",
  "chiba-ref-fujimi": "富士見本通り",
  "chiba-ekimae-odori-driver": "駅前大通り 車道",
  "chiba-myoken-driver": "妙見通り",
  "chiba-fujimi-walk": "富士見 店舗前",
  "chiba-sakae-nakadori-walk": "栄町 仲通り",
  "chiba-monorail-under": "モノレール 高架下",
  "chiba-monorail-train": "モノレール 車両",
  "chiba-inohana-slope": "亥鼻 坂道",
  "chiba-chiba-castle": "千葉城 正面",
  "chiba-chiba-castle-east": "千葉城 東側",
  "chiba-port-tower": "千葉港 倉庫沿い",
  "chiba-port-tower-ne": "ポートタワー 北東",
  "chiba-ref-port-tower": "ポートパーク",
  "chiba-crossing-close": "踏切付近",
};

/** An old file can have the same name after editing coordinates, time or a heading. */
export function matchesCapture(meta: unknown, table: ViewTable, round: number, key: string) {
  for (const load of loadsOf(table)) {
    const view = load.session.views.find((v) => shotKey(load, v) === key);
    if (!view || view.camera !== "pedestrian" || !view.at) continue;
    const look = loadLook(table, load);
    const shot = meta as {
      table?: string;
      round?: number;
      shot?: string;
      image?: string;
      view?: typeof view;
      look?: typeof look;
      settled?: { isSettled?: boolean };
    };
    const actual = shot?.view;
    return (
      shot?.table === table.name &&
      shot.round === round &&
      shot.shot === key &&
      shot.image === key + ".jpg" &&
      shot.settled?.isSettled === true &&
      actual?.camera === view.camera &&
      actual.at?.lat === view.at.lat &&
      actual.at.lon === view.at.lon &&
      actual.at.headingDeg === view.at.headingDeg &&
      actual.at.lookAheadM === view.at.lookAheadM &&
      actual.eyeHeightM === view.eyeHeightM &&
      shot.look?.weather === look.weather &&
      shot.look.time === look.time &&
      shot.look.seed === look.seed &&
      shot.look.moment === look.moment
    );
  }
  return false;
}

export function collected(root: string, table: ViewTable) {
  const dir = join(root, "views", table.name);
  const expected = shotKeys(table);
  const found = existsSync(dir) ? readdirSync(dir).filter((f) => /^round-\d+$/.test(f)) : [];
  const rounds = found
    .filter((folder) => {
      const record = join(dir, folder, "run.json");
      if (!existsSync(record)) return false;
      const run = JSON.parse(readFileSync(record, "utf8"));
      return (
        run.table === table.name &&
        run.round === Number(folder.slice(6)) &&
        isCompleteRun(run, expected) &&
        expected.every((id) => {
          const json = join(dir, folder, id + ".json");
          return (
            (statSync(join(dir, folder, id + ".jpg"), { throwIfNoEntry: false })?.size ?? 0) > 0 &&
            existsSync(json) &&
            matchesCapture(JSON.parse(readFileSync(json, "utf8")), table, run.round, id)
          );
        })
      );
    })
    .toSorted((a, b) => Number(a.slice(6)) - Number(b.slice(6)));
  const newest = Math.max(0, ...found.map((name) => Number(name.slice(6))));
  return { rounds, newest };
}

export function albumTables() {
  return [...panoramaTables(), readViewTable("tokyo-junctions")];
}

function album(root: string) {
  return albumTables().flatMap((table) => {
    const { rounds, newest } = collected(root, table);
    const last = readReviews(table, join(root, "reviews", table.name), join(root, "views", table.name));
    const latest = last?.diffs.at(-1);
    const open = latest ? [...latest.new, ...latest.kept, ...latest.carried] : [];
    const pending = !last || newest !== last.round || last.round !== Number(rounds.at(-1)?.slice(6));
    const status =
      pending || (last.verdict === "converged" && !rounds.some((r) => Number(r.slice(6)) === last.round - 1))
        ? "未判定"
        : last.verdict === "converged"
          ? "収束"
          : last.verdict === "escalate"
            ? "再設計"
            : "確認継続";
    return loadsOf(table).flatMap((load) =>
      load.session.views.flatMap((v) => {
        const at = v.camera === "pedestrian" ? v.at : undefined;
        if (!at || at.headingDeg !== 0) return [];
        const area = areas[table.name.replace(/^panorama-/, "")] ?? table.name;
        const rain = loadLook(table, load).weather === "rain";
        const stem = shotKey(load, v).slice(0, -3);
        const notes = pending
          ? []
          : open
              .filter((f) => f.view.startsWith(stem))
              .map((f) => ({
                angle: f.view.slice(-3),
                severity: f.severity,
                text: f.finding,
              }));
        return [
          {
            area,
            place: placeNames[v.id.replace(/(?:-rain)?-000$/, "")] ?? v.id,
            table: table.name,
            rounds,
            status,
            rain,
            stem,
            notes,
            lat: at.lat,
            lon: at.lon,
          },
        ];
      }),
    );
  });
}

const isMain = import.meta.url === pathToFileURL(process.argv[1] ?? "").href;
if (isMain) {
  const root = join(import.meta.dirname, "../..", ".qa");
  const data = album(root);
  const template = readFileSync(join(import.meta.dirname, "panoramaAlbum.html"), "utf8");
  const file = join(root, "panorama.html");
  mkdirSync(root, { recursive: true });
  writeFileSync(
    file,
    template.replace("/*DATA*/", () => JSON.stringify(data).replaceAll("<", "\\u003c")),
  );
  const available = data.filter((s) => s.rounds.length);
  const pending = [...new Set(data.filter((s) => s.status !== "収束").map((s) => s.table))];
  if (process.argv.includes("--require-converged") && pending.length) process.exitCode = 1;
  process.stdout.write(
    JSON.stringify({
      file,
      sets: available.length,
      pending,
      openNotes: data.flatMap((s) => s.notes).length,
      shots: available.length * 6,
      sites: new Set(available.map((s) => [s.lat, s.lon].join(","))).size,
    }) + "\n",
  );
}
