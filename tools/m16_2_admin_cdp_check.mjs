import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const serverPort = Number(process.env.M162_QA_PORT || 3106);
const cdpPort = Number(process.env.CDP_PORT || 9233);
const appUrl = `http://127.0.0.1:${serverPort}/admin`;
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 't09-m162-cdp-'));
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
      const h = await apiJson(`http://127.0.0.1:${serverPort}/health`);
      if (h.status === 'ok') break;
    } catch {
      await pause(200);
    }
  }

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

  // Desktop 1440px
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: appUrl });
  await pause(1200);

  const tab1Check = await evalJs(`(() => {
    const compactAuth = Boolean(document.querySelector('.admin-head.is-compact'));
    const tabs = [...document.querySelectorAll('.admin-folder-tabs .folder-tab')].map(b => b.textContent.trim());
    const text = document.body.innerText;
    const overflowX = document.documentElement.scrollWidth > window.innerWidth + 1;
    const hasTime = text.includes('Điều khiển tốc độ & Thời gian') && text.includes('Kiểm thử trực quan Thời tiết');
    const hidesOtherTabs = !text.includes('Công cụ kiểm thử kịch bản') && !text.includes('Đặt lại thế giới');
    return { compactAuth, tabCount: tabs.length, tabs, hasTime, hidesOtherTabs, overflowX };
  })()`);

  // Tab 2: Kịch bản & Cân bằng
  await evalJs(`[...document.querySelectorAll('.admin-folder-tabs .folder-tab')].find(b => b.textContent.includes('Kịch bản'))?.click()`);
  await pause(250);
  const tab2Check = await evalJs(`(() => {
    const groups = [...document.querySelectorAll('.admin-qa-group h4')].map(h => h.textContent.trim());
    const hasTelemetry = document.body.innerText.includes('Tổng quan Vận hành');
    const overflowX = document.documentElement.scrollWidth > window.innerWidth + 1;
    return { groupCount: groups.length, groups, hasTelemetry, overflowX };
  })()`);

  // Tab 3: RSS & AI (LLM)
  await evalJs(`[...document.querySelectorAll('.admin-folder-tabs .folder-tab')].find(b => b.textContent.includes('RSS'))?.click()`);
  await pause(250);
  const tab3Check = await evalJs(`(() => {
    const text = document.body.innerText;
    const apiKeyInput = document.querySelector('input[type="password"][autocomplete="new-password"]');
    const placeholderHasNoDuplicateSaved = !String(apiKeyInput?.getAttribute('placeholder') || '').includes('Đã lưu key:');
    const hasRssLlm = text.includes('Thế giới sống — RSS Thời tiết, Tin tức & LLM');
    const overflowX = document.documentElement.scrollWidth > window.innerWidth + 1;
    return { hasRssLlm, placeholderHasNoDuplicateSaved, overflowX };
  })()`);

  // Tab 4: Sổ cái, YAML & Reset
  await evalJs(`[...document.querySelectorAll('.admin-folder-tabs .folder-tab')].find(b => b.textContent.includes('Sổ cái'))?.click()`);
  await pause(250);
  const tab4Check = await evalJs(`(() => {
    const text = document.body.innerText;
    const hasSystem = text.includes('Sổ cái & Sáu phong cách lãnh đạo') && text.includes('Xem 19 hồ sơ YAML') && text.includes('Đặt lại thế giới');
    const overflowX = document.documentElement.scrollWidth > window.innerWidth + 1;
    return { hasSystem, overflowX };
  })()`);

  // Mobile 375px check
  await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: true });
  await pause(350);
  const mobileCheck = await evalJs(`(() => {
    const tabsVisible = getComputedStyle(document.querySelector('.admin-folder-tabs')).display !== 'none';
    const overflowX = document.documentElement.scrollWidth > window.innerWidth + 1;
    return { tabsVisible, overflowX };
  })()`);

  console.log(JSON.stringify({ tab1Check, tab2Check, tab3Check, tab4Check, mobileCheck, failures }, null, 2));

  const ok =
    tab1Check.compactAuth &&
    tab1Check.tabCount === 4 &&
    tab1Check.hasTime &&
    tab1Check.hidesOtherTabs &&
    !tab1Check.overflowX &&
    tab2Check.groupCount === 3 &&
    tab2Check.hasTelemetry &&
    !tab2Check.overflowX &&
    tab3Check.hasRssLlm &&
    tab3Check.placeholderHasNoDuplicateSaved &&
    !tab3Check.overflowX &&
    tab4Check.hasSystem &&
    !tab4Check.overflowX &&
    mobileCheck.tabsVisible &&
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
