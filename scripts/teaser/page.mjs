// The teaser's staging in the page (window.__tz), injected as source text once the game is up, so
// it must not close over anything. The Node side (teaser.mjs) says what happens in each shot; this
// runs it frame by frame on the virtual clock (clock.mjs):
//
// - frame(t, len): the per-frame hooks (camera, captions, zoom, cruise control), then one game frame;
// - camera(fn): a scripted camera (null: the game's own) — fn(cam, ctx) places it for shot time t;
// - seat(yaw, pitch, fov): the driver's eye as the game placed it, carried by the car, turned a bit;
// - hud(mode): which of the game's panels show;
// - caption / title / zoom: the movie's own layer over the game (captions, the title, a camera
//   push-in on the phone or the ticket).
//
// Why a popover for that layer: the ticket and 設定 are modal dialogs in the top layer, which would
// cover anything in the page; a popover is in the top layer too and is raised above them.
//
// `cards`: the title and end cards' words (the Japanese teaser's by default). A null `badge` or `tag`
// takes the game's own from its title screen (data-i18n title.badge / title.tagline, already in the
// page's language); `credits` adds a line of data credits under the end card's URL; `captionBand`
// lays a soft shade behind the captions.
export function stage(cards = {}) {
  const G = window.__game;
  const V3 = G.camera.position.constructor;
  const Quat = G.camera.quaternion.constructor;
  const Euler = G.camera.rotation.constructor;
  const smooth = (k) => {
    const x = Math.min(1, Math.max(0, k));
    return x * x * (3 - 2 * x);
  };
  const tz = { t: 0, len: 1, hooks: new Map(), cam: null };

  // ---- the movie's layer ----
  const FONT = '"Hiragino Sans","Noto Sans JP",system-ui,sans-serif';
  document.head.insertAdjacentHTML(
    "beforeend",
    `<style id="tz-style">
      #tz-layer { position: fixed; inset: 0; width: 100vw; height: 100vh; margin: 0; padding: 0; border: 0;
        background: transparent; overflow: visible; pointer-events: none; color: #fff; font-family: ${FONT}; }
      #tz-cap { position: absolute; left: 64px; bottom: 60px; max-width: 1100px;
        text-shadow: 0 2px 14px rgba(0,0,0,.7), 0 0 4px rgba(0,0,0,.55); }
      #tz-cap .m { font-size: 40px; font-weight: 800; letter-spacing: .03em; line-height: 1.25; }
      #tz-cap .s { font-size: 22px; font-weight: 600; opacity: .92; margin-top: 8px; letter-spacing: .02em; }
      #tz-title, #tz-end { position: absolute; inset: 0; }
      .tz-band { position: absolute; left: 0; right: 0; bottom: 0; height: 46%;
        background: linear-gradient(to top, rgba(3,7,14,.62), rgba(3,7,14,.32) 55%, rgba(3,7,14,0)); }
      .tz-card { position: absolute; left: 0; right: 0; bottom: 70px; text-align: center;
        text-shadow: 0 2px 16px rgba(0,0,0,.6); }
      .tz-logo { display: inline-flex; align-items: center; gap: 22px; font-size: 64px; font-weight: 800;
        letter-spacing: .04em; line-height: 1; }
      .tz-logo .badge { font-size: 30px; letter-spacing: .3em; padding: 10px 6px 10px 18px; color: #12306b;
        background: #fff; border: 4px solid #d8282f; border-radius: 8px; text-shadow: none; }
      .tz-logo .open { color: #ffd23c; }
      .tz-tag { font-size: 26px; font-weight: 600; margin-top: 18px; opacity: .95; }
      .tz-url { display: inline-block; margin-top: 16px; font-size: 34px; font-weight: 700; letter-spacing: .02em;
        padding: 8px 26px; border-radius: 999px; background: rgba(255,255,255,.14);
        border: 1px solid rgba(255,255,255,.35); }
      .tz-logo.small { font-size: 44px; gap: 16px; }
      .tz-logo.small .badge { font-size: 22px; padding: 7px 4px 7px 13px; border-width: 3px; }
      .tz-logo.latin .badge { letter-spacing: .12em; padding-left: 12px; padding-right: 6px; }
      #tz-layer.band #tz-cap::before { content: ""; position: absolute; z-index: -1; left: -64px; right: -160px; top: -40px;
        bottom: -60px; background: radial-gradient(ellipse 75% 100% at 28% 100%, rgba(3,7,14,.6), rgba(3,7,14,.32) 55%, rgba(3,7,14,0) 100%); }
      .tz-credits { margin-top: 18px; font-size: 17px; font-weight: 600; opacity: .85; letter-spacing: .01em; }
    </style>`,
  );
  const fromTitle = (key) => document.querySelector(`[data-i18n="${key}"]`)?.textContent.trim() ?? "";
  const words = {
    badge: "法令厳守",
    tag: "東京都オープンデータ × PLATEAU 3D 都市モデルで 23 区を走る",
    endTag: "ブラウザでそのまま遊べます",
    url: "https://kexi.github.io/tokyo-od-game/",
    credits: "",
    ...cards,
  };
  words.badge ??= fromTitle("title.badge");
  words.tag ??= fromTitle("title.tagline");
  // The badge's letters spaced as the title screen spaces them (wide for 法令厳守, narrower for Latin).
  const isLatin = /^[\x20-\x7e]+$/.test(words.badge);
  const layer = document.createElement("div");
  layer.id = "tz-layer";
  layer.popover = "manual";
  // A soft shade behind the captions (the English cut's longer lines over busy pictures).
  if (words.captionBand) layer.classList.add("band");
  const logo = (cls = "") =>
    `<div class="tz-logo ${cls} ${isLatin ? "latin" : ""}"><span class="badge"></span><span>TOKYO <span class="open">OPEN</span> DRIVE</span></div>`;
  layer.innerHTML = `
    <div id="tz-title" style="opacity:0"><div class="tz-band"></div><div class="tz-card">${logo()}
      <div class="tz-tag" data-w="tag"></div></div></div>
    <div id="tz-end" style="opacity:0"><div class="tz-band"></div><div class="tz-card">${logo("small")}
      <div class="tz-tag" data-w="endTag"></div>
      <div class="tz-url" data-w="url"></div>${words.credits ? '<div class="tz-credits" data-w="credits"></div>' : ""}</div></div>
    <div id="tz-cap" style="opacity:0"><div class="m"></div><div class="s"></div></div>`;
  for (const el of layer.querySelectorAll(".badge")) el.textContent = words.badge;
  for (const el of layer.querySelectorAll("[data-w]")) el.textContent = words[el.dataset.w];
  document.documentElement.append(layer);
  layer.showPopover();
  /** Back on top of a dialog opened since (the top layer stacks in the order things were shown). */
  tz.raise = () => {
    layer.hidePopover();
    layer.showPopover();
  };

  /**
   * A fade (and a short slide) in at `at` and out at `out` seconds of shot time; `at` null: already
   * up when the shot starts (a caption carried over a cut), `out` null: stays.
   */
  const fader =
    (el, { at = 0, out = null, slide = 0, rise = 0 }) =>
    (t) => {
      const k = at === null ? 1 : smooth((t - at) / 0.45);
      const o = out === null ? 1 : 1 - smooth((t - out) / 0.45);
      el.style.opacity = String(Math.min(k, o));
      el.style.translate = `${(1 - k) * -slide}px ${(1 - k) * rise}px`;
    };
  tz.caption = (main, sub = "", timing = {}) => {
    const el = document.getElementById("tz-cap");
    el.querySelector(".m").textContent = main ?? "";
    el.querySelector(".s").textContent = sub;
    el.style.opacity = "0";
    // `right`: at the lower right, off a panel of the game's at the left (the conversation).
    el.style.left = timing.right ? "auto" : "";
    el.style.right = timing.right ? "64px" : "";
    if (main) tz.hooks.set("caption", fader(el, { slide: 28, ...timing }));
    else tz.hooks.delete("caption");
  };
  tz.card = (id, timing) => {
    for (const other of ["tz-title", "tz-end"]) document.getElementById(other).style.opacity = "0";
    if (!id) return tz.hooks.delete("card");
    tz.hooks.set("card", fader(document.getElementById(id), { rise: 18, ...timing }));
  };

  // ---- the game's own panels ----
  const HUD = {
    // Nothing of the HUD (the data credits stay).
    none: "#hud > :not(#attribution) { visibility: hidden !important; }",
    // Driving: the location, the navi, the small map, the licence and speed; not the key bar.
    drive:
      "#hud-toolbar, #hud-time, #hud-score, #hud-mission, #phone-button, #toasts, #notice-log, #talk-hint, #autopilot-chip { visibility: hidden !important; }",
    // As drive, with the toasts (what the game says happened).
    talk: "#hud-toolbar, #hud-time, #hud-score, #hud-mission, #phone-button, #notice-log, #talk-hint, #autopilot-chip { visibility: hidden !important; }",
    // As talk, with the notices (the violation named, who saw it).
    law: "#hud-toolbar, #hud-time, #hud-score, #hud-mission, #phone-button, #talk-hint, #autopilot-chip { visibility: hidden !important; }",
    // Seen from outside the car (the chase view): as drive, without the speedometer and the lamps
    // the chase view puts at the lower left, under the captions.
    outside:
      "#hud-toolbar, #hud-time, #hud-score, #hud-mission, #phone-button, #toasts, #notice-log, #talk-hint, #autopilot-chip, #hud-speed, #car-status { visibility: hidden !important; }",
    // As outside, with the autopilot's chip.
    auto: "#hud-toolbar, #hud-time, #hud-score, #hud-mission, #phone-button, #toasts, #notice-log, #talk-hint, #hud-speed, #car-status { visibility: hidden !important; }",
    // A pursuit from outside: the chip, the notices and the police radio, not the how-to-stop guide.
    pursuit:
      "#hud-toolbar, #hud-time, #hud-score, #hud-mission, #phone-button, #talk-hint, #autopilot-chip, #hud-speed, #car-status, #stop-guide { visibility: hidden !important; }",
    // On foot: the hint of who to talk to and the toasts, no car panels.
    foot: "#hud-toolbar, #hud-time, #hud-score, #hud-mission, #phone-button, #notice-log, #autopilot-chip, #nav, #hud-license, #car-status { visibility: hidden !important; }",
    // As on foot, without the toasts and the speedometer (under the captions).
    stroll:
      "#hud-toolbar, #hud-time, #hud-score, #hud-mission, #phone-button, #notice-log, #autopilot-chip, #nav, #hud-license, #car-status, #toasts, #hud-speed { visibility: hidden !important; }",
    // Only the time-of-day and weather buttons (and the data credits).
    sky: "#hud > :not(#attribution):not(#hud-time) { visibility: hidden !important; }",
    all: "",
  };
  const hudStyle = document.createElement("style");
  document.head.append(hudStyle);
  tz.hud = (mode) => (hudStyle.textContent = HUD[mode]);

  // ---- cameras ----
  tz.camera = (fn) => {
    tz.cam = fn;
    G.setDebugCamera(
      fn
        ? (cam) => {
            const car = G.vehicle.object.position;
            const yaw = G.vehicle.yaw();
            const fwd = { x: Math.sin(yaw), z: Math.cos(yaw) };
            const left = { x: fwd.z, z: -fwd.x };
            fn(cam, { G, t: tz.t, len: tz.len, k: smooth(tz.t / tz.len), car, yaw, fwd, left, V3 });
            cam.updateProjectionMatrix();
            tz.sunCover?.(cam);
          }
        : null,
    );
  };
  /** The driver's eye where the game last put it, in the car's frame (taken before a seat shot). */
  tz.seat = (yaw = 0, pitch = 0, fov = null, to = null) => {
    const car = G.vehicle.object;
    car.updateMatrixWorld();
    const inv = car.matrixWorld.clone().invert();
    const eye = G.camera.position.clone().applyMatrix4(inv);
    const look = car.quaternion.clone().invert().multiply(G.camera.quaternion);
    const fov0 = G.camera.fov;
    const turn = (y, p) => new Quat().setFromEuler(new Euler(p, y, 0, "YXZ"));
    tz.camera((cam, c) => {
      car.updateMatrixWorld();
      // Optionally turning from (yaw, pitch, fov) to `to` over the shot.
      const k = to ? smooth(c.t / (to.over ?? c.len)) : 0;
      const y = yaw + ((to?.yaw ?? yaw) - yaw) * k;
      const p = pitch + ((to?.pitch ?? pitch) - pitch) * k;
      const f0 = fov ?? fov0;
      cam.position.copy(eye).applyMatrix4(car.matrixWorld);
      cam.quaternion.copy(car.quaternion).multiply(look).multiply(turn(y, p));
      cam.fov = f0 + ((to?.fov ?? f0) - f0) * k;
    });
  };

  /**
   * The lens flare's sun probe shows as a black square at the sun's centre in the WebGPU build of
   * 2026-10-05 (alpha 0 in an opaque canvas comes out black). Until the game is fixed, a disc of
   * the sun's own colour is laid over that spot, as strong as the flare finds the sun visible (0
   * behind a building), so the movie does not show the bug.
   */
  tz.coverSun = (on) => {
    document.getElementById("tz-sun")?.remove();
    tz.sunCover = null;
    if (!on) return;
    const disc = document.createElement("div");
    disc.id = "tz-sun";
    disc.style.cssText =
      "position:fixed;left:0;top:0;width:36px;height:36px;margin:-18px 0 0 -18px;border-radius:50%;pointer-events:none;" +
      "background:radial-gradient(circle,rgb(255,252,246) 0,rgb(255,252,246) 42%,rgba(255,252,246,0) 70%)";
    document.getElementById("scene").after(disc);
    const p = new V3();
    tz.sunCover = (cam) => {
      cam.updateMatrixWorld();
      p.copy(G.env.sunDir).multiplyScalar(1000).add(cam.position).project(cam);
      const isAhead = p.z >= 0 && p.z <= 1 && Math.abs(p.x) < 1.1 && Math.abs(p.y) < 1.1;
      disc.style.opacity = String(isAhead ? Math.min(1, G.lensFlare.seen * 1.2) : 0);
      disc.style.translate = `${((p.x + 1) / 2) * innerWidth}px ${((1 - p.y) / 2) * innerHeight}px`;
    };
  };

  // ---- a camera push-in on the page (the phone, the ticket, the navi panel) ----
  /**
   * Keyframes [{ t, sel, fx, fy, s }]: at shot time t the point (fx, fy) of `sel`'s box (fractions,
   * default its middle) sits mid-frame, enlarged s times; s 1 with no sel is the plain frame. The
   * body is scaled (the canvas with it, like a lens), and each open modal dialog alike, as the top
   * layer is outside the body. The boxes are measured once, unzoomed, when the zoom is set.
   * `edges`: the frame kept inside the page (the focus slides off the middle rather than show what
   * lies past the page's edge, black); off by default, as the Japanese teaser was filmed.
   */
  tz.zoom = (keys, { edges = false } = {}) => {
    const targets = () => [document.body, ...document.querySelectorAll("dialog[open]")];
    for (const el of [...targets(), ...(tz.zoomed ?? [])]) {
      el.style.translate = "";
      el.style.scale = "";
      el.style.transformOrigin = "";
    }
    if (!keys) return tz.hooks.delete("zoom");
    const W = innerWidth;
    const H = innerHeight;
    const points = keys.map((key) => {
      const r = key.sel ? document.querySelector(key.sel)?.getBoundingClientRect() : null;
      const x = r ? r.left + r.width * (key.fx ?? 0.5) : W / 2;
      const y = r ? r.top + r.height * (key.fy ?? 0.5) : H / 2;
      return { t: key.t, x, y, s: key.s ?? 1 };
    });
    const boxes = targets().map((el) => ({ el, box: el.getBoundingClientRect() }));
    tz.zoomed = boxes.map(({ el }) => el);
    tz.hooks.set("zoom", (t) => {
      let i = 0;
      while (i < points.length - 1 && points[i + 1].t <= t) i++;
      const a = points[i];
      const b = points[Math.min(i + 1, points.length - 1)];
      const k = b === a ? 1 : smooth((t - a.t) / (b.t - a.t));
      const s = a.s + (b.s - a.s) * k;
      const keep = (v, size) =>
        edges && s >= 1 ? Math.min(size - size / (2 * s), Math.max(size / (2 * s), v)) : v;
      const x = keep(a.x + (b.x - a.x) * k, W);
      const y = keep(a.y + (b.y - a.y) * k, H);
      // Scaled about the focus point and moved by its offset from the middle: the point lands
      // mid-frame in every layer alike.
      for (const { el, box } of boxes) {
        el.style.transformOrigin = `${x - box.left}px ${y - box.top}px`;
        el.style.translate = `${W / 2 - x}px ${H / 2 - y}px`;
        el.style.scale = String(s);
      }
    });
  };

  // ---- driving ----
  /** Cruise control by the accelerator key: held below `kmh`, released above (null: let go). */
  tz.drive = (kmh) => {
    let isDown = false;
    const press = (down) => {
      if (down === isDown) return;
      isDown = down;
      window.dispatchEvent(new KeyboardEvent(down ? "keydown" : "keyup", { code: "KeyW" }));
    };
    if (kmh === null) {
      tz.hooks.get("drive")?.release();
      return tz.hooks.delete("drive");
    }
    const hook = () => press(G.vehicle.speedKmh() < kmh - 1);
    hook.release = () => press(false);
    tz.hooks.get("drive")?.release();
    tz.hooks.set("drive", hook);
  };
  tz.key = (code, down = null, shiftKey = false) => {
    const fire = (type) => window.dispatchEvent(new KeyboardEvent(type, { code, shiftKey }));
    if (down !== false) fire("keydown");
    if (down !== true) fire("keyup");
  };

  tz.frame = (t, len) => {
    tz.t = t;
    tz.len = len;
    for (const hook of tz.hooks.values()) hook(t, len);
    window.__clock.frame(1000 / 30);
  };
  window.__tz = tz;
}

