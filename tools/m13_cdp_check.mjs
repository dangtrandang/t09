import { spawn } from 'node:child_process';
const port = Number(process.env.CDP_PORT || 9225);
const appUrl = process.env.T09_URL || 'http://127.0.0.1:3000';
const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', [
  '--headless=new', '--no-sandbox', '--disable-gpu', `--remote-debugging-port=${port}`,
  `--user-data-dir=${process.env.TEMP}/t09-m13-chrome`, 'about:blank'
], { stdio: 'ignore' });
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function json(url, init) { const r = await fetch(url, init); if (!r.ok) throw new Error(`${url}: ${r.status}`); return r.json(); }
try {
  let version;
  for (let i = 0; i < 40; i++) { try { version = await json(`http://127.0.0.1:${port}/json/version`); break; } catch { await pause(250); } }
  if (!version) throw new Error('Chrome DevTools did not start');
  const target = await json(`http://127.0.0.1:${port}/json/new?${encodeURIComponent(appUrl)}`, { method: 'PUT' });
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let seq = 0; const pending = new Map(); const failures = { notFound: [], runtime: [] };
  ws.onmessage = event => {
    const msg = JSON.parse(event.data);
    if (msg.method === 'Network.responseReceived' && msg.params.response.status === 404) failures.notFound.push(msg.params.response.url);
    if (msg.method === 'Runtime.exceptionThrown') failures.runtime.push(msg.params.exceptionDetails.text || 'Runtime exception');
    if (msg.id && pending.has(msg.id)) { const p = pending.get(msg.id); pending.delete(msg.id); msg.error ? p.reject(new Error(msg.error.message)) : p.resolve(msg.result); }
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => { const id = ++seq; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); });
  await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable'); await send('Page.navigate', { url: appUrl }); await pause(1800);
  const evalPage = async expression => { const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.text); return r.result.value; };
  const results = [];
  for (const width of [1440, 375]) {
    await send('Page.navigate', { url: appUrl }); await pause(1200);
    await send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width < 600 }); await pause(300);
    const initial = await evalPage(`(()=>({loaded:!!document.querySelector('.command-bar'),overflowX:document.documentElement.scrollWidth>innerWidth,errors:document.querySelector('.load-error')?.innerText||''}))()`);
    const triggerRect = await evalPage(`(()=>{const r=document.querySelector('.weather-trigger')?.getBoundingClientRect();return r?{x:r.x+r.width/2,y:r.y+r.height/2}:null})()`);
    if (triggerRect) { await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: triggerRect.x, y: triggerRect.y }); await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: triggerRect.x, y: triggerRect.y, button: 'left', clickCount: 1 }); await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: triggerRect.x, y: triggerRect.y, button: 'left', clickCount: 1 }); }
    await pause(250);
    const weatherTop = await evalPage(`(()=>({triggerCount:document.querySelectorAll('.weather-trigger').length,expanded:document.querySelector('.weather-trigger')?.getAttribute('aria-expanded'),popover:!!document.querySelector('#weather-effects-popover'),chips:!!document.querySelector('#weather-effects-popover .weather-chips'),text:document.querySelector('#weather-effects-popover')?.innerText||''}))()`);
    await evalPage(`Array.from(document.querySelectorAll('.folder-tab')).find(x=>x.textContent.includes('Khu vực'))?.click()`); await pause(250);
    await evalPage(`Array.from(document.querySelectorAll('.zone-card button')).find(x=>x.textContent.includes('Lập lệnh xuất phát'))?.click()`); await pause(200);
    const dispatch = await evalPage(`(()=>({modal:!!document.querySelector('[role="dialog"][aria-label="Lập Lệnh Thám Hiểm"]'),weather:!!document.querySelector('.weather-dispatch-strip')}))()`);
    await evalPage(`document.querySelector('.dispatch-panel .btn')?.click()`); await pause(100);
    await evalPage(`Array.from(document.querySelectorAll('.folder-tab')).find(x=>x.textContent.includes('Thế giới & Sổ cái'))?.click()`); await pause(200);
    const story = await evalPage(`(()=>{const b=document.querySelector('.story-tapes-block');return {archive:!!b,manualInput:!!b?.querySelector('input,textarea'),decodeButton:!!b?.querySelector('button'),copy:b?.innerText.slice(0,180)||''}})()`);
    const blindVault = await evalPage(`(()=>{const c=document.querySelector('.vault-order-card');return {waitingCard:!!c,waitingCount:document.querySelectorAll('.vault-order-card').length,text:c?.innerText||'',buttons:Array.from(c?.querySelectorAll('button')||[]).map(b=>b.innerText.trim())}})()`);
    await evalPage(`document.querySelector('.btn-admin')?.click()`); await pause(350);
    const admin = await evalPage(`({route:location.pathname,rssLlm:!!Array.from(document.querySelectorAll('.admin-section h3')).find(x=>x.textContent.includes('RSS Thời tiết'))})`);
    const final = await evalPage(`({overflowX:document.documentElement.scrollWidth>innerWidth,scrollWidth:document.documentElement.scrollWidth,innerWidth})`);
    results.push({ width, loaded: initial.loaded, loadError: initial.errors, weatherTriggerRect: triggerRect, weatherTop, dispatchModal: dispatch.modal, weatherInDispatchModal: dispatch.weather, storyTapeArchive: story.archive, storyManualInput: story.manualInput, storyDecodeButton: story.decodeButton, blindVaultWaitingCard: blindVault.waitingCard, blindVaultChoices: blindVault.buttons, adminRoute: admin.route, adminRssLlm: admin.rssLlm, ...final });
    if (width === 375 && blindVault.waitingCard) {
      await evalPage(`(()=>{const c=document.querySelector('.vault-order-card');const b=Array.from(c?.querySelectorAll('button')||[]).find(x=>x.innerText.includes('Mở niêm phong'));b?.click()})()`);
      await pause(500);
      const resolved = await evalPage(`!document.querySelector('.vault-order-card')`);
      results[results.length-1].blindVaultResolved = resolved;
    }
    await evalPage(`history.pushState({},'', '/');dispatchEvent(new PopStateEvent('popstate'))`); await pause(250);
  }
  ws.close();
  console.log(JSON.stringify({ results, notFound: failures.notFound, runtimeErrors: failures.runtime }, null, 2));
  if (results.some(r => !r.loaded || !r.weatherTop.chips || !r.dispatchModal || !r.weatherInDispatchModal || !r.storyTapeArchive || r.storyManualInput || !r.storyDecodeButton || !r.blindVaultWaitingCard || r.blindVaultChoices?.length !== 3 || !r.adminRssLlm || r.overflowX) || results.find(r=>r.width===375)?.blindVaultResolved !== true || failures.notFound.length || failures.runtime.length) process.exitCode = 1;
} finally { chrome.kill(); }
