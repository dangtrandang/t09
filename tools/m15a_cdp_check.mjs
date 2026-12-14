import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const serverPort = Number(process.env.M15A_QA_PORT || 3101);
const cdpPort = Number(process.env.CDP_PORT || 9228);
const appUrl = `http://127.0.0.1:${serverPort}`;
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 't09-m15a-cdp-'));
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

  // Seed M15A scenario: wanderer rejected (creates 3-group perception diff) + unrest 75% + 24h Ultimatum
  await apiJson(`${appUrl}/api/state`);
  const wan = await apiJson(`${appUrl}/api/admin/spawn-wanderer`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  });
  await apiJson(`${appUrl}/api/actions/wanderers/${wan.id}/resolve`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ decision: 'REJECT' }),
  });
  await apiJson(`${appUrl}/api/admin/set-unrest`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ unrest: 75, spawnUltimatum: true }),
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

  async function checkViewport(width, height) {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
    await send('Page.navigate', { url: appUrl });
    await pause(1200);

    const topCheck = await evalJs(`(() => {
      const text = document.body.innerText;
      const overflowX = document.documentElement.scrollWidth > window.innerWidth + 1;
      const hasSurvivalBadge = text.includes('SINH TỒN: NGÀY THỨ 1');
      const hasUnrestBadge = text.toLocaleLowerCase('vi').includes('bất mãn: 75%');
      const hasUltimatumCard = text.includes('TỐI HẬU THƯ 24 GIỜ');
      return { overflowX, hasSurvivalBadge, hasUnrestBadge, hasUltimatumCard };
    })()`);

    // Click tab "Nhật ký Hải trình"
    await evalJs(`(() => {
      const btn = [...document.querySelectorAll('button.folder-tab')].find(b => b.textContent.includes('Nhật ký Hải trình'));
      if (btn) btn.click();
    })()`);
    await pause(500);

    const chronicleCheck = await evalJs(`(() => {
      const text = document.body.innerText;
      const overflowX = document.documentElement.scrollWidth > window.innerWidth + 1;
      const hasIdentity = text.includes('Chỉ huy Trạm 09') && text.includes('TRIỀU ĐẠI #1');
      const perceptionCards = document.querySelectorAll('.perception-card').length;
      const has3Groups = text.includes('Dân cư Trạm 09') && text.includes('Đội Scavenger') && text.includes('Các Phe Bên Ngoài');
      const chronicleEntries = document.querySelectorAll('.chronicle-entry').length;
      return { overflowX, hasIdentity, perceptionCards, has3Groups, chronicleEntries };
    })()`);

    return { width, topCheck, chronicleCheck };
  }

  const desktop = await checkViewport(1440, 900);
  const mobile = await checkViewport(375, 812);

  // Now trigger FALLEN via failed CRACKDOWN (remove guards via direct API? Let's click CRACKDOWN after ensuring weak guards)
  // First unassign any GUARD resident via API
  const st = await apiJson(`${appUrl}/api/state`);
  for (const r of st.community.residents) {
    if (r.job_role === 'GUARD') {
      await apiJson(`${appUrl}/api/actions/residents/${r.id}/assign`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jobRole: 'RESTING' }),
      });
    }
  }
  const ultId = st.priority_queue.ultimatums[0].id;
  await apiJson(`${appUrl}/api/actions/ultimatums/${ultId}/resolve`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ optionId: 'CRACKDOWN' }),
  });

  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: appUrl });
  await pause(1200);
  const fallenDesktop = await evalJs(`(() => {
    const text = document.body.innerText;
    const overflowX = document.documentElement.scrollWidth > window.innerWidth + 1;
    return {
      overflowX,
      hasFallenTitle: text.includes('PHÁN QUYẾT LỊCH SỬ'),
      verdictCount: document.querySelectorAll('.fallen-verdict-item').length,
      hasSuccessionBtn: text.includes('Bàn giao cho Chỉ huy kế nhiệm'),
    };
  })()`);

  await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: true });
  await pause(400);
  const fallenMobileOverflow = await evalJs(`document.documentElement.scrollWidth > window.innerWidth + 1`);

  console.log(JSON.stringify({ desktop, mobile, fallenDesktop, fallenMobileOverflow, failures }, null, 2));

  const ok =
    !desktop.topCheck.overflowX &&
    desktop.topCheck.hasSurvivalBadge &&
    desktop.topCheck.hasUnrestBadge &&
    desktop.topCheck.hasUltimatumCard &&
    !desktop.chronicleCheck.overflowX &&
    desktop.chronicleCheck.hasIdentity &&
    desktop.chronicleCheck.perceptionCards === 3 &&
    desktop.chronicleCheck.has3Groups &&
    desktop.chronicleCheck.chronicleEntries >= 1 &&
    !mobile.topCheck.overflowX &&
    !mobile.chronicleCheck.overflowX &&
    fallenDesktop.hasFallenTitle &&
    fallenDesktop.verdictCount === 3 &&
    fallenDesktop.hasSuccessionBtn &&
    !fallenDesktop.overflowX &&
    !fallenMobileOverflow &&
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
