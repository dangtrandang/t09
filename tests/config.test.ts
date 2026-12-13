import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadAndValidateAllConfigs } from '../src/config/loader.js';
import { validateCrossReferences } from '../src/config/validator.js';
import { buildServer } from '../src/index.js';

describe('config validation', () => {
  it('loads all 16 configs', () => expect(Object.keys(loadAndValidateAllConfigs())).toHaveLength(16));
  it('rejects missing cross-reference', () => { const c: any = loadAndValidateAllConfigs(); c.zones.zones.old_tenement.loot_table[0].item_id = 'missing_item'; expect(() => validateCrossReferences(c)).toThrow(/missing_item/); });
  it('accepts the ESP32 telegraph line limit', () => { const c: any = loadAndValidateAllConfigs(); expect(() => validateCrossReferences(c)).not.toThrow(); });
  it('rejects ESP32 telegraphs over four lines', () => { const c: any = loadAndValidateAllConfigs(); c.autonomy_matrix.autonomy_matrix.telegraph_template = 'one\\ntwo\\nthree\\nfour\\nfive'; expect(() => validateCrossReferences(c)).toThrow(/telegraph_esp32/); });
  it('rejects invalid leadership tag mappings', () => { const c: any = loadAndValidateAllConfigs(); c.leadership_tags.leadership_tags.mapping.commander_fight = ['NOT_A_TAG']; expect(() => validateCrossReferences(c)).toThrow(/invalid tag/); });
  it('rejects an unknown leadership mapping action', () => { const c: any = loadAndValidateAllConfigs(); c.leadership_tags.leadership_tags.mapping.unknown_action = ['HUMANE']; expect(() => validateCrossReferences(c)).toThrow(/unknown leadership mapping/); });
  it('rejects invalid trait enum at load time', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't09-config-'));
    try { fs.cpSync(path.resolve('config'), dir, { recursive: true }); const f = path.join(dir, 'autonomy_matrix.yaml'); fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('CAUTIOUS', 'UNRECOGNIZED')); expect(() => loadAndValidateAllConfigs(dir)).toThrow(/Schema validation failed/); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
  it('rejects invalid timeout at schema boundary', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't09-timeout-'));
    try { fs.cpSync(path.resolve('config'), dir, { recursive: true }); const f = path.join(dir, 'resources.yaml'); fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('field_timeout_hours: 12', 'field_timeout_hours: 36')); expect(() => loadAndValidateAllConfigs(dir)).toThrow(/Schema validation failed/); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
  it('boots HTTP server and serves health with 16 configs', async () => {
    const app = buildServer();
    try { const address = await app.listen({ host: '127.0.0.1', port: 0 }); const response = await fetch(`${address}/health`); expect(response.status).toBe(200); const body = await response.json() as any; expect(body.status).toBe('ok'); expect(body.configsLoaded).toBe(16); }
    finally { await app.close(); }
  });
});
