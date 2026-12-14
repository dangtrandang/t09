import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const serverPort = Number(process.env.M17_QA_PORT || 3107);
const cdpPort = Number(process.env.CDP_PORT || 9234);
const appUrl = `http://127.0.0.1:${serverPort}`;
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 't09-m17-cdp-'));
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

  // Seed world + 1 open case + 1 social director event
  await apiJson(`${appUrl}/api/state`);
  await apiJson(`${appUrl}/api/admin/spawn-case`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ crimeType: 'THEFT' }),
  });
  await apiJson(`${appUrl}/api/admin/spawn-social-event`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({}),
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

  // 1) Desktop 1440px — Check Social Director event & Spoiler-free Justice + Live Interrogation
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: appUrl });
  await pause(1200);

  const hasSocialEvent = await evalJs(`document.body.innerText.toLowerCase().includes('đời sống boong-ke')`);

  // Switch to Tab Tư pháp
  await evalJs(`[...document.querySelectorAll('.folder-tabs .folder-tab')].find(b => b.textContent.includes('Tư pháp'))?.click()`);
  await pause(350);

  // Click first "Lấy lời khai" to verify NO spoiler label appears after statement
  await evalJs(`[...document.querySelectorAll('.justice-tab button')].find(b => b.textContent.includes('Lấy lời khai'))?.click()`);
  await pause(450);

  const justiceCheck = await evalJs(`(() => {
    const text = document.querySelector('.justice-tab')?.innerText || '';
    const noSpoilerNgoaiPham = !text.includes('Ngoại phạm');
    const noSpoilerGanHienTruong = !text.includes('Gần hiện trường');
    const hasInterrogateBtn = Boolean(document.querySelector('.inv-interrogate-btn'));
    const overflowX = document.documentElement.scrollWidth > window.innerWidth + 1;
    return { noSpoilerNgoaiPham, noSpoilerGanHienTruong, hasInterrogateBtn, overflowX };
  })()`);

  // Open Interrogation Modal and send a quick prompt
  await evalJs(`document.querySelector('.inv-interrogate-btn')?.click()`);
  await pause(450);
  await evalJs(`document.querySelector('.dialogue-quick-btn')?.click()`);
  await pause(500);
  const interrogationCheck = await evalJs(`(() => {
    const backdrop = document.querySelector('.modal-backdrop');
    const modal = document.querySelector('.dialogue-modal');
    const isFixedOverlay = backdrop ? getComputedStyle(backdrop).position === 'fixed' : false;
    const rect = modal ? modal.getBoundingClientRect() : null;
    const insideViewport = Boolean(rect && rect.top >= 0 && rect.bottom <= window.innerHeight + 2 && rect.left >= 0 && rect.right <= window.innerWidth + 2);
    const bubbles = [...document.querySelectorAll('.dialogue-bubble.is-character')].length;
    const overflowX = document.documentElement.scrollWidth > window.innerWidth + 1;
    return { modalOpen: Boolean(modal), isFixedOverlay, insideViewport, characterReplies: bubbles, overflowX };
  })()`);

  // Close interrogation modal
  await evalJs(`document.querySelector('.dialogue-head-actions button')?.click()`);
  await pause(250);

  // Switch to Đội ngũ -> Cư dân Trạm -> click Trò chuyện on Mobile 375px
  await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: true });
  await pause(350);
  await evalJs(`[...document.querySelectorAll('.mobile-bottom-nav button')].find(b => b.textContent.includes('Đội ngũ'))?.click()`);
  await pause(300);
  await evalJs(`[...document.querySelectorAll('.roster-subtabs button')].find(b => b.textContent.includes('Cư dân Trạm'))?.click()`);
  await pause(350);
  await evalJs(`document.querySelector('.resident-chat-btn')?.click()`);
  await pause(450);
  await evalJs(`document.querySelector('.dialogue-quick-btn')?.click()`);
  await pause(500);
  const mobileChatCheck = await evalJs(`(() => {
    const modal = document.querySelector('.dialogue-modal');
    const bubbles = [...document.querySelectorAll('.dialogue-bubble.is-character')].length;
    const overflowX = document.documentElement.scrollWidth > window.innerWidth + 1;
    return { modalOpen: Boolean(modal), characterReplies: bubbles, overflowX };
  })()`);

  console.log(JSON.stringify({ hasSocialEvent, justiceCheck, interrogationCheck, mobileChatCheck, failures }, null, 2));

  const ok =
    hasSocialEvent &&
    justiceCheck.noSpoilerNgoaiPham &&
    justiceCheck.noSpoilerGanHienTruong &&
    justiceCheck.hasInterrogateBtn &&
    !justiceCheck.overflowX &&
    interrogationCheck.modalOpen &&
    interrogationCheck.isFixedOverlay &&
    interrogationCheck.insideViewport &&
    interrogationCheck.characterReplies >= 1 &&
    !interrogationCheck.overflowX &&
    mobileChatCheck.modalOpen &&
    mobileChatCheck.characterReplies >= 1 &&
    !mobileChatCheck.overflowX &&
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
