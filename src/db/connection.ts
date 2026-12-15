import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export class GameDatabase {
  readonly db: DatabaseSync;
  constructor(filename = ':memory:') {
    if (filename !== ':memory:') fs.mkdirSync(path.dirname(path.resolve(filename)), { recursive: true });
    this.db = new DatabaseSync(filename);
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec('PRAGMA busy_timeout = 5000;');
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA synchronous = NORMAL;');
    this.migrate();
  }
  private migrate(): void {
    const dir=path.resolve(process.cwd(),'src/db/migrations');
    const files=fs.readdirSync(dir).filter(f=>/^\d+_.+\.sql$/.test(f)).sort();
    for(const file of files){
      const version=Number(file.match(/^(\d+)/)?.[1]);
      const hasTable=!!this.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='schema_migrations'").get();
      if(hasTable&&Number((this.db.prepare('SELECT COALESCE(MAX(version),0) AS version FROM schema_migrations').get() as any).version)>=version)continue;
      if(!hasTable&&version!==1)throw new Error(`Cannot apply migration ${file} before migration 001`);
      this.db.exec('BEGIN IMMEDIATE');
      try{this.db.exec(fs.readFileSync(path.join(dir,file),'utf8'));this.db.prepare('INSERT INTO schema_migrations(version,applied_at_utc_ms) VALUES(?,0)').run(version);this.db.exec('COMMIT');}
      catch(error){this.db.exec('ROLLBACK');throw error;}
    }
    const debriefCols = (this.db.prepare('PRAGMA table_info(debrief_reports)').all() as Array<{ name: string }>).map(c => c.name);
    if (debriefCols.length > 0 && !debriefCols.includes('pending_tags_json')) {
      this.db.exec(`ALTER TABLE debrief_reports ADD COLUMN pending_tags_json TEXT NOT NULL DEFAULT '["DELEGATED"]';`);
    }
  }
  private transactionDepth = 0;
  transaction<T>(fn: () => T): T {
    const depth=this.transactionDepth; const savepoint=`nested_${depth}`;
    this.db.exec(depth===0?'BEGIN IMMEDIATE':`SAVEPOINT ${savepoint}`); this.transactionDepth++;
    try { const result = fn(); this.db.exec(depth===0?'COMMIT':`RELEASE SAVEPOINT ${savepoint}`); this.transactionDepth--; return result; }
    catch (error) { this.db.exec(depth===0?'ROLLBACK':`ROLLBACK TO SAVEPOINT ${savepoint}; RELEASE SAVEPOINT ${savepoint}`); this.transactionDepth--; throw error; }
  }
  createWorld(id: string, seed: string, nowUtcMs = 0): void {
    this.transaction(() => {
      this.db.prepare('INSERT INTO worlds(id,world_seed,last_advanced_at_utc_ms,started_at_utc_ms) VALUES(?,?,?,?)').run(id, seed, nowUtcMs, nowUtcMs);
      this.db.prepare('INSERT INTO base_resources(world_id,defense_max) VALUES(?,55)').run(id);
      for (const buildingId of ['command_core','radio_station','water_purifier','hydroponic_garden','workbench','solar_grid']) this.db.prepare('INSERT INTO buildings(world_id,building_id,level) VALUES(?,?,1)').run(id,buildingId);
      for (const [item,qty] of Object.entries({clean_water:2,canned_food:2,herbal_medkit:1,scrap_metal:6,cloth:4,repair_kit:1})) this.db.prepare('INSERT INTO inventory_items(world_id,item_id,quantity) VALUES(?,?,?)').run(id,item,qty);
    });
  }
  close(): void { this.db.close(); }
}
export function withTx<T>(database: GameDatabase, operation: () => T): T { return database.transaction(operation); }
