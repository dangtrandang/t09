import { afterEach, describe, expect, it } from 'vitest';
import { buildServer } from '../src/api/app.js';
import { GameDatabase } from '../src/db/connection.js';

describe('M5.4 expedition reports and audio assets', () => {
  let app: any;
  afterEach(async () => { if (app) await app.close(); app = undefined; });

  it('serves a real WAV and creates/acknowledges a return report on arrival', async () => {
    const db = new GameDatabase(':memory:');
    let now = 1_800_000_000_000;
    app = buildServer({ db, clock: () => now, logger: false });
    const tracksResponse = await app.inject({ method: 'GET', url: '/api/audio/tracks' });
    expect(tracksResponse.statusCode).toBe(200);
    const tracks = tracksResponse.json().tracks;
    expect(tracks.length).toBeGreaterThanOrEqual(1);
    const wav = tracks.find((track: any) => track.name.endsWith('.wav'));
    expect(wav).toBeTruthy();
    const audio = await app.inject({ method: 'GET', url: wav.url });
    expect(audio.statusCode).toBe(200);
    expect(audio.headers['content-type']).toContain('audio/wav');
    expect(audio.rawPayload.length).toBeGreaterThan(44);

    const dispatch = await app.inject({ method: 'POST', url: '/api/actions/dispatch', payload: { scavengerId: 'scav-cautious', zoneId: 'old_tenement' } });
    expect(dispatch.statusCode).toBe(200);
    const id = dispatch.json().expeditionId;
    db.db.prepare("UPDATE expeditions SET phase='ARRIVED_WAIT_CLAIM',staged_loot_json=? WHERE id=?").run(JSON.stringify([{ item_id: 'scrap_metal', qty: 3 }]), id);
    now += 20 * 60_000;
    const state = await app.inject({ method: 'GET', url: '/api/state' });
    const report = state.json().priority_queue.return_reports.find((r: any) => r.expedition_id === id);
    expect(report).toBeTruthy();
    expect(report.journey_logs.length).toBeGreaterThanOrEqual(2);
    expect(report.journey_logs.some((log: any) => log.text.includes('Về tới Trạm'))).toBe(true);
    expect(report.loot).toEqual([{ item_id: 'scrap_metal', qty: 3 }]);
    expect(report.loot_empty).toBe(false);
    expect(report.scavenger_id).toBe('scav-cautious');
    const ack = await app.inject({ method: 'POST', url: `/api/actions/expedition-report/${report.id}/ack`, payload: {} });
    expect(ack.statusCode).toBe(200);
    expect(ack.json().acknowledged).toBe(true);
    const after = await app.inject({ method: 'GET', url: '/api/state' });
    expect(after.json().priority_queue.return_reports.find((r: any) => r.id === report.id).acknowledged).toBe(true);
    const reset = await app.inject({ method: 'POST', url: '/api/admin/reset', payload: { confirm: 'RESET' } });
    expect(reset.statusCode).toBe(200);
    const resetState = await app.inject({ method: 'GET', url: '/api/state' });
    expect(resetState.json().priority_queue.return_reports).toHaveLength(0);
  });
});
