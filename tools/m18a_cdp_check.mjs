import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const serverPort = Number(process.env.M18A_QA_PORT || 3118);
const cdpPort = Number(process.env.CDP_PORT || 9244);
const appUrl = `http://127.0.0.1:${serverPort}`;
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 't09-m18a-cdp-'));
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

  // 1. Measure payload reduction & /api/catalogs caching
  const catRes = await fetch(`${appUrl}/api/catalogs`);
  const catText = await catRes.text();
  const catEtag = catRes.headers.get('etag');
  const catCache = catRes.headers.get('cache-control');
  const cat304 = await fetch(`${appUrl}/api/catalogs`, { headers: { 'if-none-match': catEtag || '' } });

  const slimRes = await fetch(`${appUrl}/api/state`);
  const slimBytes = Buffer.byteLength(await slimRes.text(), 'utf8');
  const fullRes = await fetch(`${appUrl}/api/state?includeCatalogs=1`);
  const fullBytes = Buffer.byteLength(await fullRes.text(), 'utf8');

  // Dispatch an expedition so live countdown timers tick in the UI
  await apiJson(`${appUrl}/api/actions/dispatch`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ scavengerId: 'scav-cautious', zoneId: 'old_tenement' }),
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
  const netLog = [];
  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message));
      else resolve(msg.result);
    } else if (msg.method === 'Network.requestWillBeSent') {
      netLog.push({
        at: Date.now(),
        method: msg.params?.request?.method,
        url: msg.params?.request?.url || '',
      });
    } else if (msg.method === 'Network.responseReceived') {
      const st = msg.params?.response?.status;
      const u = msg.params?.response?.url || '';
      if (st >= 400 && !u.includes('favicon')) failures.notFound.push(`${st} ${u}`);
    } else if (msg.method === 'Runtime.exceptionThrown') {
      failures.runtime.push(
        msg.params?.exceptionDetails?.exception?.description ||
          msg.params?.exceptionDetails?.text ||
          'Runtime exception',
      );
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

  // 2. Desktop 1440px: verify 0 ActivityDossier re-renders over 3.5s live clock ticks + 1-trip action
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: appUrl });
  await pause(1400);

  const countsBefore = await evalJs('window.__t09RenderCounts || {}');
  await pause(3500);
  const countsAfter = await evalJs('window.__t09RenderCounts || {}');
  const dossierTickDelta = Number(countsAfter.ActivityDossier || 0) - Number(countsBefore.ActivityDossier || 0);
  const deskTickDelta = Number(countsAfter.PriorityDesk || 0) - Number(countsBefore.PriorityDesk || 0);
  const barTickDelta = Number(countsAfter.TopCommandBar || 0) - Number(countsBefore.TopCommandBar || 0);

  // Open Quick Ops and click Fortify, then watch Network log for 1.6s to confirm 1-trip (0 extra GET /api/state)
  await evalJs(`(() => {
    const opsToggle = document.querySelector('.ops-collapse-trigger');
    if (opsToggle) opsToggle.click();
  })()`);
  await pause(150);
  const netStartIdx = netLog.length;
  const clicked = await evalJs(`(() => {
    const btns = [...document.querySelectorAll('.station-quick-actions button')];
    const fort = btns.find(b => (b.textContent || '').includes('Gia cố phòng thủ'));
    if (!fort || fort.disabled) return false;
    fort.click();
    return true;
  })()`);
  await pause(1600);
  const actionNet = netLog.slice(netStartIdx).map((r) => `${r.method} ${new URL(r.url).pathname}`);
  const postCount = actionNet.filter((x) => x.startsWith('POST /api/actions/')).length;
  const followStateCount = actionNet.filter((x) => x === 'GET /api/state').length;

  const desktopOverflowX = await evalJs('document.documentElement.scrollWidth > window.innerWidth + 1');

  // 3. Mobile 375px check
  await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: true });
  await send('Page.navigate', { url: appUrl });
  await pause(1200);
  const mobileOverflowX = await evalJs('document.documentElement.scrollWidth > window.innerWidth + 1');

  const summary = {
    catalogs: {
      status: catRes.status,
      cacheControl: catCache,
      hasEtag: Boolean(catEtag),
      conditionalStatus: cat304.status,
      bytes: Buffer.byteLength(catText, 'utf8'),
    },
    statePayload: {
      slimBytes,
      fullBytes,
      slimKB: Number((slimBytes / 1024).toFixed(2)),
      fullKB: Number((fullBytes / 1024).toFixed(2)),
      reductionPct: Number((((fullBytes - slimBytes) / fullBytes) * 100).toFixed(1)),
    },
    renderIsolation3500ms: {
      countsBefore,
      countsAfter,
      dossierTickDelta,
      deskTickDelta,
      barTickDelta,
    },
    oneTripAction: {
      clicked,
      actionNet,
      postCount,
      followStateCount,
    },
    viewports: {
      desktop1440OverflowX: desktopOverflowX,
      mobile375OverflowX: mobileOverflowX,
    },
    failures,
  };

  console.log(JSON.stringify(summary, null, 2));

  const ok =
    catRes.status === 200 &&
    String(catCache).includes('max-age=86400') &&
    Boolean(catEtag) &&
    cat304.status === 304 &&
    slimBytes < fullBytes * 0.75 &&
    dossierTickDelta === 0 &&
    deskTickDelta === 0 &&
    barTickDelta === 0 &&
    clicked === true &&
    postCount === 1 &&
    followStateCount === 0 &&
    desktopOverflowX === false &&
    mobileOverflowX === false &&
    failures.notFound.length === 0 &&
    failures.runtime.length === 0;

  ws.close();
  if (!ok) process.exitCode = 1;
} finally {
  server.kill('SIGTERM');
  chrome.kill('SIGTERM');
  await pause(400);
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
