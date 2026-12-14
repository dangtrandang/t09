import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const serverPort = Number(process.env.M15B1_QA_PORT || 3103);
const cdpPort = Number(process.env.CDP_PORT || 9230);
const appUrl = `http://127.0.0.1:${serverPort}`;
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 't09-m15b1-cdp-'));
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

  // Verify all 5 new WebP images return HTTP 200
  const assetUrls = [
    '/assets/sketches/crimes/murder_scene.webp',
    '/assets/sketches/crimes/sabotage_theft.webp',
    '/assets/sketches/events/ultimatum_protest.webp',
    '/assets/sketches/events/internal_conflict.webp',
    '/assets/sketches/events/wanderer_gate.webp',
  ];
  const assetStatuses = {};
  for (const u of assetUrls) {
    const r = await fetch(`${appUrl}${u}`);
    assetStatuses[u] = r.status;
  }

  // Seed Ultimatum 24h + MURDER case + Conflict + Wanderer
  await apiJson(`${appUrl}/api/state`);
  await apiJson(`${appUrl}/api/admin/set-unrest`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ unrest: 75, spawnUltimatum: true }),
  });
  await apiJson(`${appUrl}/api/admin/spawn-case`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ crimeType: 'MURDER' }),
  });
  await apiJson(`${appUrl}/api/admin/spawn-conflict`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ category: 'RESOURCE' }),
  });
  await apiJson(`${appUrl}/api/admin/spawn-wanderer`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  });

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

  // Desktop 1440px check
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: appUrl });
  await pause(1200);

  const deskCheck = await evalJs(`(() => {
    const text = document.body.innerText;
    const html = document.body.innerHTML;
    const overflowX = document.documentElement.scrollWidth > window.innerWidth + 1;
    const hasNoNaN = !text.includes('NaN:NaN');
    const hasNoAdminTestCopy = !text.includes('Kiểm thử bất mãn');
    const hasMurderInDesk = text.includes('ÁN MẠNG NỘI BỘ') && text.includes('Mở hồ sơ Điều tra & Xét xử');
    const hasUltimatumImg = html.includes('ultimatum_protest.webp');
    const hasMurderImg = html.includes('murder_scene.webp');
    const hasConflictImg = html.includes('internal_conflict.webp');
    const hasWandererImg = html.includes('wanderer_gate.webp');
    return { overflowX, hasNoNaN, hasNoAdminTestCopy, hasMurderInDesk, hasUltimatumImg, hasMurderImg, hasConflictImg, hasWandererImg };
  })()`);

  // Click jump button "Mở hồ sơ Điều tra & Xét xử →"
  await evalJs(`(() => {
    const btn = [...document.querySelectorAll('button')].find(b => b.textContent.includes('Mở hồ sơ Điều tra & Xét xử'));
    if (btn) btn.click();
  })()`);
  await pause(500);

  const justiceCheck = await evalJs(`(() => {
    const text = document.body.innerText;
    const overflowX = document.documentElement.scrollWidth > window.innerWidth + 1;
    const hasBanner = Boolean(document.querySelector('.justice-scene-banner img[src*="murder_scene.webp"]'));
    const hasVictimChip = text.includes('ĐÃ BỊ SÁT HẠI');
    const hasExecuteOption = text.includes('Xử tử / Đuổi vào tử địa');
    const hasNoMildWarning = !text.includes('Nhắc nhở công khai');
    return { overflowX, hasBanner, hasVictimChip, hasExecuteOption, hasNoMildWarning };
  })()`);

  // Mobile 375px check
  await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: true });
  await pause(400);
  const mobileOverflow = await evalJs(`document.documentElement.scrollWidth > window.innerWidth + 1`);

  console.log(JSON.stringify({ assetStatuses, deskCheck, justiceCheck, mobileOverflow, failures }, null, 2));

  const all200 = Object.values(assetStatuses).every((s) => s === 200);
  const ok =
    all200 &&
    !deskCheck.overflowX &&
    deskCheck.hasNoNaN &&
    deskCheck.hasNoAdminTestCopy &&
    deskCheck.hasMurderInDesk &&
    deskCheck.hasUltimatumImg &&
    deskCheck.hasMurderImg &&
    deskCheck.hasConflictImg &&
    deskCheck.hasWandererImg &&
    !justiceCheck.overflowX &&
    justiceCheck.hasBanner &&
    justiceCheck.hasVictimChip &&
    justiceCheck.hasExecuteOption &&
    justiceCheck.hasNoMildWarning &&
    !mobileOverflow &&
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
