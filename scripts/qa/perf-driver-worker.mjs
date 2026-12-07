// AutoDriver's route choice through the real route worker (QA_WORKER=1, just measure-driver-worker)
// against the synchronous AutoDriver.plan and planRoute of QA_REFERENCE, on the game's own road
// graph and regulations: car and walk routes both ways at two hours, plans from a lane, facing the
// wrong way, 20 m off the road and (?expressway) up on the decks. Every output must match value for
// value (Object.is), and the page's CPU around each plan is timed apart from the wait for the reply.
// Why a file of its own and not perf-route-search.mjs (PR #12, planRoute's own cost): that script
// times planRoute against its merge base, this one the worker against the synchronous driver, and
// the two land on main apart.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { cpus, loadavg } from "node:os";
import { join } from "node:path";
import { launch } from "./browser.mjs";

// The synchronous AutoDriver to compare with: main before the route worker (#14's port) by default.
const requestedReference = process.env.QA_REFERENCE ?? "bfedf8c0c07267769b1e24b2cca8eae3a9592f77";
const reference = execFileSync("git", ["rev-parse", "--verify", `${requestedReference}^{commit}`], {
  encoding: "utf8",
}).trim();
const out = join(".qa/perf", new Date().toISOString().replace(/[:.]/g, "-") + "-driver-worker");
mkdirSync(out, { recursive: true });
const sources = {};
const currentSources = {};
const workerRoutes = process.env.QA_WORKER === "1";
for (const name of ["navigation", "autoDriver"]) {
  const source = execFileSync("git", ["show", `${reference}:src/game/${name}.ts`], { encoding: "utf8" });
  sources[name] = createHash("sha256").update(source).digest("hex");
  let served = source
    .replaceAll('from "../', 'from "../../../src/')
    .replaceAll('from "./', 'from "../../../src/game/');
  const isDriver = name === "autoDriver";
  if (isDriver) served = served.replace('from "../../../src/game/navigation"', 'from "./navigation-before"');
  writeFileSync(join(out, `${name}-before.ts`), served);
  const current = readFileSync(`src/game/${name}.ts`, "utf8");
  currentSources[name] = createHash("sha256").update(current).digest("hex");
  writeFileSync(join(out, `${name}-current.txt`), current);
}
for (const name of ["drivingRoute", "drivingRouteData", "drivingRoutePlanner", "drivingRoute.worker"]) {
  const current = readFileSync(`src/game/${name}.ts`, "utf8");
  currentSources[name] = createHash("sha256").update(current).digest("hex");
  writeFileSync(join(out, `${name}-current.txt`), current);
}
/**
 * Where the routes are compared: the page starts at the first and warps to each next one.
 * QA_REGIONS=Shiba with QA_PARAMS=expressway=1 puts the decks (and the starts up on them) in the graph.
 */
const PLACES = { Tokyo: [35.681236, 139.767125], Azuma: [35.7101, 139.8015], Shiba: [35.6537, 139.7508] };
const regions = (process.env.QA_REGIONS ?? "Tokyo,Azuma").split(",");
const isKnownRegion = regions.every((region) => Object.hasOwn(PLACES, region));
if (!isKnownRegion) throw new Error(`QA_REGIONS: one of ${Object.keys(PLACES).join(", ")}`);
const url = new URL(process.env.QA_URL ?? "http://localhost:5173/tokyo-od-game/");
for (const [key, value] of Object.entries({
  seed: "20261006",
  start: PLACES[regions[0]].join(","),
  time: "night",
  weather: "rain",
}))
  url.searchParams.set(key, value);
