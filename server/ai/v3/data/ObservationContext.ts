import type {PrivatePlayerState,PublicGameState} from '../../../../shared/types';
import {CARDS,indexOf} from '../../v2/simulation/CompactState';
import {DecisionObservation,observePlayerDecision,vectorize,PLAYER_FEATURE_NAMES} from './Observation';

/** Optional, separately versioned public-context extension. Historical629 stays byte-for-byte unchanged. */
export const CONTEXT_OBSERVATION_SCHEMA='bundrung-v3-player-context/v3' as const;
export const CONTEXT_FEATURE_SCHEMA='bundrung-v3-player-context-features/v3' as const;
export const CONTEXT_FEATURE_NAMES=Object.freeze([...PLAYER_FEATURE_NAMES,'context.ourTricks','context.theirTricks',...Array.from({length:5},(_,i)=>`context.lastWinner.${i}`),...Array.from({length:53},(_,i)=>`context.lastCard.${i}`)]);
export const CONTEXT_FEATURE_COUNT=CONTEXT_FEATURE_NAMES.length;
export interface ContextObservation {schema:typeof CONTEXT_OBSERVATION_SCHEMA;base:DecisionObservation;ourTricks:number;theirTricks:number;lastWinner:number|null;lastCard:number|null;}
export function observeContextDecision(state:PublicGameState,priv:PrivatePlayerState):ContextObservation {
 const base=observePlayerDecision(state,priv),actor=state.players.findIndex(p=>p.id===priv.myPlayerId),team=state.players[actor].team,last=state.completedTricks.at(-1),lastWinner=last?.winnerPlayerId?base.completedWinners.at(-1)??null:null;
 // Derive identity from the visible completed trick, never a redundant/debug alias.
 const winningPlay=last?.cards.find(p=>p.playerId===last.winnerPlayerId),visible=winningPlay?.card&&(!winningPlay.isFaceDown||state.isTrumpRevealed),card=visible?indexOf(winningPlay.card!.id):null;
 if(card!==null&&(!CARDS[card]||CARDS[card].suit!==winningPlay!.card!.suit||CARDS[card].rank!==winningPlay!.card!.rank))throw Error('V3_CONTEXT_CARD');
 return {schema:CONTEXT_OBSERVATION_SCHEMA,base,ourTricks:team==='TEAM_1'?state.team1TricksWon:state.team2TricksWon,theirTricks:team==='TEAM_1'?state.team2TricksWon:state.team1TricksWon,lastWinner,lastCard:card};
}
export function vectorizeContext(o:ContextObservation):number[]{
 const x=vectorize(o.base),expectedOur=o.base.completedWinners.filter(seat=>seat!==null&&o.base.teams[seat]===0).length,expectedLast=o.base.history.find(p=>p.trick===o.base.currentTrick-1&&p.seat===o.lastWinner)?.card??null;
 if(o.schema!==CONTEXT_OBSERVATION_SCHEMA||![o.ourTricks,o.theirTricks].every(v=>Number.isInteger(v)&&v>=0&&v<=13)||o.ourTricks!==expectedOur||o.ourTricks+o.theirTricks!==o.base.completedWinners.length||o.lastWinner!==(o.base.completedWinners.at(-1)??null)||o.lastCard!==expectedLast||o.lastCard!==null&&(!Number.isInteger(o.lastCard)||o.lastCard<0||o.lastCard>=52)||o.lastWinner===null&&o.lastCard!==null)throw Error('V3_CONTEXT_SCHEMA');
 x.push(o.ourTricks/13,o.theirTricks/13,...Array.from({length:5},(_,i)=>Number(i===(o.lastWinner??4))),...Array.from({length:53},(_,i)=>Number(i===(o.lastCard??52))));
 if(x.length!==689)throw Error('V3_CONTEXT_FEATURE_COUNT');return x;
}
