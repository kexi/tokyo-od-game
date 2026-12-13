// planRoute and AutoDriver.plan of this tree against the branch's base on main, on the game's own
// road graph and regulations of two real regions (the start, then 吾妻橋): car and walk routes both
// ways at two hours, AutoDriver.plan from a lane, facing the wrong way and off the road, and car
// routes to the expressway decks where the graph has them (?expressway, QA_PARAMS), and routes and
// plans to targets 3.6 km off the loaded roads (summed apart as route-far / driver-far). Every
// output must match value for value (Object.is). Each side is called twice per query, old-new-new-
// old or new-old-old-new by turns, with a real frame between queries, and its faster call is
// timed. Why not one call each, alternating which goes first (as before): the first call of a
// query ran ~45 % slower whichever side it was, so the totals balanced out but a p95 or a maximum
// told which side drew the heavy queries first (review of the port of PR #12). Why the base's
// files served beside the tree's (as perf-signal-network.mjs does) and not a frozen copy: planRoute
// is a free function, so both versions read the same restored graph, and the base moves with main.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { cpus, loadavg } from "node:os";
import { join } from "node:path";
import { launch } from "./browser.mjs";

const isReferenceGiven = process.env.QA_REFERENCE !== undefined;
const reference =
  process.env.QA_REFERENCE ??
  execFileSync("git", ["merge-base", "HEAD", "origin/main"], { encoding: "utf8" }).trim();
const hash = (text) => createHash("sha256").update(text).digest("hex");
const readAtReference = (name) =>
  execFileSync("git", ["show", `${reference}:src/game/${name}.ts`], { encoding: "utf8" });
// Once this tree's planRoute is on main, the merge base holds it too, and a run would compare the
// new code with itself and report "all equal, no change". Why not carry on with a warning: the
// report reads like a measurement. QA_REFERENCE names the commit to compare with (the old one, or
// main itself for a run of the old code against itself).
const isSameNavigation =
  hash(readAtReference("navigation")) === hash(readFileSync("src/game/navigation.ts", "utf8"));
if (isSameNavigation && !isReferenceGiven) {
  throw new Error(
    `src/game/navigation.ts is the same as at the merge base ${reference}: set QA_REFERENCE to the commit to compare with`,
  );
}
// Relative: the page imports the base's files from the dev server, which serves the repository root.
const out = join(".qa/perf", new Date().toISOString().replace(/[:.]/g, "-") + "-route-search");
mkdirSync(out, { recursive: true });
const sources = {};
const currentSources = {};
// The modules served from the base, and the base's imports among them pointed at each other's
// copies: the old driver plans through the old drivingRoute.ts (main's route worker, #14) and the
// old planRoute. Why not autoDriver.ts alone, as before #14: its route choice then came from the
// tree's drivingRoute.ts and the tree's planRoute, and the driver compared the new code with itself.
const isAtReference = (name) => {
  const listed = execFileSync("git", ["ls-tree", "--name-only", reference, `src/game/${name}.ts`], {
    encoding: "utf8",
  });
  return listed.trim() !== "";
};
const served = ["navigation", "drivingRoute", "autoDriver"].filter(isAtReference);
for (const name of served) {
  const source = readAtReference(name);
  sources[name] = hash(source);
  let text = source
    .replaceAll('from "../', 'from "../../../src/')
    .replaceAll('from "./', 'from "../../../src/game/');
  for (const other of served) {
    // The closing quote keeps ./drivingRoutePlanner and ./drivingRouteData on the tree's files.
    text = text.replaceAll(`from "../../../src/game/${other}";`, `from "./${other}-before";`);
  }
  // The copy each served module plans through must be the old one: autoDriver through drivingRoute's
  // where the base has it (else navigation's), drivingRoute through navigation's. A changed import
  // form leaves the rewrite above a silent no-op. Not caught: a planner module main adds under
  // another name; add it to the list above.
  const plansThrough = {
    autoDriver: served.includes("drivingRoute") ? "drivingRoute" : "navigation",
    drivingRoute: "navigation",
  };
  const via = plansThrough[name];
  const isLeftOnTree = via !== undefined && !text.includes(`from "./${via}-before";`);
  if (isLeftOnTree)
    throw new Error(`${name}.ts at ${reference} does not import ${via} (rewritten to ${via}-before)`);
  writeFileSync(join(out, `${name}-before.ts`), text);
  const current = readFileSync(`src/game/${name}.ts`, "utf8");
  currentSources[name] = hash(current);
  writeFileSync(join(out, `${name}-current.txt`), current);
}
const url = new URL(process.env.QA_URL ?? "http://localhost:5173/tokyo-od-game/");
for (const [key, value] of Object.entries({
  seed: "20261006",
  start: "35.681236,139.767125",
  time: "night",
  weather: "rain",
}))
  url.searchParams.set(key, value);
