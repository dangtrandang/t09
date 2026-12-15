import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const serverPort = Number(process.env.M172_QA_PORT || 3112);
const cdpPort = Number(process.env.CDP_PORT || 9238);
const appUrl = `http://127.0.0.1:${serverPort}`;
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 't09-m172-cdp-'));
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
  await apiJson(`${appUrl}/api/admin/set-unrest`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ unrest: 76, spawnUltimatum: true }),
  });
  await apiJson(`${appUrl}/api/admin/spawn-crisis`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ threat: 'roaming_raiders' }),
  });
  await apiJson(`${appUrl}/api/admin/spawn-conflict`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ category: 'RESOURCE' }),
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

  const measure = async (width, height, mobile) => {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
    await send('Page.navigate', { url: appUrl });
    await pause(1200);
    if (mobile) {
      await evalJs(`[...document.querySelectorAll('.mobile-bottom-nav button')].find(b => b.textContent.includes('Cần ký'))?.click()`);
      await pause(350);
    }
    const deskCheck = await evalJs(`(() => {
      const checkCard = (sel) => {
        const stack = document.querySelector(sel + ' .dossier-choice-stack');
        if (!stack) return { found: false, count: 0, allFullWidth: false };
        const stackW = stack.getBoundingClientRect().width;
        const btns = [...stack.querySelectorAll('.dossier-choice-btn')];
        const allFullWidth = btns.length > 0 && btns.every(b => Math.abs(b.getBoundingClientRect().width - stackW) <= 3);
        return { found: true, count: btns.length, allFullWidth };
      };
      const deskText = document.querySelector('.priority-desk')?.textContent || '';
      const hasRawWaterFood = /\\bwater\\s*:\\s*\\d|\\bfood\\s*:\\s*\\d/i.test(deskText);
      const hasLocalizedCrisisCost = deskText.includes('Nước:') || deskText.includes('Lương thực:');
      const hasCrackdownBreakdown = deskText.includes('Bảo vệ trung thành') && deskText.includes('Scavenger cận vệ');
      const overflowX = document.documentElement.scrollWidth > window.innerWidth + 1;
      return {
        ultimatum: checkCard('.ultimatum-card'),
        crisis: checkCard('.crisis-card'),
        conflict: checkCard('.conflict-card'),
        npcOffer: checkCard('.offer-card'),
        hasRawWaterFood,
        hasLocalizedCrisisCost,
        hasCrackdownBreakdown,
        overflowX,
      };
    })()`);

    // On desktop, also test NPC Bargaining modal via SSE stream + Residents broadcast & meeting badges
    let extra = {};
    if (!mobile) {
      await evalJs(`document.querySelector('.offer-card .dossier-choice-btn.is-dialogue')?.click()`);
      await pause(700);
      await evalJs(`document.querySelector('.dialogue-quick-btn')?.click()`);
      await pause(900);
      const modalCheck = await evalJs(`(() => {
        const bar = document.querySelector('.dialogue-offer-bar');
        const btnText = bar?.querySelector('button')?.textContent || '';
        const negotiated = bar?.classList.contains('is-negotiated') || false;
        return { hasOfferBar: Boolean(bar), negotiated, btnText };
      })()`);
      await evalJs(`document.querySelector('.dialogue-head-actions button')?.click()`);
      await pause(400);

      // Navigate to Đội ngũ -> Cư dân Trạm
      await evalJs(`[...document.querySelectorAll('.folder-tabs .folder-tab')].find(b => b.textContent.includes('Đội ngũ'))?.click()`);
      await pause(300);
      await evalJs(`[...document.querySelectorAll('.roster-subtabs button')].find(b => b.textContent.includes('Cư dân Trạm'))?.click()`);
      await pause(450);
      const residentsCheck = await evalJs(`(() => {
        const hasBroadcastBtn = Boolean(document.querySelector('.bunker-broadcast-toggle'));
        const meetingBadges = document.querySelectorAll('.resident-meeting-badge').length;
        const overflowX = document.documentElement.scrollWidth > window.innerWidth + 1;
        return { hasBroadcastBtn, meetingBadges, overflowX };
      })()`);
      extra = { modalCheck, residentsCheck };
    }
    return { ...deskCheck, ...extra };
  };

  const desktop1440 = await measure(1440, 900, false);
  const mobile375 = await measure(375, 812, true);
  console.log(JSON.stringify({ desktop1440, mobile375, failures }, null, 2));

  const ok =
    desktop1440.ultimatum.allFullWidth &&
    desktop1440.crisis.allFullWidth &&
    desktop1440.conflict.allFullWidth &&
    desktop1440.npcOffer.allFullWidth &&
    !desktop1440.hasRawWaterFood &&
    desktop1440.hasLocalizedCrisisCost &&
    desktop1440.hasCrackdownBreakdown &&
    !desktop1440.overflowX &&
    desktop1440.modalCheck?.hasOfferBar &&
    desktop1440.modalCheck?.negotiated &&
    desktop1440.residentsCheck?.hasBroadcastBtn &&
    desktop1440.residentsCheck?.meetingBadges >= 2 &&
    !mobile375.hasRawWaterFood &&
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
