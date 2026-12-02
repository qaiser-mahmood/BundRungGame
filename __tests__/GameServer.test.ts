import {afterEach,describe,it,expect} from 'vitest';
import {io,Socket} from 'socket.io-client';
import {mkdtempSync,readFileSync,rmSync,mkdirSync,symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomBytes} from 'node:crypto';
import {createGameServer,GameServerOptions} from '../server/server';
import type {ClientToServerEvents,ServerToClientEvents,FullClientGameState,JoinLobbyResult} from '../shared/types';
import {BundRungEngine} from '../server/engine/BundRungEngine';
import {withRandom,seededRandom} from '../scripts/ai-benchmark';
import {advanceForced} from '../server/ai/planning/MonteCarloPlanner';
import type {Player} from '../shared/types';
type Client=Socket<ServerToClientEvents,ClientToServerEvents>;
const resources:{game:ReturnType<typeof createGameServer>;clients:Client[]}[]=[],states=new Map<Client,FullClientGameState>();
afterEach(async()=>{for(const r of resources.splice(0)){r.clients.forEach(c=>c.disconnect());await r.game.close();}states.clear();});
async function fixture(options:GameServerOptions={}){
 const game=createGameServer({snapshotPath:null,bots:false,...options}),clients:Client[]=[];resources.push({game,clients});
 await new Promise<void>(resolve=>game.server.listen(0,'127.0.0.1',resolve));const address=game.server.address();if(!address||typeof address==='string')throw Error('No listener');
 const connect=async()=>{const c:Client=io(`http://127.0.0.1:${address.port}`,{transports:['websocket'],forceNew:true,reconnection:false,autoConnect:false});clients.push(c);c.on('gameStateUpdated',s=>states.set(c,s));await new Promise<void>((resolve,reject)=>{c.once('connect',resolve);c.once('connect_error',reject);c.connect();});return c;};
 return {game,clients,connect,url:`http://127.0.0.1:${address.port}`};
}
const enter=(c:Client,roomId='test',sessionToken?:string)=>new Promise<JoinLobbyResult>(resolve=>c.emit('joinLobby',{playerName:'Player',roomId,sessionToken},resolve));
function nextState(c:Client,predicate:(s:FullClientGameState)=>boolean){
 return new Promise<FullClientGameState>((resolve,reject)=>{const timeout=setTimeout(()=>{c.off('gameStateUpdated',handler);reject(Error('Missing game state'));},3000);const handler=(s:FullClientGameState)=>{if(predicate(s)){clearTimeout(timeout);c.off('gameStateUpdated',handler);resolve(s);}};c.on('gameStateUpdated',handler);});
}
function notification(c:Client){return new Promise<string>((resolve,reject)=>{const timeout=setTimeout(()=>reject(Error('Missing notification')),3000);c.once('notification',n=>{clearTimeout(timeout);resolve(n.message);});});}
const raw=(c:Client,event:string,...args:unknown[])=>(c as unknown as {emit(event:string,...args:unknown[]):unknown}).emit(event,...args);
function beginBwinji(engine:BundRungEngine,avoidCaller?:string,stopAtBidding=false){
 engine.startInitialToss();
 for(let i=0;i<200;i++){
  const s=engine.getPublicState(),dealer=s.players[s.dealerPlayerIndex];
  if(s.phase==='TRICK_PLAYING')return;
  if(s.phase==='INITIAL_TOSS'||s.phase==='TOSS_TIE_BREAKER'){const id=s.tiedPlayerIds.find(id=>!s.tossDrawnThisRound[id]);if(id)engine.drawTossCard(id,0);}
  else if(s.phase==='TOSS_COMPLETE')engine.dealerDistributeCards(dealer.id);
  else if(s.phase==='PRE_DEAL_SHUFFLE'){if(s.cutDone)engine.dealerDistribute5Cards(dealer.id);else engine.dealerOfferCut(dealer.id);}
  else if(s.phase==='PRE_DEAL_CUT')engine.performCut(s.cutOfferPlayerId!,10);
  else if(s.phase==='BIDDING_PHASE'){if(stopAtBidding)return;if(s.biddingTurnPlayerId===avoidCaller)engine.submitBid(s.biddingTurnPlayerId,'PASS');else engine.submitBid(s.biddingTurnPlayerId!,'BWINJI','SPADES');}
 }
 throw Error('Could not begin legal game');
}
function hiddenVoidFixture(roster:Player[],ownCallerTeam:boolean):BundRungEngine {
 for(let seed=0;seed<100;seed++){
  const result=withRandom(seededRandom(seed),()=>{
   const engine=new BundRungEngine();for(const p of roster)engine.addPlayer(p.id,p.name,p.isBot);beginBwinji(engine,undefined,true);
   for(let i=0;i<4&&engine.getPhase()==='BIDDING_PHASE';i++){const s=engine.getPublicState(),id=s.biddingTurnPlayerId!;engine.submitBid(id,s.trumpMode==='CLOSE_TRUMP'?'PASS':'SELECT_CARD_TRUMP',s.trumpMode==='CLOSE_TRUMP'?undefined:engine.getPrivateState(id).myHand[0].id);}
   for(let step=0;step<180&&engine.getPhase()==='TRICK_PLAYING';step++){
    const s=engine.getPublicState();if(s.isTrumpRevealed)return null;const id=s.currentTurnPlayerId!,p=s.players.find(p=>p.id===id)!,priv=engine.getPrivateState(id),caller=s.players.find(p=>p.id===s.trumpCallerPlayerId)!;
    const voidInLead=!!s.currentTrick.leadSuit&&!priv.myHand.some(c=>c.suit===s.currentTrick.leadSuit);
    if(p.isBot&&p.id!==caller.id&&voidInLead&&(p.team===caller.team)===ownCallerTeam&&s.currentTrick.cards.every(c=>c.card?.rank!=='A'))return engine;
    if(priv.canRequestRungReveal)return null;
    if(advanceForced(engine))continue;
    const legal=engine.getLegalCardsForPlayer(id);if(!legal.length)return null;engine.playCard(id,legal[Math.floor(Math.random()*legal.length)].id);
   }
   return null;
  });if(result)return result;
 }
 throw Error('No legal hidden-trump void fixture found.');
}
describe('authoritative game transport and recovery',()=>{
 it('rejects private snapshot paths aliased into the static directory before creating files',()=>{
  const dir=mkdtempSync(join(tmpdir(),'bund-rung-path-')),frontend=join(dir,'frontend'),alias=join(dir,'private-alias');mkdirSync(frontend);
  try {
   symlinkSync(frontend,alias,process.platform==='win32'?'junction':'dir');
   expect(()=>createGameServer({bots:false,staticPath:frontend,snapshotPath:join(alias,'new-folder','rooms.json')})).toThrow('outside the static frontend');
   expect(()=>createGameServer({bots:false,staticPath:alias,snapshotPath:join(frontend,'rooms.json')})).toThrow('outside the static frontend');
  }finally{rmSync(dir,{recursive:true,force:true});}
 });
 it('rejects an oversized worker pool during factory startup before any bot turn',()=>{
  expect(()=>createGameServer({bots:false,snapshotPath:null,botWorkers:9})).toThrow('At most eight');
 });
 it('resumes an idempotent client-proposed session when the initial join acknowledgement is lost',async()=>{
  const f=await fixture({reconnectGraceMs:60000}),c=await f.connect(),token=randomBytes(32).toString('base64url'),joined=nextState(c,s=>!!s.privateState.myPlayerId);
  c.emit('joinLobby',{playerName:'Player',roomId:'lost-ack',sessionToken:token,createSession:true},()=>{/* Simulate discarding the first acknowledgement. */});await joined;
  const room=f.game.rooms.get('lost-ack')!,id=room.engine.getPlayers()[0].id;room.engine.fillWithBots();beginBwinji(room.engine);const hand=room.engine.getPrivateState(id).myHand.map(c=>c.id);
  c.disconnect();const deadline=Date.now()+4000;while(room.engine.getPlayers()[0].isConnected&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,10));
  const resumed=await f.connect(),result=await new Promise<JoinLobbyResult>(resolve=>resumed.emit('joinLobby',{playerName:'Player',roomId:'lost-ack',sessionToken:token,createSession:true},resolve));
  expect(result.ok).toBe(true);expect(result.playerId).toBe(id);expect(result.sessionToken).toBe(token);expect(room.engine.getPlayers()).toHaveLength(4);expect(states.get(resumed)!.privateState.myHand.map(c=>c.id)).toEqual(hand);
  expect(JSON.stringify(states.get(resumed))).not.toContain(token);
 });
 it.each([true,false])('preserves authoritative reveal eligibility for caller-team=%s void bot',async ownCallerTeam=>{
  let choices=0;
  const f=await fixture({bots:true,botWorkerPool:{choose:async request=>{choices++;return {cardId:request.legalCards[0].id,fallback:false,milliseconds:0,queueWaitMs:0};},close:async()=>{}}}),c=await f.connect();await enter(c);const room=f.game.rooms.get('test')!;room.engine.fillWithBots();room.engine=hiddenVoidFixture(room.engine.getPlayers(),ownCallerTeam);
  const before=room.engine.getPublicState(),id=before.currentTurnPlayerId!,priv=room.engine.getPrivateState(id);expect(priv.canRequestRungReveal).toBe(!ownCallerTeam);
  if(ownCallerTeam)expect(priv.legalPlayableCardIds.length).toBeGreaterThan(0);else expect(priv.legalPlayableCardIds).toEqual([]);
  const progressed=nextState(c,s=>ownCallerTeam?s.publicState.completedTricks.length>before.completedTricks.length||s.publicState.currentTrick.cards.some(p=>p.playerId===id):s.publicState.isTrumpRevealPending);c.emit('updateTeamName',{team:'TEAM_1',name:'Team'});await progressed;expect(choices).toBe(ownCallerTeam?1:0);
 });
 it('discards an asynchronous bot result after disconnect invalidates the room epoch',async()=>{
  let complete:((value:{cardId:string;fallback:boolean;milliseconds:number;queueWaitMs:number})=>void)|undefined,cardId='';
  const pending=new Promise<{cardId:string;fallback:boolean;milliseconds:number;queueWaitMs:number}>(resolve=>{complete=resolve;});
  const f=await fixture({bots:true,botWorkerPool:{choose:async request=>{expect(request.privateState.myPlayerId).toBe(request.publicState.currentTurnPlayerId);expect(request).not.toHaveProperty('engine');cardId=request.legalCards[0].id;return pending;},close:async()=>{}}}),c=await f.connect(),joined=await enter(c),room=f.game.rooms.get('test')!;
  room.engine.fillWithBots();beginBwinji(room.engine,joined.playerId);c.emit('updateTeamName',{team:'TEAM_1',name:'Team'});
  const deadline=Date.now()+4000;while(!cardId&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,10));expect(cardId).not.toBe('');expect(room.botPending).toBe(true);
  expect((await fetch(f.url+'/api/health')).status).toBe(200);
  c.disconnect();while(room.engine.getPlayers().find(p=>p.id===joined.playerId)!.isConnected&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,10));
  complete!({cardId,fallback:false,milliseconds:1,queueWaitMs:0});await new Promise(resolve=>setTimeout(resolve,20));expect(room.engine.getPublicState().currentTrick.cards).toHaveLength(0);
 });
 it('rejects spectators, non-host controls and malformed packets before state changes',async()=>{
  const f=await fixture(),host=await f.connect(),guest=await f.connect(),outsider=await f.connect();
  const h=await enter(host),g=await enter(guest);expect(h.ok&&g.ok).toBe(true);const room=f.game.rooms.get('test')!;
  let message=notification(outsider);outsider.emit('startNewMatch');expect(await message).toContain('Sign in');
  message=notification(guest);guest.emit('addBot',{});expect(await message).toContain('host');expect(room.engine.getPlayers()).toHaveLength(2);
  const bad=await new Promise<JoinLobbyResult>(resolve=>raw(outsider,'joinLobby',null,resolve));expect(bad.ok).toBe(false);
  message=notification(host);raw(host,'assignTeams',{team1PlayerIds:[h.playerId,h.playerId],team2PlayerIds:[g.playerId,g.playerId]});expect(await message).toContain('Invalid');
  message=notification(host);raw(host,'voiceStreamSend',null);expect(await message).toContain('Invalid');
  message=notification(host);raw(host,'voiceMuteStatusChanged',{isMuted:'yes'});expect(await message).toContain('Invalid');
  expect(room.engine.getPlayers()).toHaveLength(2);expect((await fetch(f.url+'/api/health')).status).toBe(200);expect(f.game.liveLearning).toBe(false);
 });
 it('protects active phases and attributes legacy challenge votes to the actual actor',async()=>{
  const f=await fixture(),clients:Client[]=[],ids:string[]=[];
  for(let i=0;i<4;i++){const c=await f.connect();clients.push(c);ids.push((await enter(c)).playerId!);}
  const room=f.game.rooms.get('test')!;beginBwinji(room.engine,undefined,true);const bidder=room.engine.getPublicState().biddingTurnPlayerId!,dealt=nextState(clients[0],x=>x.publicState.phase==='TRICK_PLAYING');clients[ids.indexOf(bidder)].emit('submitBid',{action:'BWINJI',cardId:'SPADES',suit:'SPADES'});await dealt;
  const s=room.engine.getPublicState(),caller=s.trumpCallerPlayerId!,card=room.engine.getPrivateState(caller).myHand[0];
  room.engine.declareBwinjiLead(caller,card.id,true);const callerClient=clients[ids.indexOf(caller)],defender=s.players.find(p=>p.team!==s.players.find(p=>p.id===caller)!.team)!;
  let message=notification(callerClient);callerClient.emit('respondToFaceDownTrump',{willPlay:false});expect(await message).toContain('defending');expect(room.engine.getPublicState().faceDownChallengeVotes).toEqual({});
  const update=nextState(clients[0],x=>x.publicState.faceDownChallengeVotes?.[defender.id]==='SURRENDER');clients[ids.indexOf(defender.id)].emit('respondToFaceDownTrump',{willPlay:false});await update;
  expect(room.engine.getPublicState().faceDownChallengeVotes?.[defender.id]).toBe('SURRENDER');
  message=notification(clients[0]);clients[0].emit('startMatchToss');expect(await message).toContain('team formation');expect(room.engine.getPhase()).toBe('TRICK_PLAYING');
 });
 it('retains hands and identity through a disconnect, rejects token hijacking and scopes notices',async()=>{
  const f=await fixture({reconnectGraceMs:60000}),a=await f.connect(),b=await f.connect(),other=await f.connect();
  const ar=await enter(a,'a'),br=await enter(b,'a');await enter(other,'b');
  const room=f.game.rooms.get('a')!;room.engine.fillWithBots();beginBwinji(room.engine);const hand=room.engine.getPrivateState(ar.playerId!).myHand.map(c=>c.id),phase=room.engine.getPhase(),outside:string[]=[];
  other.on('notification',n=>outside.push(n.message));
  const duplicate=await f.connect();expect((await enter(duplicate,'a',ar.sessionToken)).ok).toBe(false);
  expect((await enter(duplicate,'a',randomBytes(32).toString('base64url'))).ok).toBe(false);
  const disconnected=nextState(b,x=>x.publicState.players.some(p=>p.id===ar.playerId&&!p.isConnected));a.disconnect();await disconnected;
  expect(room.engine.getPhase()).toBe(phase);expect(room.engine.getPrivateState(ar.playerId!).myHand.map(c=>c.id)).toEqual(hand);
  await enter(other,'b');expect(outside).toEqual([]);
  const restored=await f.connect(),result=await enter(restored,'a',ar.sessionToken);expect(result.playerId).toBe(ar.playerId);expect(result.sessionToken).toBe(ar.sessionToken);
  expect(states.get(restored)!.privateState.myHand.map(c=>c.id)).toEqual(hand);expect(JSON.stringify(states.get(restored))).not.toContain(ar.sessionToken!);
  expect(states.get(restored)!.session?.hostPlayerId).toBe(ar.playerId);expect(states.get(restored)!.publicState.players.find(p=>p.id===ar.playerId)!.isConnected).toBe(true);
  expect(br.ok).toBe(true);
 });
 it('does not abandon an existing room on failed switching and evicts expired empty rooms',async()=>{
  const f=await fixture({maxRooms:2,reconnectGraceMs:30,idleRoomMs:30,cleanupIntervalMs:5}),a=await f.connect(),b=await f.connect();
  const ar=await enter(a,'a');await enter(b,'b');const full=f.game.rooms.get('b')!;full.engine.fillWithBots();
  expect((await enter(a,'b')).ok).toBe(false);expect(f.game.rooms.get('a')!.playerSocketMap[ar.playerId!]).toBe(a.id);
  expect((await enter(a,'c')).error).toContain('room limit');expect(f.game.rooms.get('a')!.engine.getPlayers()).toHaveLength(1);
  a.disconnect();const deadline=Date.now()+4000;while(f.game.rooms.has('a')&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,10));expect(f.game.rooms.has('a')).toBe(false);
 });
 it('bounds action rates and safely handles prototype-named room IDs',async()=>{
  const f=await fixture({maxEventsPerSecond:2}),c=await f.connect();expect((await enter(c,'__proto__')).ok).toBe(true);
  // Map keys are safe even when they match Object.prototype property names.
  expect(f.game.rooms.get('__proto__')!.engine.getPlayers()).toHaveLength(1);
  const tooLong=await enter(c,'x'.repeat(65));expect(tooLong.ok).toBe(false);
  const message=notification(c);c.emit('toggleShowHand');expect(await message).toContain('Too many');
 });
 it('restores a private snapshot after restart using a hashed reconnect token',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'bund-rung-store-')),file=join(dir,'rooms.json');
  let second:Awaited<ReturnType<typeof fixture>>|undefined;
  try{
   const first=await fixture({snapshotPath:file,reconnectGraceMs:60000}),c=await first.connect(),result=await enter(c,'saved');first.game.rooms.get('saved')!.engine.fillWithBots();beginBwinji(first.game.rooms.get('saved')!.engine);
   const before=first.game.rooms.get('saved')!.engine.getPrivateState(result.playerId!).myHand.map(c=>c.id);
   await first.game.close();resources.splice(resources.findIndex(r=>r.game===first.game),1);expect(readFileSync(file,'utf8')).not.toContain(result.sessionToken!);
   second=await fixture({snapshotPath:file,reconnectGraceMs:60000});const resumed=await second.connect(),ack=await enter(resumed,'saved',result.sessionToken);
   expect(ack.ok).toBe(true);expect(ack.playerId).toBe(result.playerId);expect(states.get(resumed)!.privateState.myHand.map(c=>c.id)).toEqual(before);expect(states.get(resumed)!.publicState.phase).toBe('TRICK_PLAYING');
   c.disconnect();
  }finally{if(second){second.clients.forEach(c=>c.disconnect());await second.game.close();resources.splice(resources.findIndex(r=>r.game===second!.game),1);}rmSync(dir,{recursive:true,force:true});}
 });
});
