import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {dirname,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {performance} from 'node:perf_hooks';
import {setupExperiment,publicTags,teacherCard} from './v3-partnership-common';
import {sourceIdentity} from './v3-partnership-data';
import {compare,PlayerPolicy} from './v3-partnership-games';
import {seededRandom,withRandom} from './ai-benchmark';
import {advanceForced} from '../server/ai/planning/MonteCarloPlanner';
import {BotPlayer} from '../server/ai/BotPlayer';
import {decideV2,v2Stats} from '../server/ai/v2/strategy/DecisionController';
import type {V2Options} from '../server/ai/v2/search/ISMCTS';
import {indexOf} from '../server/ai/v2/simulation/CompactState';
import {digest} from '../server/ai/v3/data/Integrity';
import type {Card,PrivatePlayerState,PublicGameState} from '../shared/types';
interface Probe {state:PublicGameState;priv:PrivatePlayerState;legal:Card[];seed:number;}

export const STUDY_CONFIGS=[
 {name:'fixed32-ucb-default',options:{iterations:32,particles:8,adaptive:false,exact:false,rollout:'control',timeMs:Infinity,exploration:Math.SQRT2}},
 {name:'fixed32-ucb-0.1',options:{iterations:32,particles:8,adaptive:false,exact:false,rollout:'control',timeMs:Infinity,exploration:.1}},
 {name:'fixed128-ucb-default',options:{iterations:128,particles:16,adaptive:false,exact:false,rollout:'control',timeMs:Infinity,exploration:Math.SQRT2}},
 {name:'fixed128-ucb-0.1',options:{iterations:128,particles:16,adaptive:false,exact:false,rollout:'control',timeMs:Infinity,exploration:.1}},
 {name:'selective32',options:null},
 {name:'live-v2',options:{iterations:64,particles:16,timeMs:25,adaptive:true,exact:true,rollout:'legacy',exploration:Math.SQRT2}},
] satisfies {name:string;options:V2Options|null}[];
export function rootDiagnostics(root:{cardId:string;visits:number;value:number}[],legalCount:number){
 const total=root.reduce((n,r)=>n+r.visits,0),maximum=Math.max(0,...root.map(r=>r.visits)),observed=root.filter(r=>r.visits>0),qs=observed.map(r=>r.value).sort((a,b)=>b-a);
 return {visits:total,normalizedVisitEntropy:total&&legalCount>1?-observed.reduce((n,r)=>{const p=r.visits/total;return n+p*Math.log(p);},0)/Math.log(legalCount):null,tiedMaxVisits:total?root.filter(r=>r.visits===maximum).length>1:null,estimatedTopQGap:qs.length>1?qs[0]-qs[1]:null,estimatedQRange:qs.length?qs[0]-qs.at(-1)!:null};
}
export function diagnosticUncertainty(results:{won:boolean|null}[]){
 const values:number[]=[];for(let i=0;i<results.length;i+=2){if(!results[i+1])throw Error('V3_STUDY_UNPAIRED');values.push((Number(results[i].won)+Number(results[i+1].won))/2);}
 const n=values.length,mean=n?values.reduce((a,b)=>a+b,0)/n:0,epsilon=n?Math.sqrt(Math.log(40)/(2*n)):1;
 return {independentPairs:n,candidateSweeps:values.filter(v=>v===1).length,baselineSweeps:values.filter(v=>v===0).length,splitPairs:values.filter(v=>v===.5).length,conservativeBoundedMean95:[Math.max(0,mean-epsilon),Math.min(1,mean+epsilon)],note:'Hoeffding bound for independent seed-pair scores in[0,1]. Small homogeneous samples can have a degenerate empirical bootstrap interval; that is not proof of equivalence.'};
}
export function summarizeStudy(report:ReturnType<typeof runTeacherStudy>){return {...report,schema:'bundrung-v3-teacher-diagnostic-summary/v1',studies:report.studies.map(s=>({...s,records:undefined})),league:report.league.map(g=>({...g,uncertainty:diagnosticUncertainty(g.results),results:undefined}))};}
function probes(seed:number,deals:number,positions:number){
 const result:Probe[]=[];
 for(let n=0;n<deals;n++){
  const engine=setupExperiment(seed+n),candidates:Probe[]=[];
  withRandom(seededRandom(seed+n^0x51ab),()=>{
   for(let step=0;step<240&&engine.getPhase()==='TRICK_PLAYING';step++){
    if(advanceForced(engine))continue;
    const state=engine.getPublicState(),priv=engine.getPrivateState(state.currentTurnPlayerId!),legal=engine.getLegalCardsForPlayer(priv.myPlayerId);
    if(legal.length>1)candidates.push({state,priv,legal,seed:seed+n});
    const hand=priv.myTrumpCard&&priv.isMyTrumpCardPlayable?[...priv.myHand,priv.myTrumpCard]:priv.myHand,card=BotPlayer.chooseMasterCard(engine,priv.myPlayerId,legal,hand,state,priv,{name:'heuristic'});engine.playCard(priv.myPlayerId,card.id);
   }
  });
  if(!['GAME_RESOLVED','MATCH_OVER'].includes(engine.getPhase()))throw Error('V3_STUDY_INCOMPLETE');
  const count=Math.min(positions,candidates.length);for(let i=0;i<count;i++)result.push(candidates[count===1?0:Math.round(i*(candidates.length-1)/(count-1))]);
 }
 return result;
}
export function runTeacherStudy(seed=24012000,deals=6,positions=3,repeats=4,pairs=6){
 if(![seed,deals,positions,repeats,pairs].every(Number.isSafeInteger)||seed<0||seed+100000+pairs>0xffffffff||deals<1||deals>100||positions<1||positions>13||repeats<2||repeats>32||pairs<1||pairs>200)throw Error('V3_STUDY_CONFIG');
 const source=sourceIdentity(),cases=probes(seed,deals,positions),studies=[],start=performance.now();
 for(const config of STUDY_CONFIGS){
  const records=[];
  for(const [caseIndex,c] of cases.entries()){
   const labels:number[]=[],trials=[];
   for(let repeat=0;repeat<repeats;repeat++){
    const rngSeed=(seed^Math.imul(caseIndex+1,0x45d9f3b)^Math.imul(repeat+1,0x1b873593))>>>0,random=seededRandom(rngSeed),before={...v2Stats},started=performance.now();let root:{cardId:string;visits:number;value:number}[]=[];
    const card=withRandom(random,()=>config.options?decideV2(c.state,c.priv,c.legal,{}, {...config.options,random,onResult:r=>{root=r.root;}}):(()=>{const t=teacherCard(c.state,c.priv,c.legal,random,'selective32');root=t.root;return t.card;})());
    const label=indexOf(card.id);if(!c.legal.some(c=>indexOf(c.id)===label))throw Error('V3_STUDY_ILLEGAL');labels.push(label);
    trials.push({rngSeed,label,milliseconds:performance.now()-started,...rootDiagnostics(root,c.legal.length),fallbacks:v2Stats.fallbacks-before.fallbacks,invalidWorlds:v2Stats.invalidWorlds-before.invalidWorlds,deadlineStops:v2Stats.deadlineStops-before.deadlineStops,exactSolved:v2Stats.exact-before.exact,obvious:v2Stats.obvious-before.obvious,root});
   }
   const frequencies=[...new Set(labels)].map(label=>labels.filter(a=>a===label).length),pairAgreement=frequencies.reduce((n,k)=>n+k*(k-1),0)/(repeats*(repeats-1)),tags=publicTags(c.state,c.priv,c.legal);
   records.push({caseIndex,seed:c.seed,mode:c.state.trumpMode,trick:c.state.currentTrick.trickNumber,position:c.state.currentTrick.cards.length,caller:c.state.trumpCallerPlayerId===c.priv.myPlayerId,revealed:c.state.isTrumpRevealed,partnerWinning:tags.partnerWinning,legalCount:c.legal.length,independentRngPairAgreement:pairAgreement,majorityFraction:Math.max(...frequencies)/repeats,trials});
  }
  const trials=records.flatMap(r=>r.trials),searched=trials.filter(t=>t.visits>0),avg=(values:number[])=>values.length?values.reduce((a,b)=>a+b,0)/values.length:null;
  studies.push({name:config.name,options:config.options?JSON.parse(JSON.stringify(config.options,(_k,v)=>v===Infinity?'Infinity':v)):'historical selective32 adaptive control configuration',summary:{cases:records.length,trials:trials.length,meanIndependentRngPairAgreement:avg(records.map(r=>r.independentRngPairAgreement)),meanMajorityFraction:avg(records.map(r=>r.majorityFraction)),searched:searched.length,meanActualRootVisits:avg(searched.map(t=>t.visits)),meanNormalizedVisitEntropy:avg(searched.map(t=>t.normalizedVisitEntropy!)),tiedMaxVisitFraction:avg(searched.map(t=>Number(t.tiedMaxVisits))),meanEstimatedTopQGap:avg(searched.filter(t=>t.estimatedTopQGap!==null).map(t=>t.estimatedTopQGap!)),meanEstimatedQRange:avg(searched.filter(t=>t.estimatedQRange!==null).map(t=>t.estimatedQRange!)),meanDecisionMs:avg(trials.map(t=>t.milliseconds)),fallbacks:trials.reduce((n,t)=>n+t.fallbacks,0),invalidWorlds:trials.reduce((n,t)=>n+t.invalidWorlds,0),deadlineStops:trials.reduce((n,t)=>n+t.deadlineStops,0),exactSolved:trials.reduce((n,t)=>n+t.exactSolved,0)},records});
 }
 const league=[];
 for(const config of [...STUDY_CONFIGS,{name:'corrected-search',options:null}]){
  const policy:PlayerPolicy=config.name==='selective32'?'selective32':config.name==='corrected-search'?{kind:'existing',policy:{name:'corrected-search'}}:{kind:'existing',policy:{name:'ai-v2-ismcts',...(config.name==='live-v2'?{}:{v2:config.options!})}};
  const result=compare(seed+100000,pairs,policy,'heuristic');league.push({name:config.name,...result});
 }
 if(digest(sourceIdentity())!==digest(source))throw Error('V3_STUDY_SOURCE_CHANGED_DURING_RUN');
 return {schema:'bundrung-v3-teacher-diagnostic/v1',seed,deals,positions,repeats,pairs,source,studySourceHash:digest(readFileSync('scripts/v3-partnership-teacher-study.ts','utf8').replace(/\r\n/g,'\n')),milliseconds:performance.now()-start,definitions:{stability:'mean within-case pairwise selected-action agreement across independent RNG repeats; not teacher correctness',entropy:'-sum(p*ln(p))/ln(legalCount), p=actual root visit fraction; unsearched cases excluded',ties:'two or more legal root actions share largest positive visit count; actual selection breaks ties by estimated mean Q',q:'genuine sampled root mean utility/1208, not calibrated counterfactual outcomes',scope:'Exploratory fresh-seed diagnostic only; no training, checkpoint selection, promotion, or prior holdout scoring. Timed live-v2 results are hardware/runtime dependent.'},studies,league};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const a=process.argv.slice(2),get=(k:string,d:string)=>a.includes(k)?a[a.indexOf(k)+1]:d,existing=get('--summarize-existing',''),raw=existing?JSON.parse(readFileSync(existing,'utf8')) as ReturnType<typeof runTeacherStudy>:runTeacherStudy(Number(get('--seed','24012000')),Number(get('--deals','6')),Number(get('--positions','3')),Number(get('--repeats','4')),Number(get('--pairs','6'))),report=existing?summarizeStudy(raw):raw,output=get('--output','server/ai/models/experiments/v3/teacher-audit-v2/study.json');mkdirSync(dirname(resolve(output)),{recursive:true});writeFileSync(output,JSON.stringify(report,null,2),{flag:'wx'});console.log(JSON.stringify({...summarizeStudy(raw),source:undefined},null,2));
}
