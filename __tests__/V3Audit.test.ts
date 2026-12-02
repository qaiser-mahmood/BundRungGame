import {describe,it,expect} from 'vitest';
import {mkdtempSync,readFileSync,writeFileSync,rmSync,unlinkSync,mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {generateDataset,readDataset,sourceIdentity} from '../scripts/v3-partnership-data';
import {setupExperiment,collectDeal} from '../scripts/v3-partnership-common';
import {advanceForced} from '../server/ai/planning/MonteCarloPlanner';
import {observePlayerDecision,vectorize,PLAYER_FEATURE_COUNT} from '../server/ai/v3/data/Observation';
import {observeContextDecision,vectorizeContext,CONTEXT_FEATURE_SCHEMA,CONTEXT_FEATURE_COUNT} from '../server/ai/v3/data/ObservationContext';
import {MLPPolicy} from '../server/ai/v3/learning/MLPPolicy';
import {rootDiagnostics} from '../scripts/v3-partnership-teacher-study';

describe('V3 audit corrections',()=>{
 it('keeps legacy629 exact and adds only public context in a separately declared689 schema',()=>{
  const engine=setupExperiment(24012000);let checked=false;
  for(let step=0;step<60&&engine.getPhase()==='TRICK_PLAYING';step++){
   if(advanceForced(engine))continue;
   const state=engine.getPublicState(),priv=engine.getPrivateState(state.currentTurnPlayerId!),o=observeContextDecision(state,priv),x=vectorizeContext(o);
   expect(PLAYER_FEATURE_COUNT).toBe(629);expect(CONTEXT_FEATURE_COUNT).toBe(689);expect(x.slice(0,629)).toEqual(vectorize(observePlayerDecision(state,priv)));
   const decorated={...state,futureDeck:['secret'],opponentHands:{p0:['secret']},lastTrickWinningCard:state.lastTrickWinningCard?{...state.lastTrickWinningCard,id:'fake'}:null};expect(vectorizeContext(observeContextDecision(decorated,priv))).toEqual(x);
   if(state.completedTricks.length){expect(o.ourTricks+o.theirTricks).toBe(state.completedTricks.length);expect(o.lastWinner).not.toBeNull();expect(()=>vectorizeContext({...o,ourTricks:o.ourTricks+1})).toThrow();checked=true;break;}
   engine.playCard(priv.myPlayerId,engine.getLegalCardsForPlayer(priv.myPlayerId)[0].id);
  }
  expect(checked).toBe(true);
 });
 it('has identical labels/deals for629 and689 ablation and strict versioned model loading',()=>{
  const base=collectDeal(24012003,'train','weak8'),context=collectDeal(24012003,'train','weak8',true);expect(context.deal).toBe(base.deal);expect(context.rows.map(r=>r.label)).toEqual(base.rows.map(r=>r.label));expect(context.rows.map(r=>r.x.slice(0,629))).toEqual(base.rows.map(r=>r.x));
  const dir=mkdtempSync(join(tmpdir(),'v3-context-'));
  try{
   const sizes=[689,256,128,52],layers=sizes.slice(0,-1).map((inputs,i)=>({inputs,outputs:sizes[i+1],weights:new Array(inputs*sizes[i+1]).fill(0),bias:new Array(sizes[i+1]).fill(0)})),path=join(dir,'model.json');
   writeFileSync(path,JSON.stringify({schema:'bundrung-v3-mlp/v2',featureSchema:CONTEXT_FEATURE_SCHEMA,inputs:689,outputs:52,activation:'relu',bestEpoch:1,layers}));const model=MLPPolicy.load(path),r=context.rows[0];expect(r.mask[model.action(r.x,r.mask)]).toBe(1);expect(()=>model.action(r.x.slice(0,629),r.mask)).toThrow();
   writeFileSync(path,JSON.stringify({schema:'bundrung-v3-mlp/v1',featureSchema:CONTEXT_FEATURE_SCHEMA,inputs:689,outputs:52,activation:'relu',bestEpoch:1,layers}));expect(()=>MLPPolicy.load(path)).toThrow();
  }finally{rmSync(dir,{recursive:true,force:true});}
 });
 it('validates previous immutable hashes before resume and binds complete teacher source provenance',()=>{
  const dir=mkdtempSync(join(tmpdir(),'v3-identity-'));
  try{
   generateDataset(dir,24012100,[1,0,0],'weak8');const manifest=readFileSync(join(dir,'manifest.json'),'utf8'),config=JSON.parse(readFileSync(join(dir,'config.json'),'utf8')),source=sourceIdentity();
   expect(source.files.some(f=>f.path==='server/ai/v2/search/ISMCTS.ts')).toBe(true);expect(source.files.some(f=>f.path==='server/engine/BundRungEngine.ts')).toBe(true);expect(config.source.sourceTreeHash).toMatch(/^[a-f0-9]{64}$/);expect(config.source.dirtySourceHash).toMatch(/^[a-f0-9]{64}$/);
   const file=join(dir,'train-24012100.json'),data=JSON.parse(readFileSync(file,'utf8')),row=data.rows.find((r:{mask:number[]})=>r.mask.reduce((a,b)=>a+b,0)>1);row.label=row.mask.findIndex((m:number,i:number)=>m&&i!==row.label);writeFileSync(file,JSON.stringify(data));
   expect(()=>generateDataset(dir,24012100,[2,0,0],'weak8')).toThrow('V3_PREVIOUS_SHARD_CHANGED');expect(readFileSync(join(dir,'manifest.json'),'utf8')).toBe(manifest);
   config.teacherConfig.exploration=.5;writeFileSync(join(dir,'config.json'),JSON.stringify(config));expect(()=>generateDataset(dir,24012100,[2,0,0],'weak8')).toThrow('V3_RESUME_PROVENANCE_CHANGED');
   const legacy=join(dir,'legacy');mkdirSync(legacy);writeFileSync(join(legacy,'config.json'),JSON.stringify({generator:'partnership-synthetic/v1'}));expect(()=>generateDataset(legacy,0,[1,0,0],'weak8')).toThrow('V3_LEGACY_RESUME_USE_NEW_DIRECTORY');
  }finally{rmSync(dir,{recursive:true,force:true});}
 },60000);
 it('detects active/interrupted generation and recovers sealed deterministic pending shards',()=>{
  const dir=mkdtempSync(join(tmpdir(),'v3-recovery-'));
  try{
   const first=generateDataset(dir,24012200,[1,0,0],'weak8'),old=readFileSync(join(dir,'manifest.json'),'utf8');generateDataset(dir,24012200,[2,0,0],'weak8');const secondFile=join(dir,'train-24012201.json'),original=readFileSync(secondFile,'utf8');
   // Simulate a crash after write-ahead seal but before shard/manifest publication.
   writeFileSync(join(dir,'manifest.json'),old);unlinkSync(secondFile);writeFileSync(join(dir,'progress.json'),JSON.stringify({runId:first.runId,status:'generating'}));
   expect(()=>generateDataset(dir,24012200,[2,0,0],'weak8')).toThrow('V3_INTERRUPTED_RUN_USE_RECOVER');const recovered=generateDataset(dir,24012200,[2,0,0],'weak8',{recoverInterrupted:true});expect(recovered.recoveredInterrupted).toBe(true);expect(readFileSync(secondFile,'utf8')).toBe(original);expect(readDataset(dir).manifest.complete).toBe(true);
   mkdirSync(join(dir,'.generation.lock'));writeFileSync(join(dir,'.generation.lock','owner.json'),JSON.stringify({pid:process.pid,runId:first.runId}));expect(()=>generateDataset(dir,24012200,[2,0,0],'weak8',{recoverInterrupted:true})).toThrow('V3_GENERATION_ACTIVE');
  }finally{rmSync(dir,{recursive:true,force:true});}
 },60000);
 it('reports uniform visits separately from genuine Q gaps and tie breaking',()=>{
  const r=rootDiagnostics([{cardId:'a',visits:2,value:.1},{cardId:'b',visits:2,value:.3}],2);expect(r.normalizedVisitEntropy).toBeCloseTo(1);expect(r.tiedMaxVisits).toBe(true);expect(r.estimatedTopQGap).toBeCloseTo(.2);expect(rootDiagnostics([],2).normalizedVisitEntropy).toBeNull();
 });
});
