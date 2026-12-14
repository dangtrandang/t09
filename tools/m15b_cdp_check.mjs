import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const serverPort = Number(process.env.M15B_QA_PORT || 3102);
const cdpPort = Number(process.env.CDP_PORT || 9229);
const appUrl = `http://127.0.0.1:${serverPort}`;
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 't09-m15b-cdp-'));
const dbPath = path.join(tmpDir, 'qa.sqlite');

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function apiJson(url, init) {
  const r = await fetch(url, init);
  const text = await r.text();
  if (!r.ok) throw new Error(`${url} -> ${r.status}: ${text}`);
  return text ? JSON.parse(text) : {};
}

const server = spawn(process.execPath, ['dist/index.js'], {
  env: { ...process.env, HOST: '127.0.0.1', PORT: String(serverPort), DB_PATH: dbPath, COMMANDER_PASSWORD: '', ADMIN_TOKEN: '' },
  stdio: 'ignore',
});

const chrome = spawn(
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  [
    '--headless=new',
    '--no-sandbox',
    '--disable-gpu',
    `--remote-debugging-port=${cdpPort}`,
    `--user-data-dir=${path.join(tmpDir, 'chrome')}`,
    'about:blank',
  ],
  { stdio: 'ignore' },
);

try {
  for (let i = 0; i < 40; i++) {
    try {
      const h = await apiJson(`${appUrl}/health`);
      if (h.status === 'ok') break;
    } catch {
      await pause(200);
    }
  }

  // Seed turning-point events across 3 distinct days so day #1 collapses by default!
  await apiJson(`${appUrl}/api/state`);
  // Day 1: wanderer rejected
  const w1 = await apiJson(`${appUrl}/api/admin/spawn-wanderer`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  await apiJson(`${appUrl}/api/actions/wanderers/${w1.id}/resolve`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ decision: 'REJECT' }) });

  // Advance +24h -> Day 2: conflict POWER resolved
  await apiJson(`${appUrl}/api/admin/time-advance`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hours: 24 }) });
  const c2 = await apiJson(`${appUrl}/api/admin/spawn-conflict`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ category: 'POWER' }) });
  await apiJson(`${appUrl}/api/actions/conflicts/${c2.id}/resolve`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ optionId: c2.options[0].id }) });

  // Advance +24h -> Day 3: MURDER case spawned
  await apiJson(`${appUrl}/api/admin/time-advance`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hours: 24 }) });
  await apiJson(`${appUrl}/api/admin/spawn-case`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ crimeType: 'MURDER' }) });

  let version;
  for (let i = 0; i < 40; i++) {
    try {
      version = await apiJson(`http://127.0.0.1:${cdpPort}/json/version`);
      break;
    } catch {
      await pause(250);
    }
  }
  if (!version) throw new Error('Chrome DevTools did not start');

  const target = await apiJson(`http://127.0.0.1:${cdpPort}/json/new?${encodeURIComponent(appUrl)}`, { method: 'PUT' });
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = reject;
  });

  let seq = 0;
  const pending = new Map();
  const failures = { notFound: [], runtime: [] };
  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message));
      else resolve(msg.result);
    } else if (msg.method === 'Network.responseReceived') {
      const st = msg.params?.response?.status;
      const u = msg.params?.response?.url || '';
      if (st >= 400 && !u.includes('favicon')) failures.notFound.push(`${st} ${u}`);
    } else if (msg.method === 'Runtime.exceptionThrown') {
      failures.runtime.push(msg.params?.exceptionDetails?.text || 'Runtime exception');
    }
  };
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++seq;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
  const evalJs = async (expression) => {
    const res = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    return res.result?.value;
  };

  await send('Page.enable');
  await send('Network.enable');
  await send('Runtime.enable');

  async function verifyViewport(width, height) {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
    await send('Page.navigate', { url: appUrl });
    await pause(1200);

    await evalJs(`(() => {
      const btn = [...document.querySelectorAll('button.folder-tab')].find(b => b.textContent.includes('Nhật ký Trạm'));
      if (btn) btn.click();
    })()`);
    await pause(500);

    return evalJs(`(() => {
      const text = document.body.innerText;
      const overflowX = document.documentElement.scrollWidth > window.innerWidth + 1;
      const hasTabRenamed = [...document.querySelectorAll('button.folder-tab')].some(b => b.textContent.trim() === 'Nhật ký Trạm');
      const hasNoHaiTrinh = !text.includes('Hải trình');
      const hasTitle = text.includes('Sổ Nhật Ký Trạm Trưởng');
      const hasNoRawEnglish = !text.includes('old_tenement') && !text.includes('RETREAT vs') && !text.includes('Dispatched to');
      const openDays = document.querySelectorAll('.chronicle-day-group.is-open').length;
      const collapsedDays = document.querySelectorAll('.chronicle-day-group.is-collapsed').length;
      return { overflowX, hasTabRenamed, hasNoHaiTrinh, hasTitle, hasNoRawEnglish, openDays, collapsedDays };
    })()`);
  }

  const desktop = await verifyViewport(1440, 900);
  const mobile = await verifyViewport(375, 812);

  // Verify /admin has MURDER option & 5-category conflict dropdown
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: `${appUrl}/admin` });
  await pause(1000);
  const adminCheck = await evalJs(`(() => {
    const html = document.body.innerHTML;
    const overflowX = document.documentElement.scrollWidth > window.innerWidth + 1;
    return {
      overflowX,
      hasMurderOption: html.includes('value="MURDER"'),
      hasPowerConflictOption: html.includes('value="POWER"'),
      hasTrustBtn: document.body.innerText.includes('Trust/Loyalty dân'),
    };
  })()`);

  console.log(JSON.stringify({ desktop, mobile, adminCheck, failures }, null, 2));

  const ok =
    !desktop.overflowX &&
    desktop.hasTabRenamed &&
    desktop.hasNoHaiTrinh &&
    desktop.hasTitle &&
    desktop.hasNoRawEnglish &&
    desktop.openDays === 2 &&
    desktop.collapsedDays >= 1 &&
    !mobile.overflowX &&
    mobile.hasTabRenamed &&
    mobile.hasNoHaiTrinh &&
    !adminCheck.overflowX &&
    adminCheck.hasMurderOption &&
    adminCheck.hasPowerConflictOption &&
    adminCheck.hasTrustBtn &&
    failures.notFound.length === 0 &&
    failures.runtime.length === 0;

  ws.close();
  if (!ok) process.exitCode = 1;
} finally {
  try { server.kill(); } catch {}
  try { chrome.kill(); } catch {}
  await pause(300);
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
}
