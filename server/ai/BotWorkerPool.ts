import {Worker} from 'node:worker_threads';
import {performance} from 'node:perf_hooks';
import type {Card,PublicGameState,PrivatePlayerState} from '../../shared/types';
import type {DecisionPolicy} from './DecisionPolicy';
export interface BotDecisionInput {publicState:PublicGameState;privateState:PrivatePlayerState;legalCards:Card[];policy:DecisionPolicy;}
export interface BotDecisionResult {cardId:string;fallback:boolean;milliseconds:number;queueWaitMs:number;}
interface Job {id:number;input:BotDecisionInput;queuedAt:number;resolve:(r:BotDecisionResult)=>void;reject:(e:Error)=>void;queueTimer:ReturnType<typeof setTimeout>;}
interface Slot {worker:Worker;ready:boolean;failures:number;job?:Job;timer?:ReturnType<typeof setTimeout>;disabled?:boolean;}
export interface BotWorkerOptions {size?:number;timeoutMs?:number;maxQueued?:number;startupTimeoutMs?:number;queueTimeoutMs?:number;workerURL?:URL;}

/** A bounded pool gives socket/voice traffic a hard boundary against synchronous search. */
export class BotWorkerPool {
 private slots:Slot[]=[];private queue:Job[]=[];private nextId=0;private closed=false;
 readonly stats={completed:0,failed:0,timeouts:0,maxQueueWaitMs:0};
 private readonly settings:Required<BotWorkerOptions>;
 constructor(options:BotWorkerOptions={}){
  this.settings={size:2,timeoutMs:500,maxQueued:100,startupTimeoutMs:10000,queueTimeoutMs:10000,workerURL:new URL('./BotDecisionWorker.mjs',import.meta.url),...options};
  for(const key of ['size','timeoutMs','maxQueued','startupTimeoutMs','queueTimeoutMs'] as const)if(!Number.isSafeInteger(this.settings[key])||this.settings[key]<1)throw Error('INVALID_WORKER_LIMIT');
  if(this.settings.size>8)throw Error('INVALID_WORKER_LIMIT');
  for(let i=0;i<this.settings.size;i++)this.slots.push(this.spawn(0));
 }
 choose(input:BotDecisionInput):Promise<BotDecisionResult>{
  if(this.closed)return Promise.reject(Error('BOT_POOL_CLOSED'));
  if(!input.legalCards.length||input.privateState.myPlayerId!==input.publicState.currentTurnPlayerId||input.legalCards.some(c=>!input.privateState.legalPlayableCardIds.includes(c.id)))return Promise.reject(Error('BOT_WORKER_INPUT'));
  if(this.queue.length>=this.settings.maxQueued)return Promise.reject(Error('BOT_QUEUE_FULL'));
  return new Promise((resolve,reject)=>{
   const job:Job={id:++this.nextId,input,queuedAt:performance.now(),resolve,reject,queueTimer:setTimeout(()=>{const i=this.queue.indexOf(job);if(i>=0){this.queue.splice(i,1);this.stats.failed++;reject(Error('BOT_QUEUE_TIMEOUT'));}},this.settings.queueTimeoutMs)};
   this.queue.push(job);this.dispatch();
  });
 }
 private spawn(failures:number):Slot {
  const worker=new Worker(this.settings.workerURL,{execArgv:[]}),slot:Slot={worker,ready:false,failures};
  slot.timer=setTimeout(()=>this.fail(slot,'BOT_WORKER_STARTUP_TIMEOUT'),this.settings.startupTimeoutMs);
  worker.on('message',(message)=>{
   if(message.ready){clearTimeout(slot.timer);slot.timer=undefined;slot.ready=true;slot.failures=0;this.dispatch();return;}
   const job=slot.job;if(!job||job.id!==message.id)return;
   if(message.error||!job.input.legalCards.some(c=>c.id===message.cardId)||!Number.isFinite(message.milliseconds)){this.fail(slot,'BOT_WORKER_INVALID_RESULT');return;}
   clearTimeout(slot.timer);slot.timer=undefined;slot.job=undefined;this.stats.completed++;
   const queueWaitMs=(job as Job&{wait?:number}).wait??0;job.resolve({cardId:message.cardId,fallback:!!message.fallback,milliseconds:message.milliseconds,queueWaitMs});this.dispatch();
  });
  worker.on('error',()=>this.fail(slot,'BOT_WORKER_ERROR'));
  worker.on('exit',code=>{if(!this.closed&&!slot.disabled)this.fail(slot,`BOT_WORKER_EXIT_${code}`);});
  return slot;
 }
 private dispatch(){
  if(this.closed)return;
  for(const slot of this.slots)if(slot.ready&&!slot.disabled&&!slot.job&&this.queue.length){
   const job=this.queue.shift()!;clearTimeout(job.queueTimer);slot.job=job;
   const wait=performance.now()-job.queuedAt;(job as Job&{wait:number}).wait=wait;this.stats.maxQueueWaitMs=Math.max(this.stats.maxQueueWaitMs,wait);
   slot.timer=setTimeout(()=>this.fail(slot,'BOT_WORKER_TIMEOUT'),this.settings.timeoutMs);
   try{slot.worker.postMessage({id:job.id,input:job.input});}catch{this.fail(slot,'BOT_WORKER_INPUT');}
  }
 }
 private fail(slot:Slot,reason:string){
  if(slot.disabled)return;slot.disabled=true;clearTimeout(slot.timer);slot.worker.removeAllListeners();void slot.worker.terminate();
  if(slot.job){this.stats.failed++;if(reason.includes('TIMEOUT'))this.stats.timeouts++;slot.job.reject(Error(reason));slot.job=undefined;}
  if(!this.closed){
   const index=this.slots.indexOf(slot);
   if(index>=0&&slot.failures<2)this.slots[index]=this.spawn(slot.failures+1);
   if(this.slots.every(s=>s.disabled)){for(const job of this.queue.splice(0)){clearTimeout(job.queueTimer);job.reject(Error('BOT_WORKERS_UNAVAILABLE'));}}
  }
 }
 async close(){
  if(this.closed)return;this.closed=true;
  for(const job of this.queue.splice(0)){clearTimeout(job.queueTimer);job.reject(Error('BOT_POOL_CLOSED'));}
  await Promise.all(this.slots.map(slot=>{clearTimeout(slot.timer);slot.disabled=true;slot.worker.removeAllListeners();slot.job?.reject(Error('BOT_POOL_CLOSED'));slot.job=undefined;return slot.worker.terminate();}));
 }
}
