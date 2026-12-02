import {describe,it,expect} from 'vitest';
import {BotWorkerPool} from '../server/ai/BotWorkerPool';
import {setupGame} from '../scripts/ai-benchmark';
function input(){const e=setupGame(651),publicState=e.getPublicState(),privateState=e.getPrivateState(publicState.currentTurnPlayerId!);return {publicState,privateState,legalCards:e.getLegalCardsForPlayer(privateState.myPlayerId),policy:{name:'heuristic' as const}};}
describe('bounded observation-only bot workers',()=>{
 it('returns legal actions through a reusable isolated worker',async()=>{
  const pool=new BotWorkerPool({size:1,timeoutMs:3000});try{const data=input(),a=await pool.choose(data),b=await pool.choose(data);expect(data.legalCards.some(c=>c.id===a.cardId)).toBe(true);expect(b.cardId).toBe(a.cardId);expect(pool.stats.completed).toBe(2);}finally{await pool.close();}
 });
 it('terminates uncooperative computation while leaving the event loop responsive',async()=>{
  const pool=new BotWorkerPool({size:1,timeoutMs:60,workerURL:new URL('./fixtures/BusyDecisionWorker.mjs',import.meta.url)});let ticks=0;const timer=setInterval(()=>ticks++,5);
  try{await expect(pool.choose(input())).rejects.toThrow('BOT_WORKER_TIMEOUT');expect(ticks).toBeGreaterThan(2);expect(pool.stats.timeouts).toBe(1);}finally{clearInterval(timer);await pool.close();}
 });
 it('bounds queued work and rejects pending jobs on shutdown',async()=>{
  const pool=new BotWorkerPool({size:1,maxQueued:1});const first=pool.choose(input()).catch(e=>e.message);
  await expect(pool.choose(input())).rejects.toThrow('BOT_QUEUE_FULL');await pool.close();expect(await first).toBe('BOT_POOL_CLOSED');await expect(pool.choose(input())).rejects.toThrow('BOT_POOL_CLOSED');
 });
});
