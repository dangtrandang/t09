import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const serverPort = Number(process.env.M173B_QA_PORT || 3114);
const cdpPort = Number(process.env.CDP_PORT || 9239);
const appUrl = `http://127.0.0.1:${serverPort}`;
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 't09-m173b-cdp-'));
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

  await apiJson(`${appUrl}/api/state`);
  await apiJson(`${appUrl}/api/admin/spawn-crisis`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ threat: 'roaming_raiders' }),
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

  const checkViewport = async (width, height, mobile) => {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
    await send('Page.navigate', { url: appUrl });
    await pause(1100);
    return evalJs(`(() => {
      const threatBars = [...document.querySelectorAll('.threat-pressure-item')];
      const threatText = document.querySelector('.threat-pressure-strip')?.textContent || '';
      const hasAll3Threats = threatBars.length === 3 && threatText.includes('/150');
      const bodyText = document.body.innerText || '';
      const hasNhaChinh = /NHÀ CHÍNH/i.test(bodyText);
      const hasLoiDieuHanh = bodyText.includes('LÕI ĐIỀU HÀNH');

      // Verify satisfied building cost pills (have >= qty) are NOT marked is-short
      const costPills = [...document.querySelectorAll('.upgrade-preview .cost-pill')];
      let badRedSatisfied = 0;
      let satisfiedOkCount = 0;
      for (const pill of costPills) {
        const m = (pill.textContent || '').match(/×(\\d+)\\s*\\((\\d+)\\)/);
        if (m) {
          const need = Number(m[1]);
          const have = Number(m[2]);
          if (have >= need) {
            if (pill.classList.contains('is-short')) badRedSatisfied++;
            if (pill.classList.contains('is-ok')) satisfiedOkCount++;
          }
        }
      }

      // When crisis is active, NPC offers fold to 1 visible card
      const visibleNpcOffers = document.querySelectorAll('.offer-card').length;
      const overflowX = document.documentElement.scrollWidth > window.innerWidth + 1;
      return {
        hasAll3Threats,
        threatCount: threatBars.length,
        hasNhaChinh,
        hasLoiDieuHanh,
        badRedSatisfied,
        satisfiedOkCount,
        visibleNpcOffers,
        overflowX,
      };
    })()`);
  };

  const desktop1440 = await checkViewport(1440, 900, false);
  const mobile375 = await checkViewport(375, 812, true);
  console.log(JSON.stringify({ desktop1440, mobile375, failures }, null, 2));

  const ok =
    desktop1440.hasAll3Threats &&
    !desktop1440.hasNhaChinh &&
    desktop1440.hasLoiDieuHanh &&
    desktop1440.badRedSatisfied === 0 &&
    desktop1440.satisfiedOkCount > 0 &&
    !desktop1440.overflowX &&
    mobile375.hasAll3Threats &&
    !mobile375.hasNhaChinh &&
    mobile375.badRedSatisfied === 0 &&
    !mobile375.overflowX &&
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
