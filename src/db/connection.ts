import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export class GameDatabase {
  readonly db: DatabaseSync;
  constructor(filename = ':memory:') {
    if (filename !== ':memory:') fs.mkdirSync(path.dirname(path.resolve(filename)), { recursive: true });
    this.db = new DatabaseSync(filename);
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.migrate();
  }
  private migrate(): void {
    const sql = fs.readFileSync(path.resolve(process.cwd(), 'src/db/migrations/001_init.sql'), 'utf8');
    this.db.exec(sql);
    this.db.prepare('INSERT OR IGNORE INTO schema_migrations(version, applied_at_utc_ms) VALUES(1, 0)').run();
  }
  transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try { const result = fn(); this.db.exec('COMMIT'); return result; }
    catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
  createWorld(id: string, seed: string, nowUtcMs = 0): void {
    this.transaction(() => {
      this.db.prepare('INSERT INTO worlds(id,world_seed,last_advanced_at_utc_ms) VALUES(?,?,?)').run(id, seed, nowUtcMs);
      this.db.prepare('INSERT INTO base_resources(world_id) VALUES(?)').run(id);
      for (const buildingId of ['radio_station','water_purifier','hydroponic_garden','workbench','solar_grid']) this.db.prepare('INSERT INTO buildings(world_id,building_id,level) VALUES(?,?,1)').run(id,buildingId);
      for (const [item,qty] of Object.entries({clean_water:2,canned_food:2,herbal_medkit:1,scrap_metal:6,cloth:4,repair_kit:1})) this.db.prepare('INSERT INTO inventory_items(world_id,item_id,quantity) VALUES(?,?,?)').run(id,item,qty);
    });
  }
  close(): void { this.db.close(); }
}
export function withTx<T>(database: GameDatabase, operation: () => T): T { return database.transaction(operation); }