// QA_PARAMS="expressway=1&start=35.6534,139.7497" adds the expressway decks (off the ground: the
// route goals the road cells do not hold) and starts at 芝公園.
for (const [key, value] of new URLSearchParams(process.env.QA_PARAMS ?? "")) url.searchParams.set(key, value);
const report = {
  reference,
  sources,
  currentSources,
  commit: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
  status: execFileSync("git", ["status", "--short"], { encoding: "utf8" }),
  host: { cpu: cpus()[0]?.model, load: loadavg() },
  url: url.href,
  regions: [],
};
const save = () => writeFileSync(join(out, "report.json"), JSON.stringify(report, null, 2));
// QA_CDP_PORT: another Chrome port, for runs side by side (each run its own debugging port).
const browser = await launch(url.href, { port: Number(process.env.QA_CDP_PORT ?? 9379) });
try {
  let ready = false;
  for (let i = 0; i < 120; i++) {
    ready = await browser.evaluate("window.__game?.getState()==='ready'");
    if (ready) break;
    await browser.sleep(1000);
  }
  if (!ready) throw new Error("game did not become ready");
  await browser.evaluate("__game.start()");
  await browser.sleep(30000);
  // The newest entry's trace and the game object: session_start can leave the 2,000-entry ring.
  report.session = await browser.evaluate(
    "window.__qaGame=__game, __game.debug.logs.query({limit:1}).at(-1)?.traceId",
  );
  for (const region of ["start", "Azuma"]) {
    const isAzuma = region === "Azuma";
    if (isAzuma) {
      await browser.evaluate(`(async()=>{
        const G=__game, before=G.getRoadGraph();
        G.debug.roads.warp({name:'QA route Azuma',kind:'QA',lat:35.7101,lon:139.8015});
        for(let i=0;i<360;i++){
          const input=G.debug.roads.input(), origin=G.getFrame().origin;
          const done=G.getRoadGraph()!==before && !input.loading &&
            Math.abs(origin.lat-35.7101)<0.00001 && Math.abs(origin.lon-139.8015)<0.00001;
          if(done)return;
          await new Promise(r=>setTimeout(r,250));
        }
        throw new Error('Azuma road graph did not arrive');
      })()`);
      await browser.sleep(10000);
    }
    const measured = await browser.evaluate(`(async()=>{
      const G=__game, source=G.getRoadGraph(), frame=G.getFrame();
      const playing=G===window.__qaGame && G.getState()==='playing' && source?.segments.length>100 && !G.debug.roads.input().loading;
      if(!playing)throw new Error('gameplay or road data missing (check for HMR)');
      const {RoadGraph}=await import(new URL('src/world/roads.ts',location.href).href);
      const {isDrivable,isOnGround}=await import(new URL('src/world/roadClass.ts',location.href).href);
      const {gameClock}=await import(new URL('src/world/ruleTime.ts',location.href).href);
      const {planRoute}=await import(new URL('src/game/navigation.ts',location.href).href);
      const {AutoDriver}=await import(new URL('src/game/autoDriver.ts',location.href).href);
      const {planRoute:oldRoute}=await import(new URL(${JSON.stringify(out + "/navigation-before.ts")},location.href).href);
      const {AutoDriver:OldDriver}=await import(new URL(${JSON.stringify(out + "/autoDriver-before.ts")},location.href).href);
      const snapshot=source.snapshot(), graph=RoadGraph.restore(snapshot,frame), a=G.getApplied();
      const turns=(a?.turnRules??[]).map(r=>({...r,approach:graph.segments[r.approach.id]}));
      const lanes=(a?.laneUse??[]).map(r=>({...r,seg:graph.segments[r.seg.id]}));
      const streets=graph.segments.filter(s=>s.line.kind!=='highway' && s.line.width>=3);
      // Goals on the decks too where the graph has them: a car route may end on one, and the decks
      // are the roads the cells leave out. Streets only (as before) where there are none.
      const decks=graph.segments.filter(s=>!isOnGround(s.line) && isDrivable(s.line,'navigation') && s.line.width>=3);
      const goals=[...streets,...decks];
      const queries=[];
      for(let i=0;i<32;i++){
        const seg=streets[(i*37)%streets.length], goal=goals[(i*83+Math.floor(goals.length/3))%goals.length];
        const target=graph.sample(goal,goal.length*.65).pos, onDeck=!isOnGround(goal.line);
        for(const dir of [1,-1])for(const minutes of [600,1320])for(const mode of ['car','walk']){
          queries.push({kind:'route',seg:seg.id,s:seg.length*.35,dir,lane:i%seg.lanes,
            target:target.toArray(),minutes,mode,onDeck});
        }
        const sample=graph.sample(seg,seg.length*.35), travel=sample.dir.multiplyScalar(seg.oneway||1);
        for(const placement of ['lane','reverse','offroad']){
          const pos=sample.pos.clone();
          const off=placement==='offroad'?20:Math.min(2,seg.line.width*.25);
          pos.x+=travel.z*off;pos.z-=travel.x*off;
          const yaw=Math.atan2(travel.x,travel.z)+(placement==='reverse'?Math.PI:0);
          queries.push({kind:'driver',placement,position:pos.toArray(),yaw,target:target.toArray(),minutes:1320,onDeck});
        }
      }
      // Car routes from a street to 16 decks: the goals above hit a deck once in ~20 at 芝公園.
      for(let j=0;j<16 && decks.length>0;j++){
        const seg=streets[(j*53)%streets.length], deck=decks[(j*7)%decks.length];
        queries.push({kind:'route',seg:seg.id,s:seg.length*.35,dir:j%2===0?1:-1,lane:0,
          target:graph.sample(deck,deck.length*.5).pos.toArray(),minutes:600,mode:'car',onDeck:true});
      }
      // Targets 3.6 km off the loaded roads (a destination past the road map; F2 aims at the
      // nearest road in reach): the projection widens past every reach the cells answer, which the
      // targets on the roads above never time. Summed apart (route-far, driver-far) so the groups
      // above keep their totals. 24 queries show a gross slowdown, not one of a few percent
      // (knowledge/route-search-performance.md: min of 3 on every query shifted for that).
      for(let j=0;j<8;j++){
        const seg=streets[(j*61+11)%streets.length], goal=streets[(j*29+5)%streets.length];
        const p=graph.sample(goal,goal.length*.5).pos, target=[p.x+3000,p.y,p.z+2000];
        for(const mode of ['car','walk'])queries.push({kind:'route',seg:seg.id,s:seg.length*.35,
          dir:j%2===0?1:-1,lane:0,target,minutes:600,mode,onDeck:false,far:true});
        const sample=graph.sample(seg,seg.length*.35), travel=sample.dir.multiplyScalar(seg.oneway||1);
        const pos=sample.pos.clone(), off=Math.min(2,seg.line.width*.25);
        pos.x+=travel.z*off;pos.z-=travel.x*off;
        queries.push({kind:'driver',placement:'lane',position:pos.toArray(),yaw:Math.atan2(travel.x,travel.z),
          target,minutes:1320,onDeck:false,far:true});
      }
      const Vector3=graph.segments[0].pts[0].constructor;
      let values=0;
      const same=(x,y)=>{
        const numeric=typeof x==='number';
        if(numeric)values++;
        if(Object.is(x,y))return true;
        const objects=x!==null && y!==null && typeof x==='object' && typeof y==='object';
        if(!objects || x.constructor!==y.constructor)return false;
        const keys=Object.keys(x);
        return keys.length===Object.keys(y).length && keys.every(k=>Object.hasOwn(y,k)&&same(x[k],y[k]));
      };
      const digest=async value=>{
        const json=JSON.stringify(value,(key,v)=>key==='seg'?v?.id:v);
        const bytes=new TextEncoder().encode(json);
        const hash=await crypto.subtle.digest('SHA-256',bytes);
        return [...new Uint8Array(hash)].map(n=>n.toString(16).padStart(2,'0')).join('');
      };
      const methods={old:{route:oldRoute,Driver:OldDriver},current:{route:planRoute,Driver:AutoDriver}};
      const run=(q,name,timed)=>{
        const method=methods[name], clock=gameClock(2026,10,1,q.minutes), target=new Vector3(...q.target);
        const isRoute=q.kind==='route';
        if(isRoute){
          const start={seg:graph.segments[q.seg],s:q.s,dir:q.dir,lane:q.lane};
          const before=performance.now(), route=method.route(graph,start,target,clock,turns,q.mode,lanes);
          const ms=performance.now()-before;
          return {output:route,ms:timed?ms:0};
        }
        const driver=new method.Driver();driver.place(new Vector3(...q.position),q.yaw);
        const world={graph,control:G.control,turnRules:turns,clock,obstacles:[],laneUse:lanes};
        const before=performance.now(), planned=driver.plan(world,target), ms=performance.now()-before;
        return {output:{planned,route:driver.route,lane:driver.lane,remaining:driver.remaining,
          signal:driver.signal,activity:driver.activity,gaveUp:driver.gaveUp},ms:timed?ms:0};
      };
      for(const q of queries.slice(0,12)){
        graph.setClock(gameClock(2026,10,1,q.minutes));
        run(q,'old',false);run(q,'current',false);
        await new Promise(r=>requestAnimationFrame(r));
      }
      const rows=[];
      for(let i=0;i<queries.length;i++){
        const q=queries[i], results={};
        graph.setClock(gameClock(2026,10,1,q.minutes));
        // Each side twice, the first and the last call to one side by turns; the faster call counts.
        const order=i%2===0?['old','current','current','old']:['current','old','old','current'];
        for(const name of order){
          const result=run(q,name,true), earlier=results[name];
          const isFirst=earlier===undefined;
          results[name]=isFirst?result:{output:earlier.output,ms:Math.min(earlier.ms,result.ms)};
        }
        const matched=same(results.old.output,results.current.output);
        const hashes=await Promise.all([digest(results.old.output),digest(results.current.output)]);
        rows.push({query:q,oldMs:results.old.ms,currentMs:results.current.ms,matched,hashes,
          routed:results.current.output!==null && results.current.output.planned!==false});
        if(!matched)return {valid:false,rows,old:results.old.output,current:results.current.output};
        await new Promise(r=>requestAnimationFrame(r));
      }
      const stable=window.__game===G && G===window.__qaGame && G.getState()==='playing' && G.getRoadGraph()===source && G.getFrame()===frame;
      if(!stable)throw new Error('session or source graph changed during comparison');
      const summary={};
      for(const kind of ['route','driver'])for(const far of [false,true]){
        const name=far?kind+'-far':kind, group=rows.filter(r=>r.query.kind===kind && !!r.query.far===far);
        summary[name]={count:group.length,routed:group.filter(r=>r.routed).length};
        for(const [side,key] of [['old','oldMs'],['current','currentMs']]){
          const times=group.map(r=>r[key]).toSorted((a,b)=>a-b);
          summary[name][side]={totalMs:times.reduce((a,b)=>a+b,0),maxMs:times.at(-1),p95Ms:times[Math.floor(times.length*.95)]};
        }
      }
      return {valid:true,rows,summary,values,render:G.renderInfo,userAgent:navigator.userAgent,
        segments:graph.segments.length,decks:decks.length,deckGoals:queries.filter(q=>q.onDeck).length,
        origin:frame.origin,turnRules:turns.map(r=>({...r,approach:r.approach.id})),
        laneUse:lanes.map(r=>({...r,seg:r.seg.id})),snapshot:{...snapshot,nodes:[...snapshot.nodes],pieces:[...snapshot.pieces]},
        session:G.debug.logs.query({limit:1}).at(-1)?.traceId,
        errors:G.debug.logs.query({event:/uncaught_error|road_network_failed|log_schema_invalid/})};
    })()`);
    report.regions.push({ region, ...measured });
    save();
    const valid = measured.valid && measured.errors.length === 0 && measured.session === report.session;
    if (!valid) throw new Error(`route comparison failed: ${join(out, "report.json")}`);
    process.stdout.write(
      JSON.stringify({
        region,
        segments: measured.segments,
        decks: measured.decks,
        summary: measured.summary,
        values: measured.values,
      }) + "\n",
    );
  }
  const errors = browser.logs.filter((line) => line.startsWith("[error]") || line.startsWith("[exception]"));
  const hasErrors = errors.length > 0;
  if (hasErrors) throw new Error(JSON.stringify(errors));
  process.stdout.write(JSON.stringify({ report: join(out, "report.json") }) + "\n");
} finally {
  report.host.loadAfter = loadavg();
  report.logs = browser.logs;
  save();
  await browser.close();
}
