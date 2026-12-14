import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const serverPort = Number(process.env.M16_QA_PORT || 3104);
const cdpPort = Number(process.env.CDP_PORT || 9231);
const appUrl = `http://127.0.0.1:${serverPort}`;
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 't09-m16-cdp-'));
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

  // Initialize world & seed M16 QA state
  await apiJson(`${appUrl}/api/state`);
  const crimeCase = await apiJson(`${appUrl}/api/admin/spawn-case`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ crimeType: 'THEFT' }),
  });
  await apiJson(`${appUrl}/api/actions/cases/${crimeCase.id}/verdict`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ accusedResidentId: crimeCase.suspects[0].resident_id, sentence: 'RESTITUTION' }),
  });
  await apiJson(`${appUrl}/api/admin/lifecycle/advance-birth`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  });
  await apiJson(`${appUrl}/api/admin/lifecycle/trigger-illness`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ mode: 'CRITICAL' }),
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

  // Desktop 1440px
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: appUrl });
  await pause(1200);

  // Check PriorityDesk illness alert
  const deskCheck = await evalJs(`(() => {
    const text = document.body.innerText;
    const overflowX = document.documentElement.scrollWidth > window.innerWidth + 1;
    const hasIllnessAlert = text.includes('CƯ DÂN LÂM BỆNH') || text.includes('Nguy kịch');
    return { overflowX, hasIllnessAlert };
  })()`);

  // Switch to main tab "Đội ngũ", then subtab "Cư dân Trạm"
  await evalJs(`(() => {
    const mainBtn = [...document.querySelectorAll('button')].find(b => b.textContent.includes('Đội ngũ'));
    if (mainBtn) mainBtn.click();
  })()`);
  await pause(300);
  await evalJs(`(() => {
    const subBtn = [...document.querySelectorAll('button')].find(b => b.textContent.includes('Cư dân Trạm'));
    if (subBtn) subBtn.click();
  })()`);
  await pause(500);

  const residentsCheck = await evalJs(`(() => {
    const text = document.body.innerText;
    const overflowX = document.documentElement.scrollWidth > window.innerWidth + 1;
    const roleSelectCount = document.querySelectorAll('select[id^="role-select-"]').length;
    const hasNoRealChill = !text.includes('RealChill');
    const hasNoTeLiet = !text.toLocaleLowerCase('vi').includes('tê liệt');
    const hasF2Baby = text.includes('Trẻ nhỏ') && text.includes('Sinh trong Boong-ke');
    const hasIllBadge = text.toLocaleLowerCase('vi').includes('nguy kịch');
    return { overflowX, roleSelectCount, hasNoRealChill, hasNoTeLiet, hasF2Baby, hasIllBadge };
  })()`);

  // Switch to Justice tab ("Tư pháp") and click the closed case card to open Archive Modal
  await evalJs(`(() => {
    const btn = [...document.querySelectorAll('button')].find(b => b.textContent.includes('Tư pháp'));
    if (btn) btn.click();
  })()`);
  await pause(500);

  const preModalCheck = await evalJs(`(() => {
    const text = document.body.innerText;
    const hasNoEnglishRestitution = !text.includes('RESTITUTION');
    const hasVietnameseRestitution = text.includes('Bồi thường');
    const card = document.querySelector('.is-clickable-archive');
    if (card) card.click();
    return { hasNoEnglishRestitution, hasVietnameseRestitution, clickedArchive: Boolean(card) };
  })()`);
  await pause(400);

  const modalCheck = await evalJs(`(() => {
    const modal = document.querySelector('.closed-case-modal');
    const text = modal ? modal.innerText : '';
    const overflowX = document.documentElement.scrollWidth > window.innerWidth + 1;
    const hasArchiveTitle = text.includes('HỒ SƠ LƯU TRỮ') || text.includes('Hung thủ thực sự');
    const hasEvidence = text.toLocaleLowerCase('vi').includes('vật chứng') || text.toLocaleLowerCase('vi').includes('bằng chứng');
    return { overflowX, modalOpen: Boolean(modal), hasArchiveTitle, hasEvidence };
  })()`);

  // Close modal & check 375px mobile
  await evalJs(`(() => {
    const closeBtn = [...document.querySelectorAll('.closed-case-modal button')].find(b => b.textContent.includes('Đóng'));
    if (closeBtn) closeBtn.click();
  })()`);
  await pause(200);
  await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: true });
  await pause(400);
  const mobileOverflow = await evalJs(`document.documentElement.scrollWidth > window.innerWidth + 1`);

  console.log(JSON.stringify({ deskCheck, residentsCheck, preModalCheck, modalCheck, mobileOverflow, failures }, null, 2));

  const ok =
    !deskCheck.overflowX &&
    deskCheck.hasIllnessAlert &&
    !residentsCheck.overflowX &&
    residentsCheck.roleSelectCount >= 2 &&
    residentsCheck.hasNoRealChill &&
    residentsCheck.hasNoTeLiet &&
    residentsCheck.hasF2Baby &&
    residentsCheck.hasIllBadge &&
    preModalCheck.hasNoEnglishRestitution &&
    preModalCheck.hasVietnameseRestitution &&
    preModalCheck.clickedArchive &&
    !modalCheck.overflowX &&
    modalCheck.modalOpen &&
    modalCheck.hasArchiveTitle &&
    modalCheck.hasEvidence &&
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
