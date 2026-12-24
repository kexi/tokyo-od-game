# /// script
# requires-python = ">=3.12"
# dependencies = ["numpy>=2", "matplotlib>=3.9"]
# ///
"""Measures how far this Mac app's streets are from the web game's, place by place.

Reads what native/tools/SharedRoads.cpp wrote (both road sets from the same tiles) and writes
`compare.json` and one overlay picture a place:

    uv run scripts/sharedRoads/compare.py OUT_DIR name[:title]=file.json ...

Streets are compared by samples about 2 m apart inside one window round the centre. A sample's
counterpart is the nearest street of the other side within MATCH_M running the same way (30°).
"""

import json
import math
import sys
from collections import Counter, defaultdict
from itertools import pairwise
from pathlib import Path

import matplotlib
import numpy as np

matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.collections import LineCollection
from matplotlib.lines import Line2D

# Each side moves a street by 4 m at most (FIT_MAX_SHIFT), so one street is at most twice that apart.
MATCH_M = 8.0
PARALLEL = math.cos(math.radians(30))
STEP_M = 2.0
# Native paints lines to 740 m from the centre; the web's tiles end at the nine's edge.
WINDOW_M = 700.0
EDGE_M = 40.0
RAISED_M = 2.5
WIDTH_OFF_M = 0.5
# Two lines this near each other, running the same way, are one street laid twice.
TWICE_M = 0.5
# Two streets meeting at more than this turn back on each other: the ends of a street laid twice.
FOLD_DEG = 150.0
KINDS = ("edge", "centre", "lane", "median")
WEB, NATIVE, UNDERPASS = "#0067c0", "#e8590c", "#ffe0cc"
START_LAT, START_LON = 35.68075, 139.76345


def project(lon, lat):
    """native/src/Core.hpp project(): metres east and south of 東京駅."""
    lon, lat = np.asarray(lon, float), np.asarray(lat, float)
    s = np.sin(np.radians(lat))
    x = (lon - START_LON) * 111319.490793 * np.cos(np.radians(lat)) / np.sqrt(1 - 0.00669438 * s * s)
    return np.stack([x, -(lat - START_LAT) * 110946.0], axis=-1)


def tile_corner(x, y, zoom=16):
    n = 2**zoom
    lat = math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * y / n))))
    return project(x / n * 360 - 180, lat)


class Window:
    def __init__(self, data):
        c = data["centre"]
        self.centre = np.array([c["x"], c["z"]])
        keys = [tuple(map(int, t["tile"].split("-"))) for t in data["tiles"] if t["lod"] == 0]
        xs, ys = [k[0] for k in keys], [k[1] for k in keys]
        self.lo = tile_corner(min(xs), min(ys)) + EDGE_M
        self.hi = tile_corner(max(xs) + 1, max(ys) + 1) - EDGE_M

    def holds(self, p):
        near = np.hypot(*(p - self.centre).T) <= WINDOW_M
        return near & np.all((p >= self.lo) & (p <= self.hi), axis=-1)


class Side:
    """One road set as straight pieces and the samples along them."""

    def __init__(self):
        self.a, self.b, self.street, self.at = [], [], [], []
        self.streets = []

    def add(self, pts, info):
        street = len(self.streets)
        self.streets.append(info)
        s = 0.0
        for p, q in pairwise(pts):
            d = float(np.hypot(*(q - p)))
            if d < 1e-6:
                continue
            self.a.append(p)
            self.b.append(q)
            self.street.append(street)
            self.at.append(s)
            s += d
        info["length"] = s

    def finish(self, window):
        self.a, self.b = np.array(self.a), np.array(self.b)
        self.street, self.at = np.array(self.street), np.array(self.at)
        self.len = np.hypot(*(self.b - self.a).T)
        self.dir = (self.b - self.a) / self.len[:, None]
        n = np.maximum(1, np.round(self.len / STEP_M)).astype(int)
        piece = np.repeat(np.arange(len(n)), n)
        k = np.concatenate([np.arange(m) for m in n])
        along = (k + 0.5) / n[piece] * self.len[piece]
        p = self.a[piece] + self.dir[piece] * along[:, None]
        keep = window.holds(p)
        self.p, self.piece = p[keep], piece[keep]
        self.weight = (self.len[piece] / n[piece])[keep]
        self.s = (self.at[piece] + along)[keep]
        return self


