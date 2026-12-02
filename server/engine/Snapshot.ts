/** Internal persistence encoding. Never use these records as client game state. */
type Encoded = null | boolean | number | string | Encoded[] | {[key:string]:Encoded};
const forbidden=new Set(['__proto__','prototype','constructor']);
export function encodeSnapshot(value:unknown):Encoded {
 if(value===undefined)return {$engineType:'undefined'};
 if(value===null||typeof value==='boolean'||typeof value==='string')return value;
 if(typeof value==='number'){if(!Number.isFinite(value))throw Error('INVALID_SNAPSHOT_NUMBER');return value;}
 if(value instanceof Map)return {$engineType:'map',entries:[...value].map(([k,v])=>[encodeSnapshot(k),encodeSnapshot(v)])};
 if(value instanceof Set)return {$engineType:'set',entries:[...value].map(encodeSnapshot)};
 if(Array.isArray(value))return value.map(encodeSnapshot);
 if(typeof value!=='object')throw Error('INVALID_SNAPSHOT_VALUE');
 return Object.fromEntries(Object.entries(value).map(([key,v])=>{if(forbidden.has(key))throw Error('INVALID_SNAPSHOT_KEY');return [key,encodeSnapshot(v)];}));
}
export function decodeSnapshot(value:Encoded):unknown {
 if(value===null||typeof value!=='object')return value;
 if(Array.isArray(value))return value.map(decodeSnapshot);
 if(value.$engineType==='undefined')return undefined;
 if(value.$engineType==='map'){if(!Array.isArray(value.entries))throw Error('INVALID_SNAPSHOT_MAP');return new Map(value.entries.map(e=>{if(!Array.isArray(e)||e.length!==2)throw Error('INVALID_SNAPSHOT_MAP');return [decodeSnapshot(e[0]),decodeSnapshot(e[1])];}));}
 if(value.$engineType==='set'){if(!Array.isArray(value.entries))throw Error('INVALID_SNAPSHOT_SET');return new Set(value.entries.map(decodeSnapshot));}
 return Object.fromEntries(Object.entries(value).map(([key,v])=>{if(forbidden.has(key))throw Error('INVALID_SNAPSHOT_KEY');return [key,decodeSnapshot(v)];}));
}
/** Restore only predeclared instance fields and retain Deck/Toss/Scoring prototypes. */
export function restoreSnapshotFields(target:object,source:unknown):void {
 if(!source||typeof source!=='object'||Array.isArray(source))throw Error('INVALID_SNAPSHOT_FIELDS');
 const state=source as Record<string,unknown>,fields=Object.keys(target);
 if(fields.length!==Object.keys(state).length||fields.some(k=>!Object.hasOwn(state,k)))throw Error('INVALID_SNAPSHOT_FIELDS');
 for(const key of fields){
  const old=(target as Record<string,unknown>)[key],value=state[key];
  if(old&&typeof old==='object'&&!Array.isArray(old)&&!(old instanceof Set)&&!(old instanceof Map)&&Object.getPrototypeOf(old)!==Object.prototype){restoreSnapshotFields(old,value);}
  else (target as Record<string,unknown>)[key]=value;
 }
}
