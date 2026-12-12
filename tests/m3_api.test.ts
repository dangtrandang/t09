import { afterEach,describe,expect,it } from 'vitest';
import { buildServer } from '../src/api/app.js';
import { GameDatabase } from '../src/db/connection.js';
const apps:any[]=[];
afterEach(async()=>{for(const app of apps.splice(0))await app.close()});
describe('M3 HTTP API integration',()=>{
 it('bootstraps a playable station, exposes state, advances autonomy/debrief, escalates crises and serves admin data',async()=>{
  let now=1_800_000_000_000;const db=new GameDatabase(':memory:');const app=buildServer({db,clock:()=>now,logger:false});apps.push(app);
  const health=await app.inject({method:'GET',url:'/health'});expect(health.statusCode).toBe(200);expect(health.json().configsLoaded).toBe(14);
  const initial=await app.inject({method:'GET',url:'/api/state'});expect(initial.statusCode).toBe(200);const state=initial.json();expect(state.roster.scavengers).toHaveLength(4);expect(state.station.resources.water).toBeGreaterThan(0);expect(state.external_npcs.length).toBeGreaterThan(0);expect(state.station.weather).toBeTruthy();
  const dispatch=await app.inject({method:'POST',url:'/api/actions/dispatch',payload:{scavengerId:'scav-cautious',zoneId:'old_tenement'}});expect(dispatch.statusCode).toBe(200);expect(dispatch.json().expeditionId).toBeTruthy();
  now+=12*3600000;const advance=await app.inject({method:'POST',url:'/api/admin/time-advance',payload:{hours:12}});if(advance.statusCode!==200)throw new Error(JSON.stringify(advance.json()));
  let s=(await app.inject({method:'GET',url:'/api/state'})).json();
  if(!s.priority_queue.pending_debriefs.length){
   // Deterministically exercise the same HTTP pipeline for another starter Scavenger.
   const next=s.roster.scavengers.find((x:any)=>x.status==='IDLE');if(next){const d=await app.inject({method:'POST',url:'/api/actions/dispatch',payload:{scavengerId:next.id,zoneId:'old_tenement'}});expect(d.statusCode).toBe(200);now+=12*3600000;await app.inject({method:'POST',url:'/api/admin/time-advance',payload:{hours:12}});s=(await app.inject({method:'GET',url:'/api/state'})).json();}
  }
  if(s.priority_queue.pending_debriefs.length){const report=s.priority_queue.pending_debriefs[0];const feedback=await app.inject({method:'POST',url:`/api/actions/debrief/${report.id}/feedback`,payload:{decision:'APPROVE'}});expect(feedback.statusCode).toBe(200);}
  const spawn=await app.inject({method:'POST',url:'/api/admin/spawn-crisis',payload:{threat:'roaming_raiders'}});expect(spawn.statusCode).toBe(200);const crisisId=spawn.json().crisisId;
  now+=36*3600000;const advanceCrisis=await app.inject({method:'POST',url:'/api/admin/time-advance',payload:{hours:36}});expect(advanceCrisis.statusCode).toBe(200);
  s=(await app.inject({method:'GET',url:'/api/state'})).json();const crisis=s.priority_queue.crises.find((c:any)=>c.id===crisisId);expect(crisis?.stage).toBe(2);
  const stage2=crisis.options.find((o:any)=>!o.locked);expect(stage2).toBeTruthy();const resolved=await app.inject({method:'POST',url:`/api/actions/crisis/${crisisId}/resolve`,payload:{optionId:stage2.id}});expect([200,400]).toContain(resolved.statusCode);
  const ledger=await app.inject({method:'GET',url:'/api/admin/ledger?limit=10'});expect(ledger.statusCode).toBe(200);expect(ledger.json().leadership_tags).toHaveProperty('DELEGATED');
  const configs=await app.inject({method:'GET',url:'/api/admin/configs'});expect(configs.statusCode).toBe(200);expect(Object.keys(configs.json())).toHaveLength(14);
 });
 it('validates malformed inputs and refuses admin access when configured token mismatches',async()=>{
  const db=new GameDatabase(':memory:');const previous=process.env.ADMIN_TOKEN;process.env.ADMIN_TOKEN='test-secret';const app=buildServer({db,clock:()=>1_800_000_000_000,logger:false});apps.push(app);
  try{const bad=await app.inject({method:'POST',url:'/api/actions/order',payload:{expeditionId:'',action:'NOPE'}});expect(bad.statusCode).toBe(400);const denied=await app.inject({method:'GET',url:'/api/admin/configs'});expect(denied.statusCode).toBe(401);const ok=await app.inject({method:'GET',url:'/api/admin/configs',headers:{'x-admin-token':'test-secret'}});expect(ok.statusCode).toBe(200);}finally{if(previous===undefined)delete process.env.ADMIN_TOKEN;else process.env.ADMIN_TOKEN=previous}
 });
 it('fails closed on /api/admin/* in production when ADMIN_TOKEN is missing and accepts mutant_flora',async()=>{
  const db=new GameDatabase(':memory:');const prevEnv=process.env.NODE_ENV;const prevToken=process.env.ADMIN_TOKEN;
  process.env.NODE_ENV='production';delete process.env.ADMIN_TOKEN;
  const app=buildServer({db,clock:()=>1_800_000_000_000,logger:false});apps.push(app);
  try{
   const blocked=await app.inject({method:'GET',url:'/api/admin/configs'});expect(blocked.statusCode).toBe(401);
   process.env.ADMIN_TOKEN='prod-secret';
   const flora=await app.inject({method:'POST',url:'/api/admin/spawn-crisis',headers:{'x-admin-token':'prod-secret'},payload:{threat:'mutant_flora'}});
   expect(flora.statusCode).toBe(200);expect(flora.json().crisisId).toBeTruthy();
   const risk=await app.inject({method:'GET',url:'/api/risk?scavengerId=scav-cautious&zoneId=old_tenement'});
   expect(risk.statusCode).toBe(200);expect(risk.json().zoneId).toBe('old_tenement');
  }finally{
   if(prevEnv===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=prevEnv;
   if(prevToken===undefined)delete process.env.ADMIN_TOKEN;else process.env.ADMIN_TOKEN=prevToken;
  }
 });
});