def drawn_twice(side):
    """Which samples lie on a street already laid by an earlier one (GSI's tiles overlap at their edges)."""
    out = np.zeros(len(side.p), bool)
    normal = np.stack([side.dir[:, 1], -side.dir[:, 0]], axis=1)
    for i in range(0, len(side.p), 400):
        piece = side.piece[i : i + 400]
        rel = side.p[i : i + 400][:, None] - side.a[None]
        t = np.einsum("ijk,jk->ij", rel, side.dir)
        off = np.abs(np.einsum("ijk,jk->ij", rel, normal))
        over = (t >= 0) & (t <= side.len) & (off < TWICE_M) & (np.abs(side.dir[piece] @ side.dir.T) > 0.97)
        out[i : i + 400] = (over & (side.street[None] < side.street[piece][:, None])).any(axis=1)
    return out


def match(side, other):
    """For each sample: the other side's piece, the distance, how far along its street, and the way."""
    n = len(side.p)
    piece, gap = np.full(n, -1), np.full(n, np.inf)
    loose = np.full(n, np.inf)
    for i in range(0, n, 400):
        p, d = side.p[i : i + 400], side.dir[side.piece[i : i + 400]]
        rel = p[:, None] - other.a[None]
        t = np.clip(np.einsum("ijk,jk->ij", rel, other.dir), 0, other.len)
        off = np.hypot(*np.moveaxis(rel - other.dir[None] * t[..., None], -1, 0))
        loose[i : i + 400] = off.min(axis=1)
        off[np.abs(d @ other.dir.T) < PARALLEL] = np.inf
        best = off.argmin(axis=1)
        piece[i : i + 400] = best
        gap[i : i + 400] = off[np.arange(len(p)), best]
    found = gap <= MATCH_M
    d = side.dir[side.piece]
    along = np.clip(np.einsum("ij,ij->i", side.p - other.a[piece], other.dir[piece]), 0, other.len[piece])
    way = np.sign(np.einsum("ij,ij->i", d, other.dir[piece]))
    return {"piece": piece, "gap": gap, "found": found, "loose": loose, "s": other.at[piece] + along, "way": way}


def web_pieces(line, gaps):
    """roadSurface.ts longitudinal(): the stretches of a line really painted."""
    a0, z0 = line["from"], line["to"]
    pieces = [[a0, z0]]
    if line["dash"]:
        pieces, s = [], a0
        pitch = line["dash"]["length"] + line["dash"]["gap"]
        while s + 1 < z0:
            pieces.append([s, min(s + line["dash"]["length"], z0)])
            s += pitch
    out = []
    for a, z in pieces:
        for c0, c1 in gaps:
            if a >= c0 and z <= c1:
                a = z
            elif a < c0 and z > c1:
                out.append((a, c0))
                a = c1
            elif a < c1 and z > c1:
                a = c1
            elif a < c0 and z > c0:
                z = c0
        out.append((a, z))
    return [(a, z) for a, z in out if z - a >= 0.1]


def web_kind(line, section, two_way):
    middle = two_way and section["median"] > 0 and abs(abs(line["offset"]) - section["median"] / 2) < 1e-6
    return "median" if line["kind"] == "edge" and middle else line["kind"]


def web_side(data, window):
    side, web = Side(), data["web"]
    segments = web["network"]["graph"]["segments"]
    for seg, plan, now, lon_lat in zip(segments, web["plans"], web["now"], web["lonLat"], strict=True):
        # GSI's own 高速道路 lines at 階層 0 stay in the web's graph without its decks, but are never laid as
        # a street (roadClass.ts usesGroundSurface): the expressway is not compared here.
        if seg["line"]["kind"] == "highway":
            continue
        section = seg["section"]
        lanes, oneway = section["lanes"], now["oneway"]
        lines = defaultdict(list)
        for line in plan["lines"]:
            style = (line["colour"], "dashed" if line["dash"] else "solid")
            lines[web_kind(line, section, oneway == 0)].append(
                {
                    "offset": line["offset"],
                    "style": style,
                    "span": (line["from"], line["to"]),
                    "painted": web_pieces(line, plan["gaps"]),
                }
            )
        pts = project(*np.array(lon_lat).T)
        side.add(
            pts,
            {
                "pts": pts,
                "f": 0 if oneway == -1 else lanes,
                "b": 0 if oneway == 1 else lanes,
                "width": section["carriageway"],
                "basis": section["basis"],
                "lines": dict(lines),
                "rule": {k: v[0]["style"] for k, v in lines.items()},
                "gaps": plan["gaps"],
                "tunnel": bool(seg["line"].get("tunnel")),
                "bridge": bool(seg["line"].get("bridge")),
                "gsi": seg["line"]["width"],
                "fit": (seg.get("plateau") or {}).get("source", "lod2") if seg.get("plateau") else None,
                "ends": (seg["from"], seg["to"]),
            },
        )
    degree = {node: len(ids) for node, ids in web["network"]["graph"]["nodes"]}
    return side.finish(window), degree