// QA_PARAMS="expressway=1" overrides or adds query parameters, as in perf-road-streaming.mjs.
for (const [key, value] of new URLSearchParams(process.env.QA_PARAMS ?? "")) url.searchParams.set(key, value);
const report = {
  reference,
  sources,
  currentSources,
  workerRoutes,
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
  // Why not the 30 s alone: with other runs on the host (load average 170, 2026-12-07) the first
  // road graph had not arrived by then, and the comparison stopped on a page without roads.
  let hasRoads = false;
  for (let i = 0; i < 180 && !hasRoads; i++) {
    hasRoads = await browser.evaluate(
      "__game.getState()==='playing' && __game.getRoadGraph()?.segments.length>100 && !__game.debug.roads.input().loading",
    );
    if (!hasRoads) await browser.sleep(1000);
  }
  if (!hasRoads) throw new Error("the first road graph did not arrive");
  report.session = await browser.evaluate("__game.debug.logs.query({event:'session_start'}).at(-1)?.traceId");
  for (const region of regions) {
    const isWarp = region !== regions[0];
    if (isWarp) {
      const [lat, lon] = PLACES[region];
      await browser.evaluate(`(async()=>{
        const G=__game, before=G.getRoadGraph();
        G.debug.roads.warp({name:'QA route ${region}',kind:'QA',lat:${lat},lon:${lon}});
        for(let i=0;i<360;i++){
          const input=G.debug.roads.input(), origin=G.getFrame().origin;
          const done=G.getRoadGraph()!==before && !input.loading &&
            Math.abs(origin.lat-${lat})<0.00001 && Math.abs(origin.lon-${lon})<0.00001;
          if(done)return;
          await new Promise(r=>setTimeout(r,250));
        }
        throw new Error('${region} road graph did not arrive');
      })()`);
      await browser.sleep(10000);
    }
    const measured = await browser.evaluate(`(async()=>{
      const G=__game, source=G.getRoadGraph(), frame=G.getFrame();
      const playing=G.getState()==='playing' && source?.segments.length>100 && !G.debug.roads.input().loading;
      if(!playing)throw new Error('gameplay or road data missing (check for HMR)');
      const {RoadGraph}=await import(new URL('src/world/roads.ts',location.href).href);
      const {gameClock}=await import(new URL('src/world/ruleTime.ts',location.href).href);
      const {planRoute}=await import(new URL('src/game/navigation.ts',location.href).href);
      const {AutoDriver}=await import(new URL('src/game/autoDriver.ts',location.href).href);
      const {DrivingRoutePlanner}=await import(new URL('src/game/drivingRoutePlanner.ts',location.href).href);
      const {onLogLine}=await import(new URL('src/log.ts',location.href).href);
      const {isOnGround,isDrivable}=await import(new URL('src/world/roadClass.ts',location.href).href);
      const {CAR_RIDE_HEIGHT}=await import(new URL('src/physics/carBody.ts',location.href).href);
      const planner=new DrivingRoutePlanner();
      const spans=new WeakMap(), finish=planner.finish;
      planner.finish=function(job,...args){
        spans.set(job.owner,job.span.spanId);
        return finish.call(this,job,...args);
      };
      const routeLogs=[];
      const stopLogs=onLogLine((_line,entry)=>{
        if(entry.event==='route_plan_prepared'||entry.event==='route_plan_applied')routeLogs.push(entry);
      });
      planner.warm();
      try {
      const {planRoute:oldRoute}=await import(new URL(${JSON.stringify(out + "/navigation-before.ts")},location.href).href);
      const {AutoDriver:OldDriver}=await import(new URL(${JSON.stringify(out + "/autoDriver-before.ts")},location.href).href);
      const snapshot=source.snapshot(), graph=RoadGraph.restore(snapshot,frame), a=G.getApplied();
      // The game's terrain on the page's graph, as main.ts binds it: the worker's restored graph has none.
      graph.ground=source.ground;
      const turns=(a?.turnRules??[]).map(r=>({...r,approach:graph.segments[r.approach.id]}));
      const lanes=(a?.laneUse??[]).map(r=>({...r,seg:graph.segments[r.seg.id]}));
      const streets=graph.segments.filter(s=>s.line.kind!=='highway' && s.line.width>=3);
      const queries=[];
      for(let i=0;i<32;i++){
        const seg=streets[(i*37)%streets.length], goal=streets[(i*83+Math.floor(streets.length/3))%streets.length];
        const target=graph.sample(goal,goal.length*.65).pos;
        for(const dir of [1,-1])for(const minutes of [600,1320])for(const mode of ['car','walk']){
          queries.push({kind:'route',seg:seg.id,s:seg.length*.35,dir,lane:i%seg.lanes,
            target:target.toArray(),minutes,mode});
        }
        const sample=graph.sample(seg,seg.length*.35), travel=sample.dir.multiplyScalar(seg.oneway||1);
        for(const placement of ['lane','reverse','offroad']){
          const pos=sample.pos.clone();
          const off=placement==='offroad'?20:Math.min(2,seg.line.width*.25);
          pos.x+=travel.z*off;pos.z-=travel.x*off;
          const yaw=Math.atan2(travel.x,travel.z)+(placement==='reverse'?Math.PI:0);
          queries.push({kind:'driver',placement,position:pos.toArray(),yaw,target:target.toArray(),minutes:1320});
        }
      }
      // Cars up on the decks (?expressway): locate answers the deck, and aimInReach and the lane links
      // come into the routes. Every third goal is off the road map, where the closest road may be out of reach.
      const decks=graph.segments.filter(s=>!isOnGround(s.line) && isDrivable(s.line,'autopilot') && s.length>30);
      for(let i=0;i<Math.min(32,decks.length);i++){
        const seg=decks[(i*53)%decks.length], goal=decks[(i*97+Math.floor(decks.length/3))%decks.length];
        const target=graph.sample(goal,goal.length/2).pos;
        if(i%3===2)target.x+=3000;
        const s=seg.length/2, sample=graph.sample(seg,s), pos=sample.pos.clone();
        pos.y=graph.surfaceY(seg,s)+CAR_RIDE_HEIGHT;
        for(const placement of ['deck','deckReverse']){
          const yaw=Math.atan2(sample.dir.x,sample.dir.z)+(placement==='deckReverse'?Math.PI:0);
          queries.push({kind:'driver',placement,position:pos.toArray(),yaw,target:target.toArray(),minutes:600});
        }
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
      const run=async(q,name,timed)=>{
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
        const useWorker=${workerRoutes} && name==='current';
        const logStart=routeLogs.length;
        const before=performance.now();
        const planned=useWorker?await driver.planAsync({...world,planner},target):driver.plan(world,target);
        const ms=performance.now()-before;
        const spanId=spans.get(driver);
        const logs=routeLogs.slice(logStart).filter(e=>e.spanId===spanId);
        const prepared=logs.find(e=>e.event==='route_plan_prepared');
        const applied=logs.find(e=>e.event==='route_plan_applied');
        if(useWorker && (prepared?.backend!=='worker'||applied===undefined))
          throw new Error('actual route Worker was not used or metrics missing');
        if(useWorker && logs.filter(e=>e.event==='route_plan_prepared').length!==1)
          throw new Error('route metrics contain multiple attempts');
        return {output:{planned,route:driver.route,lane:driver.lane,remaining:driver.remaining,
          signal:driver.signal,activity:driver.activity,gaveUp:driver.gaveUp},ms:timed?ms:0,
          worker:useWorker?{...prepared,driverMainMs:applied.mainMs,mainMs:applied.mainMs+prepared.restoreMs}:undefined};
      };
      for(const q of [...queries.slice(0,12),...queries.filter(q=>q.kind==='driver').slice(0,3)]){
        graph.setClock(gameClock(2026,10,1,q.minutes));
        await run(q,'old',false);await run(q,'current',false);
        await new Promise(r=>requestAnimationFrame(r));
      }
      const rows=[];
      for(let i=0;i<queries.length;i++){
        const q=queries[i], results={};
        graph.setClock(gameClock(2026,10,1,q.minutes));
        for(const name of i%2===0?['old','current']:['current','old'])results[name]=await run(q,name,true);
        const matched=same(results.old.output,results.current.output);
        const hashes=await Promise.all([digest(results.old.output),digest(results.current.output)]);
        const routed=q.kind==='route'?results.current.output:results.current.output.route;
        rows.push({query:q,oldMs:results.old.ms,currentMs:results.current.ms,worker:results.current.worker,matched,hashes,
          hasRoute:routed!==null,links:routed?.links?.length??0});
        if(!matched)return {valid:false,rows,old:results.old.output,current:results.current.output};
        await new Promise(r=>requestAnimationFrame(r));
      }
      const stable=window.__game===G && G.getState()==='playing' && G.getRoadGraph()===source && G.getFrame()===frame;
      if(!stable)throw new Error('session or source graph changed during comparison');
      const summary={};
      for(const kind of ['route','driver']){
        const group=rows.filter(r=>r.query.kind===kind);summary[kind]={count:group.length};
        for(const [name,key] of [['old','oldMs'],['current','currentMs']]){
          const times=group.map(r=>r[key]).toSorted((a,b)=>a-b);
          summary[kind][name]={totalMs:times.reduce((a,b)=>a+b,0),maxMs:times.at(-1),p95Ms:times[Math.floor(times.length*.95)]};
        }
      }
      const workerTimes=rows.filter(r=>r.worker).map(r=>r.worker.mainMs).toSorted((a,b)=>a-b);
      const workerCpu=workerTimes.length?{count:workerTimes.length,totalMs:workerTimes.reduce((a,b)=>a+b,0),
        maxMs:workerTimes.at(-1),p95Ms:workerTimes[Math.floor(workerTimes.length*.95)]}:null;
      const deckRows=rows.filter(r=>r.query.placement==='deck'||r.query.placement==='deckReverse');
      const deckCases={count:deckRows.length,routes:0,linked:0,onDeck:0};
      for(const r of deckRows){
        const p=new Vector3(...r.query.position), hit=graph.locate(p,25);
        if(hit && !isOnGround(hit.seg.line))deckCases.onDeck++;
        if(r.hasRoute)deckCases.routes++;
        if(r.links>0)deckCases.linked++;
      }
      return {valid:true,rows,summary,values,render:G.renderInfo,userAgent:navigator.userAgent,
        workerCpu,deckCases,
        segments:graph.segments.length,origin:frame.origin,turnRules:turns.map(r=>({...r,approach:r.approach.id})),
        laneUse:lanes.map(r=>({...r,seg:r.seg.id})),
        // Without the cells (built again from the segments on restore): with them a 2373-segment graph
        // came back from the page as no value at all.
        snapshot:{...snapshot,nodes:[...snapshot.nodes],pieces:null},
        session:G.debug.logs.query({event:'session_start'}).at(-1)?.traceId,
        errors:G.debug.logs.query({event:/uncaught_error|road_network_failed|route_worker_failed|log_schema_invalid/})};
      } finally {stopLogs();planner.dispose();}
    })()`);
    const isAnswered = measured !== undefined;
    if (!isAnswered) throw new Error(`${region}: the page returned no value (too large for DevTools?)`);
    report.regions.push({ region, ...measured });
    save();
    const valid = measured.valid && measured.errors.length === 0;
    if (!valid) throw new Error(`route comparison failed: ${join(out, "report.json")}`);
    process.stdout.write(
      JSON.stringify({
        region,
        segments: measured.segments,
        summary: measured.summary,
        values: measured.values,
        workerCpu: measured.workerCpu,
        deckCases: measured.deckCases,
      }) + "\n",
    );
  }
  const errors = browser.logs.filter((line) => line.startsWith("[error]") || line.startsWith("[exception]"));
  const hasErrors = errors.length > 0;
  if (hasErrors) throw new Error(JSON.stringify(errors));
  process.stdout.write(JSON.stringify({ report: join(out, "report.json") }) + "\n");
} finally {
  report.logs = browser.logs;
  save();
  await browser.close();
}
