const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const text=(v:unknown,max=80)=>typeof v==='string'&&v.trim().length>0&&v.length<=max;
const id=(v:unknown)=>text(v)&&/^[A-Za-z0-9_-]+$/.test(v as string);
const card=(v:unknown)=>typeof v==='string'&&/^[HDCS]_(?:[2-9]|10|J|Q|K|A)$/.test(v);
const suit=(v:unknown)=>['HEARTS','DIAMONDS','CLUBS','SPADES'].includes(v as string);
const team=(v:unknown)=>v==='TEAM_1'||v==='TEAM_2';
const seat=(v:unknown)=>['BOTTOM','RIGHT','TOP','LEFT'].includes(v as string);
const bool=(v:unknown)=>typeof v==='boolean';
const optional=(v:unknown,test:(x:unknown)=>boolean)=>v===undefined||test(v);
export const validRoomId=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,64}$/.test(v);
const empty=new Set(['startMatchToss','dealerDistributeCards','dealerDistributeNextGame','dealerDistribute5Cards','dealerShuffle','dealerOfferCut','toggleInspectPartnerCards','requestTrumpReveal','showTrumpCard','resumeAfterTrumpReveal','startNewMatch','toggleShowHand','voteSurrender']);
/** Validate before any application handler destructures an untrusted packet. */
export function validateCommand(event:string,value:unknown):boolean {
 if(empty.has(event))return value===undefined||value===null;
 if(!record(value))return false;
 switch(event){
  case 'joinLobby':return text(value.playerName,64)&&optional(value.roomId,validRoomId)&&optional(value.gameType,x=>x==='BUND_RUNG')&&optional(value.sessionToken,x=>typeof x==='string'&&/^[A-Za-z0-9_-]{43}$/.test(x))&&optional(value.createSession,bool)&&(value.createSession!==true||typeof value.sessionToken==='string');
  case 'addBot':return optional(value.name,x=>text(x,64))&&optional(value.seat,seat);
  case 'swapPlayerSeats':return id(value.player1Id)&&id(value.player2Id)&&value.player1Id!==value.player2Id;
  case 'assignTeams':{const a=value.team1PlayerIds,b=value.team2PlayerIds;return Array.isArray(a)&&Array.isArray(b)&&a.length===2&&b.length===2&&[...a,...b].every(id)&&new Set([...a,...b]).size===4;}
  case 'selectTeam':return team(value.team)&&seat(value.seat);
  case 'updateTeamName':return team(value.team)&&typeof value.name==='string'&&value.name.length<=64;
  case 'drawTossCard':case 'performCut':return Number.isInteger(value.cardIndex)&&(value.cardIndex as number)>=0&&(value.cardIndex as number)<52;
  case 'submitBid':return ['SELECT_CARD_TRUMP','BWINJI','PASS'].includes(value.action as string)&&optional(value.cardId,x=>card(x)||value.action==='BWINJI'&&suit(x))&&optional(value.suit,suit)&&optional(value.modifier,x=>x==='FACE_UP'||x==='FACE_DOWN_PLAY')&&(value.action!=='SELECT_CARD_TRUMP'||card(value.cardId))&&(value.action!=='BWINJI'||card(value.cardId)||suit(value.cardId)||suit(value.suit));
  case 'selectOpenRungSuit':return value.suit===null||suit(value.suit);
  case 'declareOpenRung':return suit(value.suit)&&card(value.cardId)&&bool(value.isFaceDown);
  case 'declareBwinjiLead':return card(value.cardId)&&bool(value.isFaceDown);
  case 'declareOpenTrump':return suit(value.suit)&&optional(value.modifier,x=>['FACE_UP','FACE_DOWN_PLAY','FACE_DOWN_NO_PLAY'].includes(x as string));
  case 'respondToFaceDownRung':case 'respondToFaceDownTrump':return bool(value.willPlay);
  case 'playCard':return card(value.cardId);
  case 'voiceMuteStatusChanged':return bool(value.isMuted);
  case 'voiceStreamSend':return (typeof value.audioChunk==='string'&&value.audioChunk.length<=262144||value.audioChunk instanceof ArrayBuffer&&value.audioChunk.byteLength<=131072||ArrayBuffer.isView(value.audioChunk)&&value.audioChunk.byteLength<=131072)&&optional(value.sampleRate,x=>Number.isInteger(x)&&(x as number)>=8000&&(x as number)<=96000);
  default:return false;
 }
}

export class EventBudget {
 private windows=new Map<string,{start:number;count:number}>();
 constructor(private readonly maximum=120,private readonly now=()=>Date.now()){}
 allow(key:string){const t=this.now(),entry=this.windows.get(key);if(!entry||t-entry.start>=1000){this.windows.set(key,{start:t,count:1});return true;}return ++entry.count<=this.maximum;}
 remove(key:string){this.windows.delete(key);}
}
