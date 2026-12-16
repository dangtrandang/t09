import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';

const serverPort = Number(process.env.M18B_QA_PORT || 3119);
const cdpPort = Number(process.env.CDP_PORT || 9245);
const appUrl = `http://127.0.0.1:${serverPort}`;
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 't09-m18b-cdp-'));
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

  // Ensure world initialized, then dispatch one expedition and seed M18B scenarios cleanly
  await apiJson(`${appUrl}/api/state`);
  const disp = await apiJson(`${appUrl}/api/actions/dispatch`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ scavengerId: 'scav-cautious', zoneId: 'old_tenement' }),
  });

  const rawDb = new DatabaseSync(dbPath);
  const futureDeadline = Date.now() + 8 * 3_600_000;
  rawDb.prepare("UPDATE gear_items SET durability=5, max_durability=28 WHERE id='gear-knife'").run();
  rawDb.prepare("UPDATE gear_items SET durability=14, max_durability=28, is_equipped_by=NULL WHERE id='gear-radio'").run();
  rawDb
    .prepare(
      "INSERT INTO inventory_items(world_id,item_id,quantity) VALUES('station-09','scrap_metal',20),('station-09','cloth',20),('station-09','map_fragment',2),('station-09','repair_kit',2) ON CONFLICT(world_id,item_id) DO UPDATE SET quantity=excluded.quantity",
    )
    .run();
  rawDb
    .prepare("UPDATE expeditions SET phase='WAITING_ORDER',waiting_type='FIELD',paused_at_utc_ms=?,waiting_deadline_utc_ms=?,pending_event_json=?,staged_loot_json=? WHERE id=?")
    .run(
      Date.now(),
      futureDeadline,
      JSON.stringify({ kind: 'ENCOUNTER', leg: 'EXPLORE', pauseCount: 1, threatId: 'mutant_beast', speciesId: 'rad_hound', enemyRank: 'COMMON', threatRating: 22 }),
      JSON.stringify([
        { item_id: 'scrap_metal', qty: 2, source: 'zone_loot' },
        { item_id: 'mutant_crystal', qty: 1, source: 'zone_loot' },
      ]),
      disp.expeditionId,
    );
  rawDb.close();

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
  const netCalls = [];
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
      netCalls.push({ status: st, url: u });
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

  // 1. Desktop 1440px check
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: appUrl });
  await pause(1400);

  const encounterText = await evalJs(`(() => {
    const card = document.querySelector('.order-card');
    return card ? card.innerText : '';
  })()`);
  const desktopOverflowX = await evalJs('document.documentElement.scrollWidth > window.innerWidth + 1');

  // Go to Roster -> select Trọng (scav-pragmatic, IDLE wearing 5/28 gear-knife) -> toggle priority + check <25% pill + click Sửa xưởng
  await evalJs(`(() => {
    const tabs = [...document.querySelectorAll('.folder-tab, nav button, .tab-bar button, .mobile-tabbar button')];
    const btn = tabs.find(b => (b.textContent || '').includes('Đội ngũ'));
    if (btn) btn.click();
  })()`);
  await pause(400);
  await evalJs(`(() => {
    const items = [...document.querySelectorAll('.roster-pill, .scav-pill, .roster-item, .roster-list button, .roster-strip button')];
    const trong = items.find(b => (b.textContent || '').includes('Trọng'));
    if (trong) trong.click();
  })()`);
  await pause(300);

  const rosterStateBefore = await evalJs(`(() => {
    const durPill = document.querySelector('.dur-warn-pill');
    const nameEl = document.querySelector('.gear-slot-name');
    const repairSetBtn = [...document.querySelectorAll('.gear-quick-actions button')].find(b => (b.textContent || '').includes('Sửa cả bộ'));
    const directBtn = [...document.querySelectorAll('.gear-ledger-actions button')].find(b => (b.textContent || '').trim() === 'Sửa' && !b.disabled);
    return {
      hasDurWarnPill: Boolean(durPill),
      durWarnText: durPill ? durPill.textContent : null,
      gearNameWidthPx: nameEl ? Math.round(nameEl.getBoundingClientRect().width) : 0,
      hasRepairSetBtn: Boolean(repairSetBtn),
      hadDirectBtn: Boolean(directBtn),
    };
  })()`);
  const directClicked = await evalJs(`(() => {
    const directBtn = [...document.querySelectorAll('.gear-ledger-actions button')].find(b => (b.textContent || '').trim() === 'Sửa' && !b.disabled);
    if (!directBtn) return false;
    directBtn.click();
    return true;
  })()`);
  await pause(700);

  // Go to Craft/Warehouse tab ('Chế tạo') -> Salvage warehouse gear-radio
  await evalJs(`(() => {
    const tabs = [...document.querySelectorAll('.folder-tab, nav button, .tab-bar button, .mobile-tabbar button')];
    const btn = tabs.find(b => (b.textContent || '').includes('Chế tạo'));
    if (btn) btn.click();
  })()`);
  await pause(400);
  const salvageClicked = await evalJs(`(() => {
    const btn = [...document.querySelectorAll('.btn-salvage')].find(b => !b.disabled);
    if (!btn) return false;
    btn.click();
    return true;
  })()`);
  await pause(700);
  const craftBatchChecked = await evalJs(`(() => {
    const plusBtn = document.querySelector('.craft-qty-stepper button[aria-label="Tăng số lượng"]');
    if (!plusBtn || plusBtn.disabled) return { hasStepper: Boolean(plusBtn), qtyAfterPlus: null };
    plusBtn.click();
    const val = document.querySelector('.craft-qty-val');
    return { hasStepper: true, qtyAfterPlus: val ? val.textContent : null };
  })()`);

  // Go to Zones -> open dispatch panel and check map boost checkbox
  await evalJs(`(() => {
    const tabs = [...document.querySelectorAll('nav button, .tab-bar button, .mobile-tabbar button')];
    const btn = tabs.find(b => (b.textContent || '').includes('Khu vực'));
    if (btn) btn.click();
  })()`);
  await pause(400);
  await evalJs(`(() => {
    const btn = [...document.querySelectorAll('.zone-card button')].find(b => (b.textContent || '').includes('Lập lệnh'));
    if (btn) btn.click();
  })()`);
  await pause(300);
  const hasMapBoostToggle = await evalJs('Boolean(document.querySelector(".dispatch-map-boost-toggle input[type=checkbox]"))');

  // 2. Mobile 375px check
  await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: true });
  await send('Page.navigate', { url: appUrl });
  await pause(1200);
  const mobileOverflowX = await evalJs('document.documentElement.scrollWidth > window.innerWidth + 1');

  const directPosts = netCalls.filter((c) => c.url.includes('/repair-gear-direct')).map((c) => c.status);
  const salvagePosts = netCalls.filter((c) => c.url.includes('/salvage')).map((c) => c.status);

  const summary = {
    encounterCard: {
      hasBackpack: encounterText.includes('Balo đã loot: 3 món'),
      hasCounterPreview: encounterText.includes('Phế liệu') || encounterText.includes('Cắt đuôi'),
      hasNoHardcoded35: !encounterText.includes('giữ ~65% balo'),
    },
    rosterM18B: {
      ...rosterStateBefore,
      directClicked,
    },
    stationSalvage: { salvageClicked, craftBatchChecked },
    dispatchMapBoost: { hasMapBoostToggle },
    apiStatuses: { directPosts, salvagePosts },
    viewports: { desktopOverflowX, mobileOverflowX },
    failures,
  };

  console.log(JSON.stringify(summary, null, 2));

  const ok =
    summary.encounterCard.hasBackpack &&
    summary.encounterCard.hasNoHardcoded35 &&
    summary.rosterM18B.hasDurWarnPill &&
    summary.rosterM18B.gearNameWidthPx >= 80 &&
    summary.rosterM18B.hasRepairSetBtn &&
    directClicked &&
    salvageClicked &&
    Boolean(craftBatchChecked?.hasStepper) &&
    hasMapBoostToggle &&
    directPosts.includes(200) &&
    salvagePosts.includes(200) &&
    !desktopOverflowX &&
    !mobileOverflowX &&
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
