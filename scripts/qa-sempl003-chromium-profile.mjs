// Diagnostic only. No D18 acceptance samples, no production data, no raw traces exported.
import assert from 'node:assert/strict';
import {readFile,readdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
const INIT='SEMPL003_PROFILE_INIT',END='SEMPL003_PROFILE_DCL';
const quantile=(a,p)=>[...a].sort((a,b)=>a-b)[Math.ceil(a.length*p)-1]??null;
const stats=a=>({n:a.length,median:quantile(a,.5),p95:quantile(a,.95),max:a.length?Math.max(...a):null});
const finite=n=>typeof n==='number'&&Number.isFinite(n);
function union(intervals){
 const sorted=intervals.filter(([a,b])=>b>a).sort((a,b)=>a[0]-b[0]);let total=0,end=-Infinity;
 for(const [a,b] of sorted){if(a>=end){total+=b-a;end=b;}else if(b>end){total+=b-end;end=b;}}
 return total/1000;
}
async function procSnapshot(){
 const out={threads:{},pressure:null,steal:null};
 try{
  const pressure=await readFile('/proc/pressure/cpu','utf8');
  const match=pressure.match(/^some .*total=(\d+)/m);if(match)out.pressure=Number(match[1]);
 }catch{}
 try{const fields=(await readFile('/proc/stat','utf8')).split('\n')[0].trim().split(/\s+/);out.steal=Number(fields[8]);}catch{}
 // Only Chromium processes; record main renderer thread runtime and runnable wait.
 for(const p of (await readdir('/proc')).filter(s=>/^\d+$/.test(s))){
  try{
   const comm=(await readFile('/proc/'+p+'/comm','utf8')).trim();
   if(!/chrome|chromium|CrRendererMain/i.test(comm))continue;
   for(const t of await readdir('/proc/'+p+'/task')){
    try{
     const name=(await readFile('/proc/'+p+'/task/'+t+'/comm','utf8')).trim();
     if(name!=='CrRendererMain')continue;
     const [runtime,wait,slices]=(await readFile('/proc/'+p+'/task/'+t+'/schedstat','utf8')).trim().split(/\s+/).map(Number);
     if([runtime,wait,slices].every(finite))out.threads[p+':'+t]={runtime,wait,slices};
    }catch{}
   }
  }catch{}
 }
 return out;
}
async function readTrace(cdp,stream){
 assert.ok(stream,'Tracing did not return a stream');
 let parts=[];
 try{for(;;){const r=await cdp.send('IO.read',{handle:stream});parts.push(r.base64Encoded?Buffer.from(r.data,'base64'):Buffer.from(r.data));if(r.eof)break;}}
 finally{await cdp.send('IO.close',{handle:stream});}
 return JSON.parse(Buffer.concat(parts).toString('utf8')).traceEvents;
}
function summarizeTrace(events,before,after,nav){
 const starts=events.filter(e=>e.name===INIT&&finite(e.ts));
 const ends=events.filter(e=>e.name===END&&finite(e.ts));
 const pairs=starts.flatMap(a=>ends.filter(b=>b.pid===a.pid&&b.tid===a.tid&&b.ts>a.ts).map(b=>[a,b]));
 assert.equal(pairs.length,1,'Expected one matched main-frame init/DCL user timing pair');
 const [a,b]=pairs[0],lo=a.ts,hi=b.ts;
 const main=events.filter(e=>e.pid===a.pid&&e.tid===a.tid&&e.ph==='X'&&finite(e.ts)&&finite(e.dur)&&e.dur>0&&e.ts<hi&&e.ts+e.dur>lo);
 const interval=e=>[Math.max(lo,e.ts),Math.min(hi,e.ts+e.dur)];
 const groups={
  scripting:/^(EvaluateScript|FunctionCall|RunMicrotasks|V8\.Execute|v8\.run|CompileScript|V8\.CompileCode|v8\.compile|EventDispatch|TimerFire|FireAnimationFrame|RunCallback)$/,
  parsing:/^(ParseHTML|ParseAuthorStyleSheet|ParseCSS)$/,
  layout:/^(UpdateLayoutTree|RecalculateStyles|Layout|InvalidateLayout|ScheduleStyleRecalculation)$/,
  rendering:/^(PrePaint|Paint|PaintImage|Layerize|UpdateLayer|CompositeLayers|Commit|UpdateLayerTree)$/,
  gc:/^(MajorGC|MinorGC|GCEvent|V8\.GC.*)$/,
  task:/^(RunTask|ThreadControllerImpl::RunTask|TaskQueueManager::ProcessTaskFromWorkQueue|ThreadControllerImpl::DoWork)$/
 };
 const result={windowMs:(hi-lo)/1000,traceMainEvents:main.length,...nav};
 assert.ok(main.length>0,'Missing renderer timeline complete events');
 for(const [key,re] of Object.entries(groups))result[key+'Ms']=union(main.filter(e=>re.test(e.name)).map(interval));
 const recognized=main.filter(e=>Object.entries(groups).some(([k,re])=>k!=='task'&&re.test(e.name)));
 result.recognizedUnionMs=union(recognized.map(interval));
 // Task wall coverage includes nested work; categories above can overlap. No additive attribution.
 result.uncoveredTaskMs=Math.max(0,result.taskMs-result.recognizedUnionMs);
 result.topEvents=Object.entries(Object.groupBy(main,e=>e.name)).map(([name,rows])=>({name,count:rows.length,wallUnionMs:union(rows.map(interval))})).sort((x,y)=>y.wallUnionMs-x.wallUnionMs).slice(0,12);
 const key=a.pid+':'+a.tid,old=before.threads[key],now=after.threads[key];
 result.schedRuntimeMs=old&&now&&now.runtime>=old.runtime?(now.runtime-old.runtime)/1e6:null;
 result.schedRunnableWaitMs=old&&now&&now.wait>=old.wait&&(old.wait>0||now.wait>0)?(now.wait-old.wait)/1e6:null;
 result.schedSlices=old&&now&&now.slices>=old.slices?now.slices-old.slices:null;
 result.hostCpuPressureSomeMs=finite(before.pressure)&&finite(after.pressure)&&after.pressure>=before.pressure?(after.pressure-before.pressure)/1000:null;
 result.hostStealTicks=finite(before.steal)&&finite(after.steal)&&after.steal>=before.steal?after.steal-before.steal:null;
 // schedstat covers the complete navigation observation, not precisely the trace subwindow.
 return result;
}
function safeProfile(profile){
 const nodes=new Map(profile.nodes.map(n=>[n.id,n]));
 const counts={};
 for(let i=0;i<(profile.samples??[]).length;i++){
  const node=nodes.get(profile.samples[i]);if(!node)continue;
  const frame=node.callFrame;
  const name=String(frame.functionName||'(anonymous)').replace(/[^a-zA-Z0-9_$.<> ():-]/g,'?').slice(0,100);
  let file='(native)';
  try{const u=new URL(frame.url);file=u.protocol==='http:'&&['127.0.0.1','localhost'].includes(u.hostname)?u.pathname.split('/').pop().replace(/[^a-zA-Z0-9_.-]/g,'?').slice(0,100):'(other)';}catch{}
  const key=name+' @ '+file+':'+frame.lineNumber;
  counts[key]=(counts[key]??0)+1;
 }
 return {samples:profile.samples?.length??0,top:Object.entries(counts).sort((a,b)=>b[1]-a[1]).slice(0,10).map(([functionLabel,samples])=>({functionLabel,samples}))};
}
export async function profileApproved({chromium,expect,session,origin,baseline,path,assertCandidate,workDir}){
 assert.equal(process.env.QA_ISOLATED_ENV,'true');
 assert.equal(process.env.SC_STRUCTURAL_RPC+'/'+process.env.SC_STRUCTURAL_RPC_RELEASE,'false/false');
 assert.equal(origin,'http://127.0.0.1:3314');assert.equal(baseline,'http://127.0.0.1:3315');
 const sessions={};const results=[];
 try{
  // Preserve identical browser binary, viewport, fixture and authenticated role.
  for(const [key,host] of [['base',baseline],['candidate',origin]]){
   const s=await session(chromium,{width:1440,height:1000},host,'segreteria');sessions[key]={...s,host};
   s.page.on('pageerror',()=>{sessions[key].pageErrors=(sessions[key].pageErrors??0)+1;});
   await s.page.addInitScript(({init,end})=>{
    if(window!==window.top)return;
    performance.mark(init);
    document.addEventListener('DOMContentLoaded',()=>performance.mark(end),{once:true});
   },{init:INIT,end:END});
   sessions[key].pageCdp=await s.context.newCDPSession(s.page);
   sessions[key].browserCdp=await s.browser.newBrowserCDPSession();
   await sessions[key].pageCdp.send('Profiler.enable');
   await sessions[key].pageCdp.send('Profiler.setSamplingInterval',{interval:1000});
  }
  async function navigate(key){
   const s=sessions[key],r=await s.page.goto(s.host+path,{waitUntil:'domcontentloaded'});
   assert.equal(r?.status(),200);assert.equal(new URL(s.page.url()).pathname,path);
   await expect(s.page.getByRole('heading',{level:1}).first()).toBeVisible();
   if(key==='candidate')await assertCandidate(s.page);
  }
  async function observe(key,rate,pair){
   const s=sessions[key],cdp=s.browserCdp;
   const complete=new Promise(resolve=>cdp.once('Tracing.tracingComplete',resolve));
   await cdp.send('Tracing.start',{transferMode:'ReturnAsStream',traceConfig:{recordMode:'recordUntilFull',includedCategories:['devtools.timeline','disabled-by-default-devtools.timeline','blink.user_timing','v8','toplevel','renderer.scheduler','disabled-by-default-devtools.timeline.frame']}});
   let before,after,nav,profile;
   try{
    await s.pageCdp.send('Profiler.start');
    before=await procSnapshot();
    // Only the navigation and DCL window are profiled; validations do not run inside this interval.
    const response=await s.page.goto(s.host+path,{waitUntil:'domcontentloaded'});
    assert.equal(response?.status(),200);assert.equal(new URL(s.page.url()).pathname,path);
    after=await procSnapshot();
    profile=(await s.pageCdp.send('Profiler.stop')).profile;
    nav=await s.page.evaluate(({init,end})=>{
     const n=performance.getEntriesByType('navigation')[0];
     const a=performance.getEntriesByName(init)[0],b=performance.getEntriesByName(end)[0];
     return {ttfbMs:n.responseStart-n.requestStart,downloadMs:n.responseEnd-n.responseStart,postResponseDomMs:n.domContentLoadedEventStart-n.responseEnd,transferBytes:n.transferSize,initToDclMs:a&&b?b.startTime-a.startTime:null};
    },{init:INIT,end:END});
    assert.ok(finite(nav.initToDclMs),'User timing marks absent');
   }finally{await cdp.send('Tracing.end');}
   const event=await complete;assert.equal(event.dataLossOccurred??false,false,'Chromium trace buffer lost data');
   const trace=await readTrace(cdp,event.stream);
   const summary=summarizeTrace(trace,before,after,nav);
   // Profile spans navigation and scheduling observation; sampled functions are clues, not exact durations.
   const row={key,rate,pair,...summary,cpuProfile:safeProfile(profile)};
   results.push(row);console.log(JSON.stringify({type:'SEMPL003_CHROMIUM_PROFILE',...row}));
   await expect(s.page.getByRole('heading',{level:1}).first()).toBeVisible();
   if(key==='candidate')await assertCandidate(s.page);
  }
  // Controlled renderer CPU intervention. Neither arm is a D18 acceptance benchmark.
  // Eight predetermined pairs at each rate; balance arm order across four batches.
  let pair=0;
  for(const rate of [1,4,4,1]){
   for(const key of ['base','candidate'])await sessions[key].pageCdp.send('Emulation.setCPUThrottlingRate',{rate});
   for(const key of ['base','candidate'])await navigate(key);
   for(let j=0;j<4;j++,pair++)for(const key of pair%2?['candidate','base']:['base','candidate'])await observe(key,rate,pair);
  }
  const metrics=['windowMs','scriptingMs','parsingMs','layoutMs','renderingMs','gcMs','taskMs','recognizedUnionMs','uncoveredTaskMs','ttfbMs','downloadMs','postResponseDomMs','transferBytes','schedRuntimeMs','schedRunnableWaitMs','schedSlices','hostCpuPressureSomeMs','hostStealTicks'];
  for(const rate of [1,4])for(const metric of metrics){
   const b=results.filter(x=>x.rate===rate&&x.key==='base').map(x=>x[metric]).filter(finite);
   const c=results.filter(x=>x.rate===rate&&x.key==='candidate').map(x=>x[metric]).filter(finite);
   console.log(JSON.stringify({type:'SEMPL003_PROFILE_SUMMARY',rate,metric,baseline:stats(b),candidate:stats(c)}));
  }
  for(const key of ['base','candidate'])assert.equal(sessions[key].pageErrors??0,0,'Browser errors during profiling');
  await writeFile(join(workDir,'sempl003-chromium-profile-sanitized.json'),JSON.stringify(results,null,2));
  console.log('PROFILE COMPLETE — diagnostic only; D18 unchanged and not evaluated; no raw traces, no credentials exported');
 }finally{
  for(const s of Object.values(sessions)){await s.browser.close();}
 }
}
