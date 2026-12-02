import {mkdirSync,readFileSync,writeFileSync,existsSync,readdirSync,renameSync,openSync,fsyncSync,closeSync,unlinkSync,rmdirSync} from 'node:fs';
import {resolve,dirname,relative,extname} from 'node:path';
import {randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {execFileSync} from 'node:child_process';
import {performance} from 'node:perf_hooks';
import {collectDeal,GENERATOR_VERSION,LEGACY_GENERATOR_VERSION,Teacher,PartnershipRow} from './v3-partnership-common';
import {digest,Split} from '../server/ai/v3/data/Corpus';
import {PLAYER_FEATURE_SCHEMA} from '../server/ai/v3/data/Observation';
import {CONTEXT_FEATURE_SCHEMA} from '../server/ai/v3/data/ObservationContext';
export const SPLITS:Split[]=['train','validation','holdout'];
export interface GenerationOptions {context?:boolean;recoverInterrupted?:boolean;}
const read=(path:string)=>JSON.parse(readFileSync(path,'utf8'));
export function atomicJSON(path:string,value:unknown){
 const tmp=path+'.'+randomUUID()+'.tmp',fd=openSync(tmp,'wx');
 try{writeFileSync(fd,JSON.stringify(value,null,2));fsyncSync(fd);}finally{closeSync(fd);}
 renameSync(tmp,path);
}
/** Hash the actual local transitive TS teacher/engine sources, including dirty/untracked files. */
export function sourceIdentity(){
 const root=execFileSync('git',['rev-parse','--show-toplevel'],{encoding:'utf8'}).trim(),seen=new Set<string>(),pending=[resolve('scripts/v3-partnership-data.ts')];
 while(pending.length){
  const file=pending.pop()!;if(seen.has(file))continue;
  if(relative(root,file).startsWith('..'))throw Error('V3_SOURCE_OUTSIDE_REPOSITORY');seen.add(file);if(extname(file)!=='.ts')continue;
  const source=readFileSync(file,'utf8'),imports=[...source.matchAll(/(?:\bfrom\s*|\bimport\s*(?:\(\s*)?)["'](\.[^"']+)["']/g)].map(m=>m[1]);
  for(const spec of imports){const base=resolve(dirname(file),spec),target=[base,base+'.ts',resolve(base,'index.ts'),base+'.json'].find(p=>existsSync(p)&&extname(p)!=='');if(!target)throw Error('V3_SOURCE_IMPORT_UNRESOLVED');pending.push(target);}
 }
 const files=[...seen].map(path=>({path:relative(root,path).replace(/\\/g,'/'),hash:digest(readFileSync(path,'utf8').replace(/\r\n/g,'\n'))})).sort((a,b)=>a.path.localeCompare(b.path));
 const paths=files.map(f=>f.path),dirty=execFileSync('git',['diff','--binary','HEAD','--',...paths],{encoding:'utf8',maxBuffer:20*1024*1024}),untracked=execFileSync('git',['ls-files','--others','--exclude-standard','--',...paths],{encoding:'utf8'}).trim().split(/\r?\n/).filter(Boolean);
 return {commit:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),sourceTreeHash:digest(files),dirtySourceHash:digest({diff:dirty,untracked:files.filter(f=>untracked.includes(f.path))}),runtime:{node:process.version,platform:process.platform,architecture:process.arch,tsx:read(resolve('node_modules/tsx/package.json')).version,packageLockHash:digest(readFileSync(resolve('package-lock.json'),'utf8').replace(/\r\n/g,'\n'))},files};
}
export function validateRows(rows:PartnershipRow[],featureSchema:string=PLAYER_FEATURE_SCHEMA){
 const count=featureSchema===PLAYER_FEATURE_SCHEMA?629:featureSchema===CONTEXT_FEATURE_SCHEMA?689:0;if(!count)throw Error('V3_DATA_FEATURE_SCHEMA');
 const deals=new Map<string,Split>(),states=new Set<string>();
 for(const r of rows){
  if(r.x.length!==count||r.x.some(v=>!Number.isFinite(v)||Math.abs(v)>2)||r.mask.length!==52||r.mask.some(v=>v!==0&&v!==1)||!Number.isInteger(r.label)||r.mask[r.label]!==1||r.visits.length!==52||r.visits.some((v,i)=>!Number.isInteger(v)||v<0||!r.mask[i]&&v!==0)||!SPLITS.includes(r.split))throw Error('V3_DATA_ROW');
  if(deals.has(r.deal)&&deals.get(r.deal)!==r.split)throw Error('V3_SPLIT_LEAKAGE');deals.set(r.deal,r.split);
  const key=digest({deal:r.deal,x:r.x});if(states.has(key))throw Error('V3_DUPLICATE_STATE');states.add(key);
 }
}
export function readDataset(dir:string,splits:Split[]=SPLITS){
 const m=read(resolve(dir,'manifest.json')),modern=m.generator===GENERATOR_VERSION;
 if((!modern&&m.generator!==LEGACY_GENERATOR_VERSION)||![PLAYER_FEATURE_SCHEMA,CONTEXT_FEATURE_SCHEMA].includes(m.featureSchema)||!modern&&m.featureSchema!==PLAYER_FEATURE_SCHEMA||digest(m.shards)!==m.datasetHash||modern&&(!m.complete||m.runId!==digest(m.config)))throw Error('V3_DATASET_SCHEMA');
 const rows:PartnershipRow[]=[],allDeals=new Set<string>();
 for(const shard of m.shards){
  if(allDeals.has(shard.deal))throw Error('V3_DUPLICATE_DEAL');allDeals.add(shard.deal);if(!splits.includes(shard.split))continue;
  const data=read(resolve(dir,shard.file));
  if(modern){const seal=read(resolve(dir,shard.file+'.seal.json'));if(seal.runId!==m.runId||seal.hash!==shard.hash||data.runId!==m.runId)throw Error('V3_SHARD_PROVENANCE');}
  if(digest(data)!==shard.hash||data.deal!==shard.deal||data.split!==shard.split||data.rows.some((r:PartnershipRow)=>r.deal!==data.deal||r.split!==data.split))throw Error('V3_SHARD_HASH');rows.push(...data.rows);
 }
 validateRows(rows,m.featureSchema);return {manifest:m,rows};
}
function alive(pid:number){try{process.kill(pid,0);return true;}catch(e){return (e as NodeJS.ErrnoException).code!=='ESRCH';}}
export function generateDataset(dir:string,seed:number,counts:number[],teacher:Teacher,options:GenerationOptions={}){
 if(!Number.isSafeInteger(seed)||seed<0||seed>0xffffffff-2010000||counts.length!==3||counts.some(n=>!Number.isInteger(n)||n<0||n>10000)||!counts.some(n=>n>0)||!['weak8','selective32','selective64'].includes(teacher))throw Error('V3_DATA_CONFIG');
 dir=resolve(dir);mkdirSync(dir,{recursive:true});const configPath=resolve(dir,'config.json'),manifestPath=resolve(dir,'manifest.json'),progressPath=resolve(dir,'progress.json'),lock=resolve(dir,'.generation.lock'),lockOwner=resolve(lock,'owner.json');
 if(existsSync(configPath)&&read(configPath).generator!==GENERATOR_VERSION)throw Error('V3_LEGACY_RESUME_USE_NEW_DIRECTORY');
 const source=sourceIdentity(),config={generator:GENERATOR_VERSION,featureSchema:options.context?CONTEXT_FEATURE_SCHEMA:PLAYER_FEATURE_SCHEMA,seed,teacher,teacherConfig:{rollout:'control',timeMs:'Infinity',exact:false,adaptive:teacher!=='weak8',easy:{iterations:8,particles:4},difficult:{iterations:teacher==='selective64'?64:teacher==='selective32'?32:8,particles:teacher==='selective64'?16:teacher==='selective32'?8:4},weighted:false,difficulty:'partnerWinning || hiddenAnd3Actions || holdMargin<.15'},splitSeedOffsets:[0,1000000,2000000],setup:'balanced modes; caller passes cycle0..3; seeded random trump card/suit',source},runId=digest(config);
 if(existsSync(configPath)&&digest(read(configPath))!==runId)throw Error('V3_RESUME_PROVENANCE_CHANGED');
 const progress=existsSync(progressPath)?read(progressPath):null,interrupted=existsSync(lock)||progress&&progress.status!=='complete';
 if(interrupted){
  const owner=existsSync(lockOwner)?read(lockOwner):null;if(owner&&alive(owner.pid))throw Error('V3_GENERATION_ACTIVE');
  if(!options.recoverInterrupted)throw Error('V3_INTERRUPTED_RUN_USE_RECOVER');
  if(existsSync(lock)){if(!owner||owner.runId!==runId)throw Error('V3_LOCK_RECOVERY_UNSAFE');unlinkSync(lockOwner);rmdirSync(lock);}
 }
 mkdirSync(lock);atomicJSON(lockOwner,{pid:process.pid,runId});const started=performance.now(),shards:Record<string,unknown>[]=[],deals=new Set<string>();let generated=0,resumed=0;
 try{
  if(!existsSync(configPath)){const prior=readdirSync(dir).filter(n=>n!=='.generation.lock');if(prior.length)throw Error('V3_ORPHAN_DATASET_DIRECTORY');atomicJSON(configPath,config);}
  const old=existsSync(manifestPath)?read(manifestPath):null;
  if(old){if(old.runId!==runId||digest(old.shards)!==old.datasetHash||!old.complete)throw Error('V3_RESUME_MANIFEST');for(const s of old.shards){const seal=read(resolve(dir,s.file+'.seal.json'));if(seal.runId!==runId||seal.hash!==s.hash||digest(read(resolve(dir,s.file)))!==s.hash)throw Error('V3_PREVIOUS_SHARD_CHANGED');}if(old.counts.some((n:number,i:number)=>n>counts[i]))throw Error('V3_RESUME_CANNOT_SHRINK');}
  atomicJSON(progressPath,{runId,status:'generating',targetCounts:counts,pid:process.pid,recovered:!!interrupted});
  for(const [i,split] of SPLITS.entries())for(let n=0;n<counts[i];n++){
   const dealSeed=seed+i*1000000+n,file=`${split}-${dealSeed}.json`,path=resolve(dir,file),sealPath=path+'.seal.json';let data;
   if(existsSync(path)){
    if(!existsSync(sealPath))throw Error('V3_ORPHAN_SHARD');const seal=read(sealPath);data=read(path);
    if(seal.runId!==runId||data.runId!==runId||seal.hash!==digest(data))throw Error('V3_PREVIOUS_SHARD_CHANGED');resumed++;
   }else{
    data={...collectDeal(dealSeed,split,teacher,!!options.context),runId};const seal={runId,hash:digest(data),file};
    // Write-ahead seal binds a crash-interrupted shard to its deterministic expected bytes.
    if(existsSync(sealPath)){if(digest(read(sealPath))!==digest(seal))throw Error('V3_INTERRUPTED_REGEN_MISMATCH');}else atomicJSON(sealPath,seal);
    atomicJSON(path,data);generated++;
   }
   if(data.seed!==dealSeed||data.split!==split||data.rows.some((r:PartnershipRow)=>r.seed!==dealSeed||r.deal!==data.deal||r.split!==split))throw Error('V3_RESUME_SHARD');
   validateRows(data.rows,config.featureSchema);if(deals.has(data.deal))throw Error('V3_DUPLICATE_DEAL');deals.add(data.deal);
   shards.push({file,hash:digest(data),deal:data.deal,split,mode:data.mode,samples:data.rows.length});if(n%50===49)console.error(`${split}: ${n+1}/${counts[i]} deals`);
  }
  if(digest(sourceIdentity())!==digest(source))throw Error('V3_SOURCE_CHANGED_DURING_GENERATION');
  const report={generator:GENERATOR_VERSION,featureSchema:config.featureSchema,config,runId,complete:true,counts,sourceCommit:source.commit,generatorHash:source.sourceTreeHash,teacher,shards,datasetHash:digest(shards),generated,resumed,recoveredInterrupted:!!interrupted,generationMs:performance.now()-started};
  atomicJSON(manifestPath,report);atomicJSON(progressPath,{runId,status:'complete',targetCounts:counts,pid:process.pid});return {...report,shards:undefined};
 }catch(error){if(existsSync(configPath))atomicJSON(progressPath,{runId,status:'failed',targetCounts:counts,pid:process.pid,error:error instanceof Error?error.message:'V3_GENERATION_ERROR'});throw error;}
 finally{if(existsSync(lockOwner))unlinkSync(lockOwner);if(existsSync(lock))rmdirSync(lock);}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const a=process.argv.slice(2),get=(k:string,d:string)=>a.includes(k)?a[a.indexOf(k)+1]:d;
 console.log(JSON.stringify(generateDataset(get('--output','server/ai/models/experiments/v3/partnership-v2-data'),Number(get('--seed','18003000')),get('--deals','1000,150,250').split(',').map(Number),get('--teacher','selective32') as Teacher,{context:a.includes('--context689'),recoverInterrupted:a.includes('--recover-interrupted')}),null,2));
}