def native_rule(r):
    """Geometry.cpp roadway(): which lines a street of this width and these lanes gets, before trimming."""
    out = {}
    if r["width"] >= 4.6:
        out["edge"] = ("white", "solid")
    lanes = r["forward"] + r["backward"]
    if r["width"] < 5.9 or lanes < 2:
        return out
    has_centre = r["forward"] > 0 and r["backward"] > 0
    if has_centre and r["median"] > 0:
        out["median"] = ("white", "solid")
    elif has_centre:
        out["centre"] = ("yellow" if r["noOvertake"] else "white", "solid")
    # `forward == i` for i in 1..lanes-1 is the centre; what is left are the lane lines.
    if lanes - 1 - int(has_centre) > 0:
        out["lane"] = ("yellow", "solid") if r["noChange"] else ("white", "dashed")
    return out


def native_side(data, window):
    side = Side()
    for r in data["native"]["roads"]:
        if r["deck"] or r["connector"]:
            continue
        a, b = np.array(r["a"]), np.array(r["b"])
        lines = defaultdict(list)
        grouped = defaultdict(list)
        for line in r["lines"]:
            style = ("yellow" if line["yellow"] else "white", "dashed" if line["dashed"] else "solid")
            grouped[(line["kind"], line["offset"], style)].append((line["from"], line["to"]))
        for (kind, offset, style), spans in grouped.items():
            whole = (min(s[0] for s in spans), max(s[1] for s in spans))
            lines[kind].append({"offset": offset, "style": style, "span": whole, "painted": spans})
        side.add(
            np.array([a, b]),
            {
                **{k: r[k] for k in ("name", "underpass", "tunnel", "elevation", "bridge", "fitted", "median")},
                "pts": np.array([a, b]),
                "f": r["forward"],
                "b": r["backward"],
                "width": r["width"],
                "lines": dict(lines),
                "rule": native_rule(r),
                "chain": r["chain"],
                "ends": (r["from"], r["to"]),
                "gsi": r["surveyWidth"],
            },
        )
    degree = {i: n["degree"] for i, n in enumerate(data["native"]["nodes"])}
    return side.finish(window), degree


def kinks(side, degree, window):
    """The change of direction (degrees) at every point that is no junction."""
    out, ends = [], defaultdict(list)
    for street in side.streets:
        pts = street["pts"]
        d = np.diff(pts, axis=0)
        keep = np.hypot(*d.T) > 1e-6
        d = d[keep] / np.hypot(*d[keep].T)[:, None]
        if len(d) == 0:
            continue
        inner = pts[1:][keep][:-1]
        for p, u, v in zip(inner, d[:-1], d[1:], strict=True):
            out.append((p, math.degrees(math.acos(np.clip(u @ v, -1, 1)))))
        ends[street["ends"][0]].append((pts[0], d[0]))
        ends[street["ends"][1]].append((pts[-1], -d[-1]))
    for node, rays in ends.items():
        if degree.get(node) == 2 and len(rays) == 2:
            u, v = rays[0][1], rays[1][1]
            out.append((rays[0][0], math.degrees(math.acos(np.clip(-(u @ v), -1, 1)))))
    p = np.array([o[0] for o in out])
    angle = np.array([o[1] for o in out])
    inside = window.holds(p)
    p, angle = p[inside], angle[inside]
    folds = int((angle > FOLD_DEG).sum())
    p, angle = p[angle <= FOLD_DEG], angle[angle <= FOLD_DEG]
    top = angle.argmax()
    return {
        "folds": folds,
        "maxDeg": float(angle[top]),
        "at": [float(v) for v in p[top]],
        "over10": int((angle > 10).sum()),
        "over30": int((angle > 30).sum()),
        "over60": int((angle > 60).sum()),
    }