/**
 * More of the staging, for a cut that drives the decks and shows the streets (`drives` in cuts.mjs),
 * injected after stage() the same way. Places are latitude and longitude, read anew when used: a
 * chunk's id changes when the expressway's data is built again, and a local point is somewhere else
 * once the car has gone far enough to re-anchor the frame.
 *
 * - local / signalCentre: a place on the map, the middle of the crossing near one;
 * - clock(hm): the game's clock held at a time of day (null: let go);
 * - onDeck(run, lat, lon, lane, kmh) / toRampFoot(run, kmh) / onStreet(lat, lon, deg, kmh) / park(lat, lon):
 *   the car put there, already rolling; deckTraffic: a car of the traffic's own on the same run;
 * - autoTo(lat, lon): the game's autopilot sent there;
 * - follow(from, to): a camera riding the car, its heading eased; fly(…): from place to place;
 *   walk(…): along a street at a person's height;
 * - watch() / trouble(): what the law booked and what went wrong since the watch began.
 */
export function stageDrives() {
  const G = window.__game;
  const tz = window.__tz;
  const V3 = G.camera.position.constructor;
  const RIDE = 0.9;

  tz.local = (lat, lon) => {
    const f = G.getFrame();
    return f.toLocal(lat, lon, f.origin.h);
  };
  const onGround = (lat, lon, h) => {
    const p = tz.local(lat, lon);
    p.y = (G.water.surfaceUnder(p.x, p.z) ?? G.groundY(p.x, p.z) ?? 0) + h;
    return p;
  };
  /** The unit direction of a compass bearing at a place (the local axes turn with the frame). */
  const bearing = (lat, lon, deg) => {
    const p = tz.local(lat, lon);
    const n = tz
      .local(lat + 1e-3, lon)
      .sub(p)
      .setY(0)
      .normalize();
    const e = tz
      .local(lat, lon + 1e-3)
      .sub(p)
      .setY(0)
      .normalize();
    const a = (deg * Math.PI) / 180;
    return n.multiplyScalar(Math.cos(a)).addScaledVector(e, Math.sin(a));
  };
  const roll = (dir, kmh) => {
    const v = kmh / 3.6;
    G.vehicle.body.setLinvel({ x: dir.x * v, y: 0, z: dir.z * v }, true);
  };

  tz.clock = (hm) => {
    if (!hm) return tz.hooks.delete("clock");
    const JST = 9 * 3600e3;
    const [h, m] = hm.split(":").map(Number);
    const day = new Date(G.env.now().getTime() + JST);
    const want = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), h, m) - JST;
    const hold = () => {
      G.env.gameMs += want - G.env.now().getTime();
    };
    hold();
    tz.hooks.set("clock", hold);
  };

  const nearestOnRun = (run, lat, lon) => {
    const graph = G.getRoadGraph();
    const p = tz.local(lat, lon);
    let best = null;
    for (const seg of graph.segments) {
      if (seg.line.xid?.split(":")[0] !== run) continue;
      const on = graph.nearestOn(seg, p);
      if (!best || on.dist < best.dist) best = { seg, s: on.s, dist: on.dist };
    }
    return best && best.dist < 30 ? best : null;
  };
  tz.onDeck = (run, lat, lon, lane = 0, kmh = 0) => {
    const hit = nearestOnRun(run, lat, lon);
    if (!hit || !G.debug.expressway.place(hit.seg.line.xid, hit.s / hit.seg.length, lane)) return null;
    const yaw = G.vehicle.yaw();
    roll({ x: Math.sin(yaw), z: Math.cos(yaw) }, kmh);
    return { xid: hit.seg.line.xid, limit: G.speedLimit(hit.seg), lanes: hit.seg.lanes };
  };
  tz.deckTraffic = (run, places) =>
    places.filter(([lat, lon, kmh]) => {
      const hit = nearestOnRun(run, lat, lon);
      return hit && G.debug.expressway.trafficAt(hit.seg.line.xid, hit.s / hit.seg.length, kmh);
    }).length;
  /** On the street's connector to a ramp's foot, facing up it (as scripts/qa/drive-deck.ts does). */
  tz.toRampFoot = (run, kmh) => {
    const graph = G.getRoadGraph();
    const ramp = graph.segments.find((x) => x.line.xid === `${run}:0`);
    const foot =
      ramp && graph.segments.find((x) => !x.line.xid && x.line.source === "osm" && x.to === ramp.from);
    if (!foot) return null;
    const { pos, dir } = graph.sample(foot, 1);
    pos.y = (graph.surfaceY(foot, 1) ?? G.groundY(pos.x, pos.z)) + 1;
    G.vehicle.teleport(pos, Math.atan2(dir.x, dir.z));
    roll(dir, kmh);
    return { connectorM: Math.round(foot.length) };
  };
  /** In the lane the game drives on the street nearest a place (within 30 m), going along `deg`. */
  tz.onStreet = (lat, lon, deg, kmh = 0) => {
    const ahead = G.getFrame().toGeodetic(tz.local(lat, lon).addScaledVector(bearing(lat, lon, deg), 50));
    const put = G.debug.expressway.placeOnStreet({ lat, lon }, { lat: ahead.lat, lon: ahead.lon });
    if (!put) return null;
    const yaw = G.vehicle.yaw();
    roll({ x: Math.sin(yaw), z: Math.cos(yaw) }, kmh);
    return put;
  };
  /** The player on foot on the pavement beside the street nearest a place, going along it. */
  tz.onPavement = (lat, lon) => {
    const graph = G.getRoadGraph();
    const hit = graph.nearest(tz.local(lat, lon), 80, (seg) => seg.line.width >= 9 && seg.length > 40);
    if (!hit) return null;
    const { pos, dir } = graph.sample(hit.seg, Math.min(hit.s, hit.seg.length - 30));
    const off = hit.seg.line.width / 2 + 2;
    const at = pos.clone().add({ x: dir.z * off, y: 0, z: -dir.x * off });
    at.y = G.groundY(at.x, at.z) ?? pos.y;
    const yaw = Math.atan2(dir.x, dir.z);
    G.walker.enter(at, yaw);
    G.walker.camYaw = yaw + 0.25;
    return { width: hit.seg.line.width };
  };
  /** The car standing near a place: the city, the poles and the kerb are laid out around it. */
  tz.park = (lat, lon) => {
    const hit = G.getRoadGraph()?.nearest(tz.local(lat, lon), 300, (seg) => seg.line.kind !== "highway");
    const at = hit ? G.getRoadGraph().sample(hit.seg, hit.s) : { pos: tz.local(lat, lon), dir: null };
    at.pos.y = (G.groundY(at.pos.x, at.pos.z) ?? 0) + RIDE;
    G.vehicle.teleport(at.pos, at.dir ? Math.atan2(at.dir.x, at.dir.z) : 0);
    roll({ x: 0, z: 0 }, 0);
    return hit ? "street" : "ground";
  };
  tz.autoTo = (lat, lon) => {
    G.startAutopilot(tz.local(lat, lon).setY(0));
    return Boolean(G.getAutopilot()?.driver.route);
  };

  /**
   * Metres in the car's frame: `back` behind it, `side` to its left, `up`; looking at a point `ahead`
   * of it, `aim` to its left, `lookUp` over it. `to` gives the values the shot ends on.
   */
  tz.follow = (from, to = {}) => {
    let yaw = null;
    tz.camera((cam, c) => {
      yaw ??= c.yaw;
      const turn = Math.atan2(Math.sin(c.yaw - yaw), Math.cos(c.yaw - yaw));
      yaw += turn * 0.08;
      const f = { x: Math.sin(yaw), z: Math.cos(yaw) };
      const v = (key) => (from[key] ?? 0) + ((to[key] ?? from[key] ?? 0) - (from[key] ?? 0)) * c.k;
      cam.position.set(
        c.car.x - f.x * v("back") + f.z * v("side"),
        c.car.y + v("up"),
        c.car.z - f.z * v("back") - f.x * v("side"),
      );
      cam.lookAt(
        c.car.x + f.x * v("ahead") + f.z * v("aim"),
        c.car.y + v("lookUp"),
        c.car.z + f.z * v("ahead") - f.x * v("aim"),
      );
      cam.fov = v("fov");
    });
  };
  /** From `eye` to `eyeTo`, looking from `look` to `lookTo`: each [lat, lon, metres over the ground]. */
  tz.fly = ({ eye, look, eyeTo = eye, lookTo = look, fov = 50, linear = false }) =>
    tz.camera((cam, c) => {
      const k = linear ? c.t / c.len : c.k;
      cam.position.copy(onGround(...eye)).lerp(onGround(...eyeTo), k);
      cam.lookAt(onGround(...look).lerp(onGround(...lookTo), k));
      cam.fov = fov;
    });
  /** From a place along a bearing, `h` m up, `go` m over the shot, looking `rise` m up over 18 m. */
  tz.walk = (lat, lon, deg, { h = 1.5, go = 4, rise = 0, riseTo = rise, side = 0, fov = 60 } = {}) =>
    tz.camera((cam, c) => {
      const ahead = bearing(lat, lon, deg);
      const right = bearing(lat, lon, deg + 90);
      const eye = onGround(lat, lon, h)
        .addScaledVector(ahead, go * (c.t / c.len))
        .addScaledVector(right, side);
      // Level along the street, but never into a slope that rises ahead.
      eye.y = Math.max(eye.y, (G.groundY(eye.x, eye.z) ?? -Infinity) + h * 0.7);
      const look = eye.clone().addScaledVector(ahead, 18);
      look.y += rise + (riseTo - rise) * c.k;
      cam.position.copy(eye);
      cam.lookAt(look);
      cam.fov = fov;
    });
  /**
   * Nobody and no car of the traffic's walks or drives into the lens: those within `r` m of the
   * camera as the shot begins are not drawn in it, nor is one that comes within 5 m later.
   */
  tz.clearLens = (r) => {
    if (!r) return tz.hooks.delete("lens");
    let away = null;
    tz.hooks.set("lens", (t) => {
      const things = [...G.pedestrians.list.map((p) => p.object), ...G.traffic.cars.map((c) => c.object)];
      const far = (o) => o.position.distanceTo(G.camera.position);
      if (t === 0 || !away) {
        for (const o of away ?? []) o.visible = true;
        away = new Set(things.filter((o) => far(o) < r));
      }
      for (const o of things) if (away.has(o) || far(o) < 5) o.visible = false;
    });
  };
  /**
   * The signal approach whose stop line is at a place, going along `deg`, as window.__ap (the one
   * the red-light run is staged at).
   */
  tz.signalAt = (lat, lon, deg) => {
    const at = tz.local(lat, lon);
    const along = bearing(lat, lon, deg);
    const line = (a) => a.a.clone().add(a.b).multiplyScalar(0.5);
    const far = (a) => Math.hypot(line(a).x - at.x, line(a).z - at.z);
    const near = G.control.approaches
      .filter((a) => a.kind === "signal" && a.travel.x * along.x + a.travel.z * along.z > 0.9)
      .toSorted((a, b) => far(a) - far(b))[0];
    if (!near || far(near) > 10) return null;
    window.__ap = near;
    return { id: near.id };
  };
  /** The traffic's cars within `r` m of a point taken away. */
  tz.clearTraffic = (p, r) => {
    const { traffic } = G;
    for (let i = traffic.cars.length - 1; i >= 0; i--) {
      if (traffic.cars[i].object.position.distanceTo(p) > r) continue;
      traffic.remove(traffic.cars[i]);
      traffic.cars.splice(i, 1);
    }
  };
  /** The middle of the signalled crossing near a place: the mean of its stop lines. */
  tz.signalCentre = (lat, lon, r) => {
    const at = tz.local(lat, lon);
    const lines = G.control.approaches
      .filter((a) => a.kind === "signal")
      .map((a) => a.a.clone().add(a.b).multiplyScalar(0.5))
      .filter((m) => Math.hypot(m.x - at.x, m.z - at.z) < r);
    if (lines.length === 0) return null;
    const mean = lines.reduce((sum, m) => sum.add(m), new V3()).multiplyScalar(1 / lines.length);
    const g = G.getFrame().toGeodetic(mean);
    return { lat: g.lat, lon: g.lon, lines: lines.length };
  };

  // What must not be in a take: a violation booked, a blow, a lost lane, the car put back.
  // A seal on screen was pressed before it, by what the staging did: not in a take either.
  const WRONG = /^(accident|vehicle_bump|autopilot_lost_lane|car_respawned|expressway_building_crossed)$/;
  let from = { booked: 0, at: 0, seen: new Set() };
  tz.watch = () => {
    from = {
      booked: G.law.state.log.length,
      seen: new Set(G.debug.logs.query({ event: WRONG })),
    };
  };
  tz.sealed = () => document.querySelectorAll("#stamps > *").length > 0;
  tz.trouble = () => [
    ...G.law.state.log.slice(from.booked).map((r) => `violation:${r.kind}`),
    ...G.debug.logs
      .query({ event: WRONG })
      .filter((line) => !from.seen.has(line))
      .map((line) => line.event),
  ];
}
