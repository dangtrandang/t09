import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const serverPort = Number(process.env.M161_QA_PORT || 3105);
const cdpPort = Number(process.env.CDP_PORT || 9232);
const appUrl = `http://127.0.0.1:${serverPort}`;
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 't09-m161-cdp-'));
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

  // Seed world + 1 open MURDER case so badges appear on Tư pháp & Hồ sơ ☰
  await apiJson(`${appUrl}/api/state`);
  await apiJson(`${appUrl}/api/admin/spawn-case`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ crimeType: 'MURDER' }),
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

  // 1) Desktop 1440px
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: appUrl });
  await pause(1100);

  const desktop1440 = await evalJs(`(() => {
    const tabs = [...document.querySelectorAll('.folder-tabs .folder-tab')];
    const rowTops = new Set(tabs.map((t) => Math.round(t.getBoundingClientRect().top)));
    const hasJusticeBadge = Boolean(document.querySelector('.folder-tab .folder-tab-badge'));
    const hasNoNhaChinh = !document.body.innerText.includes('Nhà Chính');
    const overflowX = document.documentElement.scrollWidth > window.innerWidth + 1;
    return { tabCount: tabs.length, singleRow: rowTops.size <= 2, hasJusticeBadge, hasNoNhaChinh, overflowX };
  })()`);

  // 2) Desktop 1024px
  await send('Emulation.setDeviceMetricsOverride', { width: 1024, height: 900, deviceScaleFactor: 1, mobile: false });
  await pause(300);
  const desktop1024 = await evalJs(`(() => {
    const tabs = [...document.querySelectorAll('.folder-tabs .folder-tab')];
    const ys = tabs.map((t) => Math.round(t.getBoundingClientRect().bottom));
    const singleRow = Math.max(...ys) - Math.min(...ys) <= 4;
    const overflowX = document.documentElement.scrollWidth > window.innerWidth + 1;
    return { tabCount: tabs.length, singleRow, overflowX };
  })()`);

  // 3) Mobile 375px
  await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: true });
  await pause(400);

  const mobileNav = await evalJs(`(() => {
    const nav = document.querySelector('.mobile-bottom-nav');
    const navHeight = nav ? Math.round(nav.getBoundingClientRect().height) : 999;
    const buttons = [...document.querySelectorAll('.mobile-bottom-nav button')];
    const labels = buttons.map((b) => b.querySelector('.mnav-label')?.textContent?.trim());
    const moreBadge = Boolean(document.querySelector('.mnav-more-btn .mnav-badge'));
    const overflowX = document.documentElement.scrollWidth > window.innerWidth + 1;
    return { navHeight, buttonCount: buttons.length, labels, moreBadge, overflowX };
  })()`);

  // Open Hồ sơ ☰ drawer and click Tư pháp
  await evalJs(`document.querySelector('.mnav-more-btn')?.click()`);
  await pause(250);
  const drawerCheck = await evalJs(`(() => {
    const items = [...document.querySelectorAll('.mnav-drawer-item')];
    const labels = items.map((i) => i.querySelector('span')?.textContent?.trim());
    const hasJusticeBadge = Boolean(document.querySelector('.mnav-drawer-item .mnav-drawer-badge'));
    const justiceBtn = items.find((i) => i.textContent.includes('Tư pháp'));
    if (justiceBtn) justiceBtn.click();
    return { itemCount: items.length, labels, hasJusticeBadge, clickedJustice: Boolean(justiceBtn) };
  })()`);
  await pause(350);

  const afterJustice = await evalJs(`(() => {
    const moreLabel = document.querySelector('.mnav-more-btn .mnav-label')?.textContent?.trim();
    const drawerClosed = !document.querySelector('.mnav-drawer');
    const inJustice = document.body.innerText.includes('HỒ SƠ ĐIỀU TRA') || document.body.innerText.includes('Án mạng');
    return { moreLabel, drawerClosed, inJustice };
  })()`);

  // Re-open drawer and click Nhật ký Trạm
  await evalJs(`document.querySelector('.mnav-more-btn')?.click()`);
  await pause(250);
  await evalJs(`(() => {
    const btn = [...document.querySelectorAll('.mnav-drawer-item')].find((i) => i.textContent.includes('Nhật ký Trạm'));
    if (btn) btn.click();
  })()`);
  await pause(350);

  const afterChronicle = await evalJs(`(() => {
    const moreLabel = document.querySelector('.mnav-more-btn .mnav-label')?.textContent?.trim();
    const inChronicle = document.body.innerText.includes('Sổ Nhật Ký Trạm Trưởng');
    const overflowX = document.documentElement.scrollWidth > window.innerWidth + 1;
    return { moreLabel, inChronicle, overflowX };
  })()`);

  console.log(JSON.stringify({ desktop1440, desktop1024, mobileNav, drawerCheck, afterJustice, afterChronicle, failures }, null, 2));

  const ok =
    desktop1440.tabCount === 7 &&
    desktop1440.singleRow &&
    desktop1440.hasJusticeBadge &&
    desktop1440.hasNoNhaChinh &&
    !desktop1440.overflowX &&
    desktop1024.tabCount === 7 &&
    desktop1024.singleRow &&
    !desktop1024.overflowX &&
    mobileNav.navHeight <= 56 &&
    mobileNav.buttonCount === 5 &&
    mobileNav.moreBadge &&
    !mobileNav.overflowX &&
    drawerCheck.itemCount === 4 &&
    drawerCheck.hasJusticeBadge &&
    drawerCheck.clickedJustice &&
    afterJustice.moreLabel === 'Tư pháp ▾' &&
    afterJustice.drawerClosed &&
    afterJustice.inJustice &&
    afterChronicle.moreLabel === 'Nhật ký ▾' &&
    afterChronicle.inChronicle &&
    !afterChronicle.overflowX &&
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