def state(lines, kind, s):
    """The style of `kind` painted across `s` metres along, or None (a dashed line counts between dashes)."""
    for line in lines.get(kind, []):
        a, z = line["span"]
        if a <= s <= z:
            return line["style"]
    return None


def in_gap(gaps, s):
    return any(a <= s <= z for a, z in gaps)


def painted(side, window):
    out = dict.fromkeys(KINDS, 0.0)
    for i, street in enumerate(side.streets):
        pieces = np.flatnonzero(side.street == i)
        if len(pieces) == 0:
            continue
        for kind, lines in street["lines"].items():
            for line in lines:
                for a, z in line["painted"]:
                    for m0 in np.arange(a, z, STEP_M):
                        m1 = min(m0 + STEP_M, z)
                        s = (m0 + m1) / 2
                        k = pieces[max(0, np.searchsorted(side.at[pieces], s, "right") - 1)]
                        p = side.a[k] + side.dir[k] * (s - side.at[k])
                        if window.holds(p[None])[0]:
                            out[kind] += m1 - m0
    return out


def quantiles(gap):
    return {"median": float(np.median(gap)), "p90": float(np.quantile(gap, 0.9)), "max": float(gap.max())}


def source_reason(centrelines, p, d):
    """What GSI's own centreline nearest to p, running the same way, says of the street."""
    rel = p - centrelines["a"]
    t = np.clip(np.einsum("ij,ij->i", rel, centrelines["d"]), 0, centrelines["len"])
    off = np.hypot(*(rel - centrelines["d"] * t[:, None]).T)
    off[np.abs(centrelines["d"] @ d) < PARALLEL] = np.inf
    k = off.argmin()
    return centrelines["props"][k] if off[k] <= MATCH_M else None


def centrelines_of(data):
    a, b, props = [], [], []
    for f in data["web"]["centrelines"]:
        for ring in f["rings"]:
            pts = project(*np.array(ring).T)
            for p, q in pairwise(pts):
                if np.hypot(*(q - p)) > 1e-6:
                    a.append(p)
                    b.append(q)
                    props.append(f)
    a, b = np.array(a), np.array(b)
    length = np.hypot(*(b - a).T)
    return {"a": a, "d": (b - a) / length[:, None], "len": length, "props": props}


def one_sided(side, matched, centrelines, is_native):
    """Metres with no counterpart, by reason, and the streets most of whose length has none."""
    metres, streets = Counter(), Counter()
    total, missing = defaultdict(float), defaultdict(float)
    reasons = defaultdict(Counter)
    for i in range(len(side.p)):
        street = side.streets[side.street[side.piece[i]]]
        key = street.get("chain", int(side.street[side.piece[i]]))
        w = float(side.weight[i])
        total[key] += w
        if matched["found"][i]:
            continue
        missing[key] += w
        props = source_reason(centrelines, side.p[i], side.dir[side.piece[i]])
        if is_native and street["underpass"]:
            why = "underpass (native cuts it out of the ground)"
        elif is_native and street["elevation"] > 0:
            why = "raised street bridge (GSI 階層 1 or more)"
        elif matched["loose"][i] <= MATCH_M:
            why = "a street of the other side within 8 m, but more than 30° off (corners, junction links)"
        elif props is None:
            why = "no GSI centreline under it"
        else:
            why = f"GSI ftCode {props['ftCode']} rdCtg {props['rdCtg']} lvOrder {props.get('lvOrder', 0)}"
        metres[why] += w
        reasons[key][why] += w
    for key, m in missing.items():
        if m > 0.5 * total[key]:
            streets[reasons[key].most_common(1)[0][0]] += 1
    return {
        "metres": sum(metres.values()),
        "ofMetres": float(side.weight.sum()),
        "streets": sum(streets.values()),
        "byReasonM": {k: round(v) for k, v in metres.most_common()},
        "byReasonStreets": dict(streets.most_common()),
    }


