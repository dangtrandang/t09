import { describe, expect, it } from 'vitest';
import { GameDatabase } from '../src/db/connection.js';
import { setWaitingOrder } from '../src/engine/autonomy.js';

describe('WAITING_ORDER queue',()=>{
 it('caps concurrent countdowns at two',()=>{const db=new GameDatabase();try{db.createWorld('queue-world','seed',0);db.db.prepare("INSERT INTO scavengers(id,world_id,name,background_id,created_at_utc_ms,updated_at_utc_ms) VALUES('s','queue-world','S','mechanic',0,0)").run();for(let i=0;i<3;i++)db.db.prepare('INSERT INTO expeditions(id,world_id,scavenger_id,zone_id,phase,started_at_utc_ms,total_duration_ms,seed) VALUES(?,?,?,?,?,?,?,?)').run(`e${i}`,'queue-world','s','old_tenement','EXPLORING',0,100,'seed');setWaitingOrder(db,'e0',{kind:'E'},'FIELD',0);setWaitingOrder(db,'e1',{kind:'E'},'FIELD',0);expect(()=>setWaitingOrder(db,'e2',{kind:'E'},'FIELD',0)).toThrow(/limit/);}finally{db.close();}});
});
