import { spawn } from 'node:child_process';
const chromePath = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const chrome = spawn(chromePath, ['--headless=new','--no-sandbox','--disable-gpu','--remote-allow-origins=*','--remote-debugging-port=9223','--user-data-dir=' + process.env.TEMP + '/t09-m54-chrome','about:blank'], { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function json(url, init) { const r = await fetch(url, init); if (!r.ok) throw new Error(`${url} returned ${r.status}: ${await r.text()}`); return r.json(); }
try {
  let version;
  for (let i=0;i<40;i++) { try { version=await json('http://127.0.0.1:9223/json/version'); break; } catch { await sleep(250); } }
  if (!version) throw new Error('Chrome DevTools endpoint did not start.');
  const target = await json('http://127.0.0.1:9223/json/new?http://127.0.0.1:3010', { method:'PUT' });
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve,reject)=>{ ws.onopen=resolve; ws.onerror=reject; });
  let seq=0; const pending=new Map();
  ws.onmessage=e=>{ const m=JSON.parse(e.data); if(m.id&&pending.has(m.id)){ const p=pending.get(m.id); pending.delete(m.id); m.error?p.reject(new Error(m.error.message)):p.resolve(m.result); } };
  const send=(method,params={})=>new Promise((resolve,reject)=>{const id=++seq;pending.set(id,{resolve,reject});ws.send(JSON.stringify({id,method,params}));});
  await send('Page.enable'); await send('Runtime.enable');
  await sleep(1800);
  async function evaluate(expression) { const result=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true}); if(result.exceptionDetails)throw new Error(result.exceptionDetails.text); return result.result.value; }
  const layout=[];
  for (const width of [1440,375]) { await send('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600}); await sleep(250); layout.push(await evaluate(`(()=>{const bar=document.querySelector('.bar-actions');return {width:innerWidth,scrollWidth:document.documentElement.scrollWidth,overflowX:document.documentElement.scrollWidth>innerWidth,barScroll:bar?.scrollWidth,barClient:bar?.clientWidth,buttonCount:bar?.querySelectorAll('button').length}})()`)); }
  if(layout.some(x=>x.overflowX)) throw new Error(`Horizontal overflow found: ${JSON.stringify(layout)}`);
  await send('Emulation.clearDeviceMetricsOverride');
  const tracks=await evaluate(`fetch('/api/audio/tracks').then(async r=>({status:r.status,...await r.json()}))`);
  if(tracks.status!==200||!tracks.tracks?.length) throw new Error(`No real audio track: ${JSON.stringify(tracks)}`);
  const fetched=await evaluate(`fetch(${JSON.stringify(tracks.tracks[0].url)}).then(r=>({status:r.status,type:r.headers.get('content-type')}))`);
  if(fetched.status!==200) throw new Error(`Audio file fetch failed: ${JSON.stringify(fetched)}`);
  const buttonBox=await evaluate(`(()=>{const r=document.querySelector('.ambient-toggle')?.getBoundingClientRect();return r?{x:r.x+r.width/2,y:r.y+r.height/2}:null})()`);
  if(!buttonBox) throw new Error('Ambient toggle is not visible.');
  await send('Input.dispatchMouseEvent',{type:'mousePressed',x:buttonBox.x,y:buttonBox.y,button:'left',clickCount:1});
  await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:buttonBox.x,y:buttonBox.y,button:'left',clickCount:1});
  await sleep(1200);
  const audio=await evaluate(`(()=>{const a=document.querySelector('audio');return {paused:a?.paused,duration:a?.duration,src:a?.currentSrc,error:document.querySelector('.ambient-error')?.textContent}})()`);
  if(audio.paused!==false||!(audio.duration>0)) throw new Error(`HTML audio element is not actually playing: ${JSON.stringify(audio)}`);
  const journey=await evaluate(`(async()=>{await fetch('/api/admin/reset',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({confirm:'RESET'})});let r=await fetch('/api/actions/dispatch',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({scavengerId:'scav-cautious',zoneId:'old_tenement'})});let d=await r.json();if(!r.ok)throw Error(JSON.stringify(d));let a=await fetch('/api/admin/time-advance',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({hours:36})});let aj=await a.json();if(!a.ok)throw Error(JSON.stringify(aj));let s=await fetch('/api/state').then(r=>r.json());for(let i=0;i<3&&!s.priority_queue?.return_reports?.length;i++){let ar=await fetch('/api/admin/time-advance',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({hours:36})});let ajx=await ar.json();s=await fetch('/api/state').then(r=>r.json());}return {dispatch:d,advance:aj,reportCount:s.priority_queue?.return_reports?.length||0,reports:(s.priority_queue?.return_reports||[]).map(x=>({name:x.scavenger_name,zone:x.zone_name,logs:x.journey_logs?.length,loot:x.loot_empty?'none':x.loot?.length})),expeditions:s.expeditions.map(e=>({phase:e.phase,id:e.id}))}})()`);
  await send('Page.reload'); await sleep(1300);
  const reportVisible=await evaluate(`document.body.innerText.includes('Phiếu kết quả') || document.body.innerText.includes('Báo cáo chuyến đi vừa về')`);
  console.log(JSON.stringify({layout,tracks:tracks.tracks.map(t=>t.name),fetched,audio,journey,reportVisible},null,2));
  if(!reportVisible||journey.reportCount<1) throw new Error('Return report did not appear in the rendered command desk.');
  ws.close();
} finally { chrome.kill(); }