def compare(name, data):
    window = Window(data)
    web, web_degree = web_side(data, window)
    native, native_degree = native_side(data, window)
    to_native, to_web = match(web, native), match(native, web)
    # A bridge raised over a street is not that street: beside one, it is only the web's own where the two
    # lie as near as a street's two copies do (the web keeps the raised ends of the river bridges).
    raised = np.array([n["elevation"] > 0 for n in native.streets])[native.street[native.piece]]
    to_web["found"] &= ~raised | (to_web["gap"] <= RAISED_M)
    # The ground streets: neither side's tunnel, underpass nor raised bridge.
    flags = [n["underpass"] or n["elevation"] > 0 for n in native.streets]
    off_ground = np.array(flags)[native.street[to_native["piece"]]]
    web_tunnel = np.array([w["tunnel"] for w in web.streets])[web.street[web.piece]]
    web_twice, native_twice = drawn_twice(web), drawn_twice(native)
    ground = to_native["found"] & ~off_ground & ~web_tunnel & ~web_twice
    native_ground = to_web["found"] & ~np.array(flags)[native.street[native.piece]]

    tally = Counter()
    lines_painted, lines_rule = defaultdict(Counter), defaultdict(Counter)
    lane_pairs, width_diff = Counter(), []
    for i in np.flatnonzero(ground):
        w = float(web.weight[i])
        a = web.streets[web.street[web.piece[i]]]
        b = native.streets[native.street[to_native["piece"][i]]]
        f, back = (b["f"], b["b"]) if to_native["way"][i] > 0 else (b["b"], b["f"])
        tally["total"] += w
        same_way = (a["f"] > 0, a["b"] > 0) == (f > 0, back > 0)
        lanes_same = (a["f"], a["b"]) == (f, back)
        tally["oneway"] += w * (not same_way)
        tally["lanes"] += w * (same_way and not lanes_same)
        # The web lays one count both ways, the larger: what differs once native's is read so too.
        tally["lanesLarger"] += w * (same_way and max(a["f"], a["b"]) != max(f, back))
        if same_way and not lanes_same:
            lane_pairs[f"web {a['f']}+{a['b']} / native {f}+{back}"] += w
        if not same_way:
            lane_pairs[f"one-way: web {a['f']}+{a['b']} / native {f}+{back}"] += w
        tally["width"] += w * (abs(a["width"] - b["width"]) > WIDTH_OFF_M)
        width_diff.append(b["width"] - a["width"])
        gap = in_gap(a["gaps"], web.s[i])
        for kind in KINDS:
            on_web = None if gap else state(a["lines"], kind, web.s[i])
            on_native = state(b["lines"], kind, to_native["s"][i])
            for store, x, y in (
                (lines_painted, on_web, on_native),
                (lines_rule, a["rule"].get(kind), b["rule"].get(kind)),
            ):
                if x is None and y is None:
                    verdict = "neither"
                elif y is None:
                    verdict = "webOnly"
                elif x is None:
                    verdict = "nativeOnly"
                elif x[0] != y[0]:
                    verdict = "colour"
                elif x[1] != y[1]:
                    verdict = "dash"
                else:
                    verdict = "same"
                store[kind][verdict] += w
    total = tally["total"]

    def share(c):
        return {k: round(100 * v / total, 1) for k, v in c.items()}

    centrelines = centrelines_of(data)
    raw_lines = sum(
        z - a for s in native.streets for group in s["lines"].values() for line in group for a, z in line["painted"]
    )
    return {
        "window": {"lo": window.lo.tolist(), "hi": window.hi.tolist(), "radiusM": WINDOW_M},
        "comparedM": round(total),
        "drawnTwiceM": {
            "web": round(float(web.weight[web_twice].sum())),
            "native": round(float(native.weight[native_twice].sum())),
        },
        "shape": {
            "webToNative": quantiles(to_native["gap"][ground]),
            "nativeToWeb": quantiles(to_web["gap"][native_ground]),
            "webKinks": kinks(web, web_degree, window),
            "nativeKinks": kinks(native, native_degree, window),
        },
        "webOnly": one_sided(web, to_native, centrelines, False),
        "nativeOnly": one_sided(native, to_web, centrelines, True),
        "sharePercent": {k: round(100 * tally[k] / total, 1) for k in ("lanes", "lanesLarger", "oneway", "width")},
        "lanePairsM": {k: round(v) for k, v in lane_pairs.most_common(10)},
        "widthDiffM": {
            "medianNativeMinusWeb": round(float(np.median(width_diff)), 2),
            "p10": round(float(np.quantile(width_diff, 0.1)), 2),
            "p90": round(float(np.quantile(width_diff, 0.9)), 2),
        },
        "paintedM": {
            "web": {k: round(v) for k, v in painted(web, window).items()},
            "native": {k: round(v) for k, v in painted(native, window).items()},
        },
        "linesPaintedPercent": {k: share(v) for k, v in lines_painted.items()},
        "linesRulePercent": {k: share(v) for k, v in lines_rule.items()},
        "nativeRuleTotalM": round(raw_lines),
        "nativeMeshM": data["native"]["meshPaint"],
    }, (web, native, window)


