import type { VectorTile } from "@mapbox/vector-tile";
import { describe, expect, it } from "vitest";
import { LocalFrame } from "../src/geo/frame";
import { latToTileY, lonToTileX, tileXToLon, tileYToLat } from "../src/geo/tiles";
import { RoadGraph, type RoadLine } from "../src/world/roads";
import { ROAD_TILE_ZOOM, roadLinesOfTile } from "../src/world/roadTiles";
import { ownPieces, stitchTileSeams } from "../src/world/tileSeams";

const EXTENT = 4096;
/** The buffer GSI's tiles carry round them, in tile units (about 10 m). */
const BUFFER = 80;
const [X, Y] = [58207, 25806];

type P = [number, number];
type Street = { points: P[]; props?: Record<string, number> };

/** A tile as GSI cuts it: every street that comes into its buffered square, in its own coordinates. */
function tileOf(streets: Street[], dx: number, dy: number, cut = (p: P): P => p): VectorTile {
  const features = streets.map(({ points, props }) => ({
    type: 2,
    properties: { ftCode: 2701, rdCtg: 3, rnkWidth: 2, ...props },
    loadGeometry: () => [
      points.map(([px, py]) => {
        const [x, y] = [px - dx * EXTENT, py - dy * EXTENT];
        const isInBuffer = Math.max(-x, x - EXTENT, -y, y - EXTENT) <= BUFFER;
        const [kx, ky] = isInBuffer ? [x, y] : cut([x, y]);
        return { x: kx, y: ky };
      }),
    ],
  }));
  return {
    layers: { road: { extent: EXTENT, length: features.length, feature: (i: number) => features[i] } },
  } as unknown as VectorTile;
}

/** The streets as the game reads them from the 2 × 2 tiles from (X, Y); points in tile (X, Y)'s units. */
function readTiles(streets: Street[], cut?: (dx: number) => (p: P) => P): RoadLine[] {
  const lines: RoadLine[] = [];
  for (const dy of [0, 1])
    for (const dx of [0, 1])
      lines.push(...roadLinesOfTile(tileOf(streets, dx, dy, cut?.(dx)), X + dx, Y + dy));
  return lines;
}

/** A line's points back in tile (X, Y)'s units, rounded to 0.01. */
const unitsOf = (line: RoadLine): P[] => {
  const out: P[] = [];
  const unit = (v: number) => Math.round(v * EXTENT * 100) / 100 + 0;
  for (let i = 0; i < line.coords.length; i += 2)
    out.push([
      unit(lonToTileX(line.coords[i], ROAD_TILE_ZOOM) - X),
      unit(latToTileY(line.coords[i + 1], ROAD_TILE_ZOOM) - Y),
    ]);
  return out;
};
const stitched = (streets: Street[], cut?: (dx: number) => (p: P) => P) =>
  stitchTileSeams(readTiles(streets, cut));
/** The points in either reading direction (GSI's lines have no direction). */
const isPath = (line: RoadLine, points: P[]) => {
  const own = JSON.stringify(unitsOf(line));
  return own === JSON.stringify(points) || own === JSON.stringify(points.toReversed());
};

const frame = new LocalFrame(tileYToLat(Y + 0.5, 16), tileXToLon(X + 1, 16), 0);
const graphOf = (lines: RoadLine[]) => new RoadGraph(lines, frame, () => {});
const lengthOf = (graph: RoadGraph) => graph.segments.reduce((sum, seg) => sum + seg.length, 0);

describe("ownPieces", () => {
  it("cuts a line to the tile, without the buffer's part", () => {
    expect(
      ownPieces(
        [
          [100, 100],
          [5000, 100],
        ],
        EXTENT,
      ),
    ).toEqual([
      [
        [100, 100],
        [4096, 100],
      ],
    ]);
  });

  it("drops a line that lies in the buffer only, or only touches the tile", () => {
    expect(
      ownPieces(
        [
          [4100, 0],
          [4200, 900],
        ],
        EXTENT,
      ),
    ).toEqual([]);
    expect(
      ownPieces(
        [
          [4096, 500],
          [4200, 500],
        ],
        EXTENT,
      ),
    ).toEqual([]);
  });

  it("leaves a line along the far edge to the next tile", () => {
    const along: P[] = [
      [4096, 100],
      [4096, 900],
    ];
    expect(ownPieces(along, EXTENT)).toEqual([]);
    expect(
      ownPieces(
        along.map(([x, y]): P => [x - EXTENT, y]),
        EXTENT,
      ),
    ).toHaveLength(1);
  });

  it("ends once on a point GSI drew on the edge", () => {
    expect(
      ownPieces(
        [
          [100, 100],
          [4096, 100],
          [4200, 300],
        ],
        EXTENT,
      ),
    ).toEqual([
      [
        [100, 100],
        [4096, 100],
      ],
    ]);
  });
});

