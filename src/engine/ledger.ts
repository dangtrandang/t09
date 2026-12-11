import type { GameDatabase } from '../db/connection.js';

export const LEADERSHIP_TAGS = ['HUMANE','PRAGMATIC','RUTHLESS','CAUTIOUS','AGGRESSIVE','DELEGATED'] as const;
export type LeadershipTag = typeof LEADERSHIP_TAGS[number];
const tagSet = new Set<string>(LEADERSHIP_TAGS);
export interface LedgerEntry {
  worldId: string; eventType: string; actorType: string; occurredAtUtcMs: number; seed: string; summaryShort: string;
  preconditions?: unknown; facts: unknown; outcome: unknown; consequences?: unknown;
  leadershipTags?: LeadershipTag[]; leadershipTagsPending?: LeadershipTag[];
}
function checkedTags(tags: readonly string[] = []): string {
  for (const tag of tags) if (!tagSet.has(tag)) throw new Error(`Invalid leadership tag: ${tag}`);
  return JSON.stringify([...new Set(tags)]);
}
export class EventLedger {
  constructor(private readonly database: GameDatabase) {}
  append(entry: LedgerEntry): number {
    if (entry.summaryShort.length > 140) throw new Error('Ledger summary_short exceeds 140 characters');
    const tags = checkedTags(entry.leadershipTags); const pending = checkedTags(entry.leadershipTagsPending);
    const result = this.database.db.prepare(`INSERT INTO event_ledger(world_id,event_type,actor_type,occurred_at_utc_ms,seed,summary_short,preconditions_json,facts_json,outcome_json,consequences_json,leadership_tags_json,leadership_tags_pending_json) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(entry.worldId,entry.eventType,entry.actorType,entry.occurredAtUtcMs,entry.seed,entry.summaryShort,JSON.stringify(entry.preconditions ?? {}),JSON.stringify(entry.facts),JSON.stringify(entry.outcome),JSON.stringify(entry.consequences ?? {}),tags,pending);
    return Number(result.lastInsertRowid);
  }
  list(worldId: string): unknown[] { return this.database.db.prepare('SELECT * FROM event_ledger WHERE world_id=? ORDER BY seq').all(worldId); }
}
