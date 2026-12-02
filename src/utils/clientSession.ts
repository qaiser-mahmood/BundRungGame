import type { GameType } from '../../shared/types';

export interface SavedSeat { token: string; playerName: string; gameType: GameType; pending?: boolean; }
type SeatStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
export function browserStorage(): SeatStorage | null { try { return window.localStorage; } catch { return null; } }
const key = (roomId: string) => `bund_rung_seat/v1/${encodeURIComponent(roomId)}`;

export function roomFromSearch(search: string): string {
  return new URLSearchParams(search).get('room')?.trim() || 'main_room';
}
export function readSeat(storage: SeatStorage | null, roomId: string): SavedSeat | null {
  try {
    const value = JSON.parse(storage?.getItem(key(roomId)) || 'null');
    if (!value || typeof value.token !== 'string' || !value.token || typeof value.playerName !== 'string' || !value.playerName.trim() || value.gameType !== 'BUND_RUNG' || value.pending !== undefined && typeof value.pending !== 'boolean') return null;
    return { token: value.token, playerName: value.playerName, gameType: value.gameType, ...(value.pending === true ? { pending: true } : {}) };
  } catch { return null; }
}
export function saveSeat(storage: SeatStorage | null, roomId: string, seat: SavedSeat): boolean {
  try { if (!storage) return false; storage.setItem(key(roomId), JSON.stringify(seat)); return true; } catch { return false; }
}
export function forgetSeat(storage: SeatStorage | null, roomId: string): void {
  try { storage?.removeItem(key(roomId)); } catch { /* Browser storage may be disabled. */ }
}
export function sessionExpired(error?: string): boolean { return error === 'Session expired. Join the room again.'; }
/** Persist this cryptographic credential before the first join so a lost ack can be replayed safely. */
export function createSeatToken(): string {
  const bytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export interface HandActionContext {
  isMyTurn: boolean;
  paused: boolean;
  selectingLead: boolean;
  legalCardIds: readonly string[];
}
/** Presentation and click handlers share this predicate; an unhighlighted card cannot emit a play. */
export function handAction(cardId: string, context: HandActionContext): 'select' | 'play' | null {
  if (!context.isMyTurn || context.paused) return null;
  if (context.selectingLead) return 'select';
  return context.legalCardIds.includes(cardId) ? 'play' : null;
}
