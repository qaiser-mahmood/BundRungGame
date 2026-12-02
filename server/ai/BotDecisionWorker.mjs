import {parentPort} from 'node:worker_threads';
import {performance} from 'node:perf_hooks';
import {tsImport} from 'tsx/esm/api';

const {BotPlayer}=await tsImport('./BotPlayer.ts',import.meta.url);
const {searchStats}=await tsImport('./planning/MonteCarloPlanner.ts',import.meta.url);
const {v2Stats}=await tsImport('./v2/strategy/DecisionController.ts',import.meta.url);
parentPort.on('message',({id,input})=>{
 const started=performance.now();
 try {
  const {publicState:s,privateState:p,legalCards,policy}=input;
  const hand=p.myTrumpCard&&p.isMyTrumpCardPlayable?[...p.myHand,p.myTrumpCard]:p.myHand;
  const before=searchStats.fallbacks+v2Stats.fallbacks;
  const card=BotPlayer.chooseMasterCard({getPlayers:()=>s.players},p.myPlayerId,legalCards,hand,s,p,policy);
  parentPort.postMessage({id,cardId:card.id,fallback:searchStats.fallbacks+v2Stats.fallbacks>before,milliseconds:performance.now()-started});
 }catch{parentPort.postMessage({id,error:'BOT_WORKER_DECISION_FAILED'});}
});
parentPort.postMessage({ready:true});
