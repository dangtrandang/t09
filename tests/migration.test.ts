import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { GameDatabase } from '../src/db/connection.js';

describe('M2B SQL migration',()=>{
 it('upgrades an existing database through migrations 001–014 without losing world data',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'t09-migrate-'));const file=path.join(dir,'old.db');let upgraded:GameDatabase|undefined;
  try{const legacy=new DatabaseSync(file);legacy.exec('PRAGMA foreign_keys=ON');legacy.exec(fs.readFileSync(path.resolve('src/db/migrations/001_init.sql'),'utf8'));legacy.prepare('INSERT INTO schema_migrations(version,applied_at_utc_ms) VALUES(1,0)').run();legacy.prepare("INSERT INTO worlds(id,world_seed,last_advanced_at_utc_ms) VALUES('legacy','seed',123)").run();legacy.close();upgraded=new GameDatabase(file);expect((upgraded.db.prepare('SELECT MAX(version) version FROM schema_migrations').get() as any).version).toBe(14);expect(upgraded.db.prepare("PRAGMA table_info('recruit_pool_candidates')").all().some((c:any)=>c.name==='portrait_key')).toBe(true);expect(upgraded.db.prepare("PRAGMA table_info('scavengers')").all().some((c:any)=>c.name==='portrait_key')).toBe(true);expect(upgraded.db.prepare("PRAGMA table_info('world_news_signals')").all().some((c:any)=>c.name==='acknowledged_at_utc_ms')).toBe(true);expect(upgraded.db.prepare("PRAGMA table_info('expeditions')").all().some((c:any)=>c.name==='eta_return_utc_ms')).toBe(true);expect(upgraded.db.prepare("PRAGMA table_info('scavengers')").all().some((c:any)=>c.name==='last_recovery_at_utc_ms')).toBe(true);expect(upgraded.db.prepare("PRAGMA table_info('scavengers')").all().some((c:any)=>c.name==='awakening_stage')).toBe(true);expect(upgraded.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='station_jobs'").get()).toBeTruthy();expect(upgraded.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='push_subscriptions'").get()).toBeTruthy();expect(upgraded.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='recruit_pool_candidates'").get()).toBeTruthy();expect(upgraded.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='world_news_signals'").get()).toBeTruthy();expect(upgraded.db.prepare("PRAGMA table_info('decoded_tapes')").all().some((c:any)=>c.name==='chapter')).toBe(true);expect(upgraded.db.prepare("PRAGMA table_info('worlds')").all().some((c:any)=>c.name==='clock_anchor_sim_utc_ms')).toBe(true);expect(upgraded.db.prepare("SELECT world_seed FROM worlds WHERE id='legacy'").get()).toEqual({world_seed:'seed'});}
  finally{upgraded?.close();fs.rmSync(dir,{recursive:true,force:true});}
 });
});
