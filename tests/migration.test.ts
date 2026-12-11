import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { GameDatabase } from '../src/db/connection.js';

describe('M2B SQL migration',()=>{
 it('upgrades an existing M2A database through migration 002',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'t09-migrate-'));const file=path.join(dir,'old.db');let upgraded:GameDatabase|undefined;
  try{const legacy=new DatabaseSync(file);legacy.exec('PRAGMA foreign_keys=ON');legacy.exec(fs.readFileSync(path.resolve('src/db/migrations/001_init.sql'),'utf8'));legacy.prepare('INSERT INTO schema_migrations(version,applied_at_utc_ms) VALUES(1,0)').run();legacy.close();upgraded=new GameDatabase(file);expect((upgraded.db.prepare('SELECT MAX(version) version FROM schema_migrations').get() as any).version).toBe(2);expect(upgraded.db.prepare("PRAGMA table_info('scavengers')").all().some((c:any)=>c.name==='injury_state')).toBe(true);}
  finally{upgraded?.close();fs.rmSync(dir,{recursive:true,force:true});}
 });
});