def offset_line(side, street, a, z, offset):
    pieces = np.flatnonzero(side.street == street)
    if len(pieces) == 0:
        return None
    ss = np.concatenate([[a], side.at[pieces][(side.at[pieces] > a) & (side.at[pieces] < z)], [z]])
    out = []
    for s in ss:
        k = pieces[max(0, np.searchsorted(side.at[pieces], s, "right") - 1)]
        d = side.dir[k]
        out.append(side.a[k] + d * (s - side.at[k]) + np.array([d[1], -d[0]]) * offset)
    return np.array(out)


def picture(path, title, sides, centre, half=150.0):
    web, native, _ = sides
    fig, ax = plt.subplots(figsize=(11, 11.6), dpi=170)
    # The web's over native's and thinner, so where both agree native's still shows at its sides.
    under = [n["pts"] - centre for n in native.streets if n["underpass"]]
    ax.add_collection(LineCollection(under, colors=UNDERPASS, linewidths=11, zorder=1))
    for side, colour, wide, z in ((native, NATIVE, 4.2, 2), (web, WEB, 1.8, 3)):
        axis, paint = [], []
        near = np.all(np.abs((side.a + side.b) / 2 - centre) < half + 60, axis=1)
        for i in np.unique(side.street[near]):
            street = side.streets[i]
            axis.append(street["pts"] - centre)
            for lines in street["lines"].values():
                for line in lines:
                    for a, e in line["painted"]:
                        xy = offset_line(side, i, a, e, line["offset"])
                        if xy is not None:
                            paint.append(xy - centre)
        ax.add_collection(LineCollection(axis, colors=colour, linewidths=wide, alpha=0.8, zorder=z))
        ax.add_collection(LineCollection(paint, colors=colour, linewidths=0.9, zorder=z + 2))
    # z runs south: north is up.
    ax.set(xlim=(-half, half), ylim=(half, -half), aspect="equal", title=title)
    ax.set_xlabel("東へ (m)")
    ax.set_ylabel("南へ (m)")
    ax.grid(color="#dddddd", linewidth=0.5, zorder=0)
    ax.legend(
        handles=[
            Line2D([], [], color=WEB, linewidth=1.8, label="Web版: 道の中心"),
            Line2D([], [], color=WEB, linewidth=0.9, label="Web版: 塗られた線"),
            Line2D([], [], color=NATIVE, linewidth=4.2, label="Mac版: 道の中心"),
            Line2D([], [], color=NATIVE, linewidth=0.9, label="Mac版: 塗られた線"),
            Line2D([], [], color=UNDERPASS, linewidth=9, label="Mac版: アンダーパス"),
        ],
        loc="upper right",
        framealpha=0.95,
    )
    fig.tight_layout()
    fig.savefig(path)
    plt.close(fig)


def main():
    plt.rcParams["font.family"] = ["Hiragino Sans", "sans-serif"]
    out = Path(sys.argv[1])
    results = {}
    for arg in sys.argv[2:]:
        label, file = arg.split("=", 1)
        name, _, given = label.partition(":")
        data = json.loads(Path(file).read_text())
        results[name], sides = compare(name, data)
        c = data["centre"]
        title = f"{given or name}: {c['lat']}, {c['lon']}（300 m 四方、北が上）"
        picture(out / f"{name}.png", title, sides, np.array([c["x"], c["z"]]))
    (out / "compare.json").write_text(json.dumps(results, ensure_ascii=False, indent=1))
    print(json.dumps(results, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
