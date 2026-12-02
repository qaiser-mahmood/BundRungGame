import {mkdirSync,readFileSync,writeFileSync,renameSync,existsSync,chmodSync,openSync,fsyncSync,closeSync,unlinkSync,statSync,lstatSync,realpathSync} from 'node:fs';
import {basename,dirname,resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
const maxSnapshotBytes = 64 * 1024 * 1024;
export interface SavedSession {hash:string;playerId:string;disconnectedUntil:number|null;}
export interface SavedRoom {id:string;hostPlayerId:string|null;revision:number;updatedAt:number;engine:unknown;sessions:SavedSession[];}
export interface RoomStoreData {schema:'bundrung-room-store/v1';rooms:SavedRoom[];}
/** Follow existing junctions/symlinks even when the eventual file or folder is new. */
export function physicalPath(input:string):string {
 let ancestor=resolve(input);const tail:string[]=[];
 for(;;){
  try {lstatSync(ancestor);break;}
  catch(error){
   if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;
   const parent=dirname(ancestor);if(parent===ancestor)throw error;
   tail.unshift(basename(ancestor));ancestor=parent;
  }
 }
 // A dangling link is deliberately rejected instead of being treated as a new path.
 const physical=realpathSync.native(ancestor);
 if(tail.length&&!statSync(physical).isDirectory())throw Error('Room snapshot parent is not a directory.');
 return resolve(physical,...tail);
}
/** Private referee state only. Never mount this folder in Express static routes. */
export class RoomStore {
 readonly path:string|null;
 constructor(path:string|null){this.path=path===null?null:physicalPath(path);}
 load():SavedRoom[]{
  if(!this.path||!existsSync(this.path))return [];
  if(statSync(this.path).size>maxSnapshotBytes)throw Error('Room snapshot store exceeds its size limit.');
  const data=JSON.parse(readFileSync(this.path,'utf8')) as RoomStoreData;
  if(data.schema!=='bundrung-room-store/v1'||!Array.isArray(data.rooms))throw Error('Unsupported room snapshot store.');
  return data.rooms;
 }
 save(rooms:SavedRoom[]):void {
  if(!this.path)return;
  mkdirSync(dirname(this.path),{recursive:true,mode:0o700});
  const temporary=`${this.path}.${randomUUID()}.tmp`,data:RoomStoreData={schema:'bundrung-room-store/v1',rooms};
  const serialized = JSON.stringify(data);
  if (Buffer.byteLength(serialized, 'utf8') > maxSnapshotBytes) throw Error('Room snapshot store exceeds its size limit.');
  let descriptor:number|undefined;
  try {
   descriptor=openSync(temporary,'wx',0o600);writeFileSync(descriptor,serialized);fsyncSync(descriptor);closeSync(descriptor);descriptor=undefined;
   renameSync(temporary,this.path);chmodSync(this.path,0o600);
  } catch(error){if(descriptor!==undefined)closeSync(descriptor);if(existsSync(temporary))unlinkSync(temporary);throw error;}
 }
}
