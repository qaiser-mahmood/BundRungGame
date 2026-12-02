import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createSeatToken, forgetSeat, handAction, readSeat, roomFromSearch, saveSeat, sessionExpired } from '../src/utils/clientSession';
import { PlayingCard } from '../src/components/PlayingCard';
import { HandCard } from '../src/components/HandCard';
import type { Card } from '../shared/types';

const ace: Card = { id: 'H_A', suit: 'HEARTS', rank: 'A', playValue: 14, tossValue: 1 };
const context = { isMyTurn: true, paused: false, selectingLead: false, legalCardIds: ['H_2'] };

describe('client seat recovery and legal action boundary', () => {
  it('isolates opaque saved tokens by room and tolerates disabled or corrupt browser storage', () => {
    const values = new Map<string, string>();
    const storage = { getItem: (key: string) => values.get(key) || null, setItem: (key: string, value: string) => { values.set(key, value); }, removeItem: (key: string) => { values.delete(key); } };
    const seat = { token: 'opaque-server-issued-token', playerName: 'Player', gameType: 'BUND_RUNG' as const };
    expect(saveSeat(storage, 'friends', seat)).toBe(true);
    expect(readSeat(storage, 'friends')).toEqual(seat);
    const pending = { ...seat, token: createSeatToken(), pending: true };
    expect(pending.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(createSeatToken()).not.toBe(pending.token);
    saveSeat(storage, 'pending-room', pending);
    expect(readSeat(storage, 'pending-room')).toEqual(pending);
    saveSeat(storage, 'pending-room', { ...pending, pending: false });
    expect(readSeat(storage, 'pending-room')?.pending).toBeUndefined();
    expect(readSeat(storage, 'another-room')).toBeNull();
    expect(roomFromSearch('?room=friends')).toBe('friends');
    expect(roomFromSearch('')).toBe('main_room');
    const blocked = { getItem: () => { throw Error('blocked'); }, setItem: () => { throw Error('blocked'); }, removeItem: () => { throw Error('blocked'); } };
    expect(readSeat(blocked, 'friends')).toBeNull();
    expect(saveSeat(blocked, 'friends', seat)).toBe(false);
    expect(() => forgetSeat(blocked, 'friends')).not.toThrow();
    values.set([...values.keys()][0], '{broken');
    expect(readSeat(storage, 'friends')).toBeNull();
    expect(sessionExpired('Session expired. Join the room again.')).toBe(true);
    expect(sessionExpired('This seat is already connected in another window.')).toBe(false);
    expect(sessionExpired('Too many room joins. Please try again shortly.')).toBe(false);
    expect(sessionExpired()).toBe(false);
    saveSeat(storage, 'friends', seat);forgetSeat(storage, 'friends');
    expect(readSeat(storage, 'friends')).toBeNull();
  });
  it('rejects unavailable cards, other turns and paused phases while preserving explicit lead selection', () => {
    expect(handAction('H_A', context)).toBeNull();
    expect(handAction('H_2', context)).toBe('play');
    expect(handAction('H_2', { ...context, isMyTurn: false })).toBeNull();
    expect(handAction('H_2', { ...context, paused: true })).toBeNull();
    expect(handAction('H_A', { ...context, selectingLead: true })).toBe('select');
    expect(handAction('H_A', { ...context, selectingLead: true, paused: true })).toBeNull();
  });
  it('renders interactive cards as safe named buttons and never labels concealed cards with their identity', () => {
    const button = renderToStaticMarkup(createElement(PlayingCard, { card: ace, onClick: () => {} }));
    expect(button).toContain('<button');expect(button).toContain('type="button"');expect(button).toContain('aria-label="A of hearts"');
    expect(button).not.toContain('aria-pressed');
    const hidden = renderToStaticMarkup(createElement(PlayingCard, { card: ace, faceDown: true, onClick: () => {} }));
    expect(hidden).toContain('aria-label="Face-down card"');expect(hidden).not.toContain('hearts');
    const display = renderToStaticMarkup(createElement(PlayingCard, { card: ace }));
    expect(display).toContain('<div');expect(display).not.toContain('<button');
  });
  it('uses disabled native controls for illegal hand cards and enables only legal actions', () => {
    const illegal = renderToStaticMarkup(createElement(HandCard, { card: ace, context, selected: false, onSelect: () => {}, onPlay: () => {} }));
    expect(illegal).toContain('<button');expect(illegal).toContain('disabled=""');
    const legal = renderToStaticMarkup(createElement(HandCard, { card: ace, context: { ...context, legalCardIds: ['H_A'] }, selected: false, onSelect: () => {}, onPlay: () => {} }));
    expect(legal).not.toContain('disabled=""');
  });
});
