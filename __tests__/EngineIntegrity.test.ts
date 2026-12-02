import {describe,it,expect} from 'vitest';
import {createHash} from 'node:crypto';
import {BundRungEngine} from '../server/engine/BundRungEngine';
import {setupGame} from '../scripts/ai-benchmark';
import {advanceForced} from '../server/ai/planning/MonteCarloPlanner';
import {setupExperiment} from '../scripts/v3-partnership-common';

const lobby=()=>{const e=new BundRungEngine();for(let i=0;i<4;i++)e.addPlayer(`p${i}`,`Player ${i}`);return e;};
describe('authoritative room and persistence invariants',()=>{
 it('rejects roster corruption and in-play resets without mutating referee state',()=>{
  const e=setupGame(651),before=e.exportSnapshot();
  for(const act of [()=>e.assignTeams(['p0','p0'],['p1','p1']),()=>e.setTeamAndSeat('p0','TEAM_2','LEFT'),()=>e.swapPlayerSeats('p0','p1'),()=>e.startNewMatch(),()=>e.startNextGameWithSameRoster(),()=>e.startInitialToss(),()=>e.fillWithBots()]){expect(act).toThrow();expect(e.exportSnapshot()).toEqual(before);}
 });
 it('requires four distinct team members and keeps seats, team and turn order consistent',()=>{
  const e=lobby(),before=e.exportSnapshot();expect(()=>e.assignTeams(['p0','p0'],['p1','p1'])).toThrow();expect(e.exportSnapshot()).toEqual(before);
  expect(()=>e.setTeamAndSeat('p0','TEAM_2','TOP')).toThrow();expect(e.exportSnapshot()).toEqual(before);
  e.setTeamAndSeat('p0','TEAM_2','LEFT');const players=e.getPublicState().players;
  expect(players.map(p=>p.id)).toEqual(['p3','p1','p2','p0']);expect(players.map(p=>p.seat)).toEqual(['BOTTOM','RIGHT','TOP','LEFT']);expect(players.map(p=>p.team)).toEqual(['TEAM_1','TEAM_2','TEAM_1','TEAM_2']);
 });
 it('restores complete private state and class behavior after a JSON/process boundary',()=>{
  for(const engine of [new BundRungEngine(),lobby(),setupGame(8),setupGame(9)]){
   const snapshot=JSON.parse(JSON.stringify(engine.exportSnapshot())),restored=BundRungEngine.fromSnapshot(snapshot);
   expect(restored.exportSnapshot()).toEqual(snapshot);expect(restored.getPublicState()).toEqual(engine.getPublicState());
   for(const p of engine.getPlayers())expect(restored.getPrivateState(p.id)).toEqual(engine.getPrivateState(p.id));
   for(let step=0;step<200&&engine.getPhase()==='TRICK_PLAYING';step++){
    const a=advanceForced(engine),b=advanceForced(restored);expect(a).toBe(b);if(a)continue;
    const id=engine.getPublicState().currentTurnPlayerId!,cards=engine.getLegalCardsForPlayer(id);expect(restored.getLegalCardsForPlayer(id)).toEqual(cards);engine.playCard(id,cards[0].id);restored.playCard(id,cards[0].id);
   }
   expect(restored.getPublicState().scorecard).toEqual(engine.getPublicState().scorecard);expect(restored.getPublicState().lastGameWinningTeam).toBe(engine.getPublicState().lastGameWinningTeam);
  }
 });
 it('rejects snapshot corruption and even rehashed invalid rosters or unknown instance fields',()=>{
  const snapshot=lobby().exportSnapshot(),changed=JSON.parse(JSON.stringify(snapshot));changed.state.phase='BROKEN';expect(()=>BundRungEngine.fromSnapshot(changed)).toThrow();
  changed.state.phase='TEAM_FORMATION';changed.state.players[1].id=changed.state.players[0].id;changed.sha256=createHash('sha256').update(JSON.stringify(changed.state)).digest('hex');expect(()=>BundRungEngine.fromSnapshot(changed)).toThrow();
  const extra=JSON.parse(JSON.stringify(snapshot));extra.state.injected=true;extra.sha256=createHash('sha256').update(JSON.stringify(extra.state)).digest('hex');expect(()=>BundRungEngine.fromSnapshot(extra)).toThrow();
 });
 it('tracks disconnection without discarding cards and never impersonates a face-down defender',()=>{
  const e=setupGame(7),id=e.getPlayers()[0].id,hand=e.getPrivateState(id).myHand;e.setPlayerConnected(id,false);expect(e.getPrivateState(id).myHand).toEqual(hand);e.setPlayerConnected(id,true);expect(e.getPlayers()[0].isConnected).toBe(true);
  const challenge=setupExperiment(1500302),s=challenge.getPublicState(),caller=s.trumpCallerPlayerId!,card=challenge.getPrivateState(caller).myHand[0];challenge.declareBwinjiLead(caller,card.id,true);
  const before=challenge.exportSnapshot();expect(()=>challenge.respondToFaceDownTrump(caller,{willPlay:false})).toThrow();expect(challenge.exportSnapshot()).toEqual(before);
  const defender=challenge.getPlayers().find(p=>p.team!==challenge.getPlayers().find(p=>p.id===caller)!.team)!;
  challenge.respondToFaceDownTrump(defender.id,{willPlay:true});expect(challenge.getPublicState().faceDownChallengeVotes?.[defender.id]).toBe('ACCEPT');
 });
});
