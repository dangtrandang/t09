import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const serverPort = Number(process.env.M171_QA_PORT || 3108);
const cdpPort = Number(process.env.CDP_PORT || 9235);
const appUrl = `http://127.0.0.1:${serverPort}`;
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 't09-m171-cdp-'));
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

  // Seed world:
  // 1) Age oldest resident into elder (elder_male / elder_female)
  // 2) Birth an F2 infant (child_infant, no chat button)
  // 3) Spawn a case and DETAIN a suspect (shows Mãn hạn Ngày #X & Ân xá button)
  await apiJson(`${appUrl}/api/state`);
  await apiJson(`${appUrl}/api/admin/lifecycle/trigger-illness`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ mode: 'AGE' }),
  });
  await apiJson(`${appUrl}/api/admin/lifecycle/advance-birth`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({}),
  });
  const spawnedCase = await apiJson(`${appUrl}/api/admin/spawn-case`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ crimeType: 'THEFT' }),
  });
  await apiJson(`${appUrl}/api/actions/cases/${spawnedCase.id}/verdict`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ accusedResidentId: spawnedCase.suspects[0].resident_id, sentence: 'DETAIN' }),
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

  // Desktop 1440px -> Tab Đội ngũ -> Cư dân Trạm
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: appUrl });
  await pause(1100);

  await evalJs(`[...document.querySelectorAll('.folder-tabs .folder-tab')].find(b => b.textContent.includes('Đội ngũ'))?.click()`);
  await pause(300);
  await evalJs(`[...document.querySelectorAll('.roster-subtabs button')].find(b => b.textContent.includes('Cư dân Trạm'))?.click()`);
  await pause(450);

  const desktopCheck = await evalJs(`(() => {
    const text = document.querySelector('.residents-section')?.innerText || '';
    const imgs = [...document.querySelectorAll('.residents-section img')].map(i => i.getAttribute('src') || '');
    const hasElderPortrait = imgs.some(s => s.includes('/residents/elder_'));
    const hasInfantPortrait = imgs.some(s => s.includes('/residents/child_infant.webp'));
    const hasDetainedDeadline = text.toLowerCase().includes('mãn hạn ngày #');
    const hasPardonBtn = Boolean(document.querySelector('.resident-pardon-btn'));
    const infantCard = [...document.querySelectorAll('.resident-card')].find(c => c.innerText.includes('0t (Trẻ nhỏ)'));
    const infantHasNoChatBtn = infantCard ? !infantCard.querySelector('.resident-chat-btn') : false;
    const noRawResId = !/\\bres-[a-z0-9-]+/i.test(text);
    const overflowX = document.documentElement.scrollWidth > window.innerWidth + 1;
    return { hasElderPortrait, hasInfantPortrait, hasDetainedDeadline, hasPardonBtn, infantHasNoChatBtn, noRawResId, overflowX };
  })()`);

  // Click Ân xá / Phóng thích sớm and confirm release works cleanly
  await evalJs(`document.querySelector('.resident-pardon-btn')?.click()`);
  await pause(500);
  const afterPardon = await evalJs(`({
    pardonBtnGone: !document.querySelector('.resident-pardon-btn'),
    overflowX: document.documentElement.scrollWidth > window.innerWidth + 1
  })`);

  // Mobile 375px check
  await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: true });
  await pause(350);
  const mobileCheck = await evalJs(`({ overflowX: document.documentElement.scrollWidth > window.innerWidth + 1 })`);

  console.log(JSON.stringify({ desktopCheck, afterPardon, mobileCheck, failures }, null, 2));

  const ok =
    desktopCheck.hasElderPortrait &&
    desktopCheck.hasInfantPortrait &&
    desktopCheck.hasDetainedDeadline &&
    desktopCheck.hasPardonBtn &&
    desktopCheck.infantHasNoChatBtn &&
    desktopCheck.noRawResId &&
    !desktopCheck.overflowX &&
    afterPardon.pardonBtnGone &&
    !afterPardon.overflowX &&
    !mobileCheck.overflowX &&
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