describe("stitchTileSeams", () => {
  const crossing: P[] = [
    [3000, 1000],
    [3900, 1200],
    [4300, 1300],
    [6000, 1300],
  ];

  it("makes one line, with GSI's points, of a street that crosses a tile edge", () => {
    const lines = stitched([{ points: crossing }]);
    expect(lines).toHaveLength(1);
    expect(isPath(lines[0], crossing)).toBe(true);
    expect(graphOf(lines).segments).toHaveLength(1);
  });

  it("joins the cuts of two tiles whose buffers rounded the street a little differently", () => {
    // Tile 0 ends its copy two grid steps off the street's line.
    const lines = stitched(
      [
        {
          points: [
            [3900, 1200],
            [6000, 1300],
          ],
        },
      ],
      (dx) =>
        ([x, y]) =>
          dx === 0 ? [EXTENT + BUFFER, 1215] : [x, y],
    );
    expect(lines).toHaveLength(1);
    expect(
      isPath(lines[0], [
        [3900, 1200],
        [6000, 1300],
      ]),
    ).toBe(true);
  });

  it("keeps a bend GSI drew on the edge", () => {
    const bend: P[] = [
      [3500, 1000],
      [4096, 1000],
      [4096, 1600],
      [4500, 1600],
    ];
    const lines = stitched([{ points: bend }]);
    expect(lines).toHaveLength(1);
    expect(isPath(lines[0], bend)).toBe(true);
  });

  it("follows a street that goes over an edge and back, and across a corner", () => {
    const back: P[] = [
      [4000, 500],
      [4200, 700],
      [4000, 900],
    ];
    const corner: P[] = [
      [4000, 4050],
      [4110, 4090],
      [4200, 4300],
    ];
    const lines = stitched([{ points: back }, { points: corner }]);
    expect(lines).toHaveLength(2);
    expect(lines.some((l) => isPath(l, back))).toBe(true);
    expect(lines.some((l) => isPath(l, corner))).toBe(true);
  });

  it("closes a ring over an edge", () => {
    const ring: P[] = [
      [4000, 500],
      [4200, 500],
      [4200, 800],
      [4000, 800],
      [4000, 500],
    ];
    const graph = graphOf(stitched([{ points: ring }]));
    expect(lengthOf(graph)).toBeCloseTo(
      lengthOf(graphOf([{ ...stitched([{ points: ring }])[0], coords: coordsOf(ring) }])),
      1,
    );
  });

  it("keeps a junction on the edge: the side street ends on the street, as a node", () => {
    const main: P[] = [
      [3500, 2000],
      [4096, 2000],
      [4700, 2000],
    ];
    const side: P[] = [
      [4096, 2000],
      [4300, 2600],
    ];
    const graph = graphOf(stitched([{ points: main }, { points: side, props: { rnkWidth: 1 } }]));
    expect(graph.segments).toHaveLength(3);
    const degree = new Map<number, number>();
    for (const seg of graph.segments)
      for (const n of [seg.from, seg.to]) degree.set(n, (degree.get(n) ?? 0) + 1);
    expect([...degree.values()].toSorted()).toEqual([1, 1, 1, 3]);
  });

  it("does not join two streets of different widths, but keeps them connected", () => {
    const wide: P[] = [
      [3500, 700],
      [4096, 700],
    ];
    const narrow: P[] = [
      [4096, 700],
      [4700, 700],
    ];
    const lines = stitched([{ points: wide }, { points: narrow, props: { rnkWidth: 1 } }]);
    expect(lines.map((l) => l.width).toSorted()).toEqual([4.3, 9]);
    const [a, b] = graphOf(lines).segments;
    expect(new Set([a.from, a.to, b.from, b.to]).size).toBe(3);
  });

  it("keeps two streets that cross an edge side by side apart", () => {
    const at = (y: number): P[] => [
      [3500, y],
      [4700, y],
    ];
    const lines = stitched([{ points: at(1000) }, { points: at(1040) }]);
    expect(lines).toHaveLength(2);
    expect(lines.some((l) => isPath(l, at(1000)))).toBe(true);
    expect(lines.some((l) => isPath(l, at(1040)))).toBe(true);
  });

  it("lays each metre of street once: the network of cut tiles is the whole street's", () => {
    const streets: Street[] = [
      { points: crossing },
      {
        points: [
          [4096, 2000],
          [4096, 3000],
        ],
      },
      {
        points: [
          [2000, 3900],
          [2300, 4500],
        ],
      },
      {
        points: [
          [4150, 100],
          [4180, 600],
        ],
      },
    ];
    const whole = streets.map(({ points }) => ({
      ...readTiles([{ points: crossing }])[0],
      coords: coordsOf(points),
    }));
    const cut = graphOf(stitched(streets));
    expect(cut.segments).toHaveLength(whole.length);
    expect(lengthOf(cut)).toBeCloseTo(lengthOf(graphOf(whole)), 1);
  });

  it("changes none of the lines it is given (the tiles are cached)", () => {
    const lines = readTiles([
      { points: crossing },
      {
        points: [
          [100, 100],
          [200, 200],
        ],
      },
    ]);
    const before = JSON.stringify(lines);
    const out = stitchTileSeams(lines);
    expect(JSON.stringify(lines)).toBe(before);
    expect(out).toContain(lines.find((l) => l.coords.length === 4 && unitsOf(l)[0][0] === 100));
  });
});

function coordsOf(points: P[]): number[] {
  return points.flatMap(([x, y]) => [
    tileXToLon(X + x / EXTENT, ROAD_TILE_ZOOM),
    tileYToLat(Y + y / EXTENT, ROAD_TILE_ZOOM),
  ]);
}
