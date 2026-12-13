import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const serverPort = Number(process.env.M14_QA_PORT || 3099);
const cdpPort = Number(process.env.CDP_PORT || 9226);
const appUrl = `http://127.0.0.1:${serverPort}`;
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 't09-m14-cdp-'));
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
  // Wait for server health
  for (let i = 0; i < 40; i++) {
    try {
      const h = await apiJson(`${appUrl}/health`);
      if (h.status === 'ok') break;
    } catch {
      await pause(200);
    }
  }
  // Seed live M14 cards (wanderer, foreshadowing alert, internal conflict, crime case)
  await apiJson(`${appUrl}/api/state`);
  await apiJson(`${appUrl}/api/admin/spawn-wanderer`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  await apiJson(`${appUrl}/api/admin/add-threat-pressure`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ threat: 'mutant_beast', amount: 45 }),
  });
  await apiJson(`${appUrl}/api/admin/spawn-conflict`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ category: 'IDEOLOGY' }),
  });
  await apiJson(`${appUrl}/api/admin/spawn-case`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ crimeType: 'THEFT' }),
  });

  // Connect CDP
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
    if (msg.method === 'Network.responseReceived' && msg.params.response.status === 404) {
      failures.notFound.push(msg.params.response.url);
    }
    if (msg.method === 'Runtime.exceptionThrown') {
      failures.runtime.push(msg.params.exceptionDetails.text || 'Runtime exception');
    }
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? p.reject(new Error(msg.error.message)) : p.resolve(msg.result);
    }
  };

  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++seq;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Network.enable');

  const evalPage = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
    return r.result.value;
  };

  const results = [];
  for (const width of [1440, 375]) {
    await send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width < 600 });
    await send('Page.navigate', { url: appUrl });
    await pause(1500);

    // If mobile, switch to Priority Desk first to inspect M14 cards
    if (width < 600) {
      await evalPage(`Array.from(document.querySelectorAll('.mobile-bottom-nav button')).find(b => b.textContent.includes('Cần ký'))?.click()`);
      await pause(300);
    }

    const desk = await evalPage(`(() => ({
      wandererCard: !!document.querySelector('.wanderer-card'),
      wandererPortrait: !!document.querySelector('.wanderer-card-top .sketch-frame'),
      wandererSpoilerFree: !(document.querySelector('.wanderer-card')?.textContent || '').includes('+2 Niềm tin'),
      conflictCard: !!document.querySelector('.conflict-card'),
      conflictSpoilerFree: !(document.querySelector('.conflict-card')?.textContent || '').includes('+6 Tin cậy'),
      foreshadowCard: !!document.querySelector('.foreshadow-card'),
      crimeCaseCard: !!document.querySelector('.crime-case-card'),
      overflowXDesk: document.documentElement.scrollWidth > innerWidth
    }))()`);

    // Click Open Justice Tab from PriorityDesk and inspect first evidence item in full-width tab
    let justiceCheck = { tabOpened: false, inspectedAfter: 0, hasDeadline: false };
    if (width === 1440) {
      await evalPage(`document.querySelector('.crime-case-card button')?.click()`);
      await pause(300);
      const tabOpened = await evalPage(`!!document.querySelector('.justice-active-case')`);
      const hasDeadline = await evalPage(`!!document.querySelector('.justice-deadline-box')`);
      await evalPage(`document.querySelector('.justice-active-case .inv-evidence-list button')?.click()`);
      await pause(450);
      const inspectedAfter = await evalPage(`document.querySelectorAll('.justice-active-case .inv-clue-text').length`);
      justiceCheck = { tabOpened, inspectedAfter, hasDeadline };
    }

    // Open Roster -> Check 5-slot paperdoll, silhouette, 1-click care buttons, and gender badge
    if (width < 600) {
      await evalPage(`Array.from(document.querySelectorAll('.mobile-bottom-nav button')).find(b => b.textContent.includes('Đội ngũ'))?.click()`);
    } else {
      await evalPage(`Array.from(document.querySelectorAll('.folder-tab')).find(x => x.textContent.includes('Đội ngũ'))?.click()`);
    }
    await pause(250);
    const gearSlotsCount = await evalPage(`document.querySelectorAll('.gear-slot-box').length`);
    const careButtonsCount = await evalPage(`document.querySelectorAll('.care-item-btn').length`);
    const hasPaperdoll = await evalPage(`!!document.querySelector('.paperdoll-loadout')`);
    await evalPage(`Array.from(document.querySelectorAll('.roster-subtabs button')).find(x => x.textContent.includes('Cư dân Trạm'))?.click()`);
    await pause(300);
    const residentsView = await evalPage(`(() => ({
      summary: !!document.querySelector('.residents-summary'),
      residentCards: document.querySelectorAll('.resident-card').length,
      areaButtons: document.querySelectorAll('.resident-area-btn').length,
      gearSlotsCount: ${gearSlotsCount},
      careButtonsCount: ${careButtonsCount},
      hasPaperdoll: ${hasPaperdoll},
      overflowXRes: document.documentElement.scrollWidth > innerWidth
    }))()`);

    // Open Craft -> Warehouse Item Icons, Gear filters & Repair All
    if (width < 600) {
      await evalPage(`Array.from(document.querySelectorAll('.mobile-bottom-nav button')).find(b => b.textContent.includes('Chế tạo'))?.click()`);
    } else {
      await evalPage(`Array.from(document.querySelectorAll('.folder-tab')).find(x => x.textContent.includes('Chế tạo'))?.click()`);
    }
    await pause(250);
    const craftView = await evalPage(`(() => ({
      repairAllBtn: !!(Array.from(document.querySelectorAll('.warehouse-gear-head button')).find(b => b.textContent.includes('Sửa tất cả'))),
      itemIconsCount: document.querySelectorAll('.inventory-chip.has-icon .craft-output-icon').length,
      filterTabs: document.querySelectorAll('.warehouse-filter-bar button').length,
      overflowXCraft: document.documentElement.scrollWidth > innerWidth
    }))()`);

    // Open World & Ledger -> Station Identity & Broadcast Endings
    if (width < 600) {
      await evalPage(`Array.from(document.querySelectorAll('.mobile-bottom-nav button')).find(b => b.textContent.includes('Sổ cái'))?.click()`);
    } else {
      await evalPage(`Array.from(document.querySelectorAll('.folder-tab')).find(x => x.textContent.includes('Thế giới'))?.click()`);
    }
    await pause(300);
    const worldView = await evalPage(`(() => ({
      bestiarySheet: !!document.querySelector('#bestiary-section'),
      bestiaryCards: document.querySelectorAll('.bestiary-card').length,
      identityBanner: !!document.querySelector('.identity-banner'),
      endingsSheet: !!document.querySelector('.endings-sheet'),
      endingCards: document.querySelectorAll('.ending-card').length,
      overflowXWorld: document.documentElement.scrollWidth > innerWidth
    }))()`);

    // Check unified TopCommandBar + Station 09 tab: 0 passive-recovery-strip, unified 4-resource bar with daily net & fortify & collapsed manual drawer, 10 buildings
    if (width < 600) {
      await evalPage(`Array.from(document.querySelectorAll('.mobile-bottom-nav button')).find(b => b.textContent.includes('Trạm 09'))?.click()`);
    } else {
      await evalPage(`Array.from(document.querySelectorAll('.folder-tab')).find(x => x.textContent.includes('Trạm 09'))?.click()`);
    }
    await pause(250);
    const stationBeforeDrawer = await evalPage(`(() => ({
      passiveStripCount: document.querySelectorAll('.passive-recovery-strip').length,
      commandCoreCard: !!document.querySelector('.command-core-card'),
      controlPanel: !!document.querySelector('.unified-ops-bar'),
      unifiedResourceCards: document.querySelectorAll('.unified-resource-grid .res-daily-net').length,
      fortifyInControlPanel: !!(Array.from(document.querySelectorAll('.unified-ops-bar button')).find(b => b.textContent.includes('Gia cố phòng thủ'))),
      broadcastBtn: !!(Array.from(document.querySelectorAll('.unified-ops-bar button')).find(b => b.textContent.includes('Phát sóng gọi dân'))),
      drawerCollapsedByDefault: !document.querySelector('.resupply-drawer'),
      buildingCards: document.querySelectorAll('.building-card').length,
      overflowXStation: document.documentElement.scrollWidth > innerWidth
    }))()`);
    await evalPage(`document.querySelector('.station-drawer-toggle')?.click()`);
    await pause(150);
    const drawerExpanded = await evalPage(`!!document.querySelector('.resupply-drawer') && document.querySelectorAll('.resupply-drawer .resupply-card').length >= 3`);
    const stationView = { ...stationBeforeDrawer, drawerExpanded };

    results.push({ width, desk, justiceCheck, residentsView, craftView, worldView, stationView });
  }

  ws.close();
  console.log(JSON.stringify({ results, notFound: failures.notFound, runtimeErrors: failures.runtime }, null, 2));

  const failed =
    failures.notFound.length > 0 ||
    failures.runtime.length > 0 ||
    results.some(
      (r) =>
        !r.desk.wandererCard ||
        !r.desk.wandererPortrait ||
        !r.desk.wandererSpoilerFree ||
        !r.desk.conflictCard ||
        !r.desk.conflictSpoilerFree ||
        !r.desk.foreshadowCard ||
        !r.desk.crimeCaseCard ||
        r.desk.overflowXDesk ||
        !r.residentsView.summary ||
        r.residentsView.residentCards !== 6 ||
        r.residentsView.areaButtons !== 30 ||
        r.residentsView.gearSlotsCount !== 5 ||
        r.residentsView.careButtonsCount < 1 ||
        !r.residentsView.hasPaperdoll ||
        r.residentsView.overflowXRes ||
        !r.craftView.repairAllBtn ||
        r.craftView.itemIconsCount < 1 ||
        r.craftView.filterTabs !== 4 ||
        r.craftView.overflowXCraft ||
        !r.worldView.bestiarySheet ||
        r.worldView.bestiaryCards !== 12 ||
        !r.worldView.identityBanner ||
        !r.worldView.endingsSheet ||
        r.worldView.endingCards !== 3 ||
        r.worldView.overflowXWorld ||
        r.stationView.passiveStripCount !== 0 ||
        !r.stationView.commandCoreCard ||
        !r.stationView.controlPanel ||
        r.stationView.unifiedResourceCards !== 4 ||
        !r.stationView.fortifyInControlPanel ||
        !r.stationView.broadcastBtn ||
        !r.stationView.drawerCollapsedByDefault ||
        !r.stationView.drawerExpanded ||
        r.stationView.buildingCards !== 10 ||
        r.stationView.overflowXStation,
    ) ||
    !results[0]?.justiceCheck.tabOpened ||
    !results[0]?.justiceCheck.hasDeadline ||
    results[0]?.justiceCheck.inspectedAfter < 1;

  if (failed) process.exitCode = 1;
} finally {
  chrome.kill();
  server.kill();
  await pause(300);
  try {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  } catch {}
}
