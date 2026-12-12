import { afterEach, describe, expect, it } from 'vitest';
import { buildServer } from '../src/api/app.js';
import { GameDatabase } from '../src/db/connection.js';
import { realRemainingSeconds } from '../web/src/hooks/useLiveSimNow';

describe('M5.4 expedition reports and audio assets', () => {
  let app: any;
  afterEach(async () => { if (app) await app.close(); app = undefined; });

  it('serves the stable MP3 playlist and creates/acknowledges a return report on arrival', async () => {
    const db = new GameDatabase(':memory:');
    let now = 1_800_000_000_000;
    app = buildServer({ db, clock: () => now, logger: false });
    const tracksResponse = await app.inject({ method: 'GET', url: '/api/audio/tracks' });
    expect(tracksResponse.statusCode).toBe(200);
    const tracks = tracksResponse.json().tracks;
    expect(tracks.map((track: any) => track.name)).toEqual([
      'freesound_community-trippy-sequence-32543.mp3',
      'fronbondi_skegs-sfx-sinister-broken-clock-ticking-chimes-sound-effect-452824.mp3',
      'simplesound-dark-horror-opener-443328.mp3',
      'universfield-horror-background-atmosphere-156462.mp3',
    ]);
    expect(tracks).toHaveLength(4);
    const audio = await app.inject({ method: 'GET', url: tracks[0].url });
    expect(audio.statusCode).toBe(200);
    expect(audio.headers['content-type']).toContain('audio/mpeg');
    expect(audio.rawPayload.length).toBeGreaterThan(44);
    const previousNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      const dockerTracks = await app.inject({ method: 'GET', url: '/api/audio/tracks' });
      expect(dockerTracks.json().tracks.map((track: any) => track.name)).toEqual(tracks.map((track: any) => track.name));
    } finally { if (previousNodeEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = previousNodeEnv; }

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

describe('M5.6 real-time countdown conversion', () => {
  it.each([{scale:1,expected:900},{scale:5,expected:180},{scale:20,expected:45},{scale:100,expected:9}])('converts 15 simulated minutes at $scale x', ({scale,expected}) => {
    expect(realRemainingSeconds(15*60_000,scale)).toBe(expected);
  });
});
