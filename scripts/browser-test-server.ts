/** Dedicated localhost browser-test fixture. These endpoints are never installed by server/server.ts. */
import { createHash } from 'node:crypto';
import { createGameServer } from '../server/server';
import { BundRungEngine } from '../server/engine/BundRungEngine';
import { setupGame } from './ai-benchmark';
import { advanceForced } from '../server/ai/planning/MonteCarloPlanner';

const game = createGameServer({ snapshotPath: null, bots: false, liveLearning: false, staticPath: 'dist', reconnectGraceMs: 30000 });
const dropJoinAck = new Set<string>(), droppedAcks = new Map<string, number>(), delayJoinAck = new Map<string, number>();
game.io.on('connection', socket => {
  socket.use((packet, next) => {
    const roomId = packet[1]?.roomId;
    if (packet[0] === 'joinLobby' && dropJoinAck.delete(roomId) && typeof packet.at(-1) === 'function') {
      packet[packet.length - 1] = () => {
        droppedAcks.set(roomId, (droppedAcks.get(roomId) || 0) + 1);
        setTimeout(() => socket.conn.close(), 20);
      };
    } else if (packet[0] === 'joinLobby' && delayJoinAck.has(roomId) && typeof packet.at(-1) === 'function') {
      const delay = delayJoinAck.get(roomId)!, acknowledge = packet.at(-1) as (...args: unknown[]) => void;
      delayJoinAck.delete(roomId);
      packet[packet.length - 1] = (...args: unknown[]) => { setTimeout(() => acknowledge(...args), delay); };
    }
    next();
  });
});
game.app.post('/api/__test/drop-join-ack', (req, res) => { dropJoinAck.add(req.body.roomId);res.json({ ok: true }); });
game.app.get('/api/__test/status', (req, res) => {
  const roomId = String(req.query.roomId), room = game.rooms.get(roomId);
  res.json({ players: room?.engine.getPlayers().length || 0, hostId: room?.hostPlayerId || null, droppedAcks: droppedAcks.get(roomId) || 0 });
});

function followSuitFixture() {
  for (let seed = 81000; seed < 81100; seed++) {
    const engine = setupGame(seed);
    for (let step = 0; step < 100 && engine.getPhase() === 'TRICK_PLAYING'; step++) {
      if (advanceForced(engine)) continue;
      const state = engine.getPublicState(), actor = state.currentTurnPlayerId!, own = engine.getPrivateState(actor), legal = engine.getLegalCardsForPlayer(actor);
      if (state.currentTrick.cards.length > 0 && own.myHand.some(card => !own.legalPlayableCardIds.includes(card.id)) && own.myHand.some(card => own.legalPlayableCardIds.includes(card.id))) return { engine, actor };
      engine.playCard(actor, legal[0].id);
    }
  }
  throw Error('No deterministic follow-suit fixture found');
}

game.app.post('/api/__test/seed', (req, res) => {
  const room = game.rooms.get(req.body.roomId);
  if (!room || !room.hostPlayerId || room.engine.getPlayers().length !== 4) { res.status(400).json({ error: 'Join and fill the test room first' }); return; }
  const hostId = room.hostPlayerId, existing = room.engine.getPlayers(), fixture = followSuitFixture(), snapshot = fixture.engine.exportSnapshot();
  const sourceIds = fixture.engine.getPlayers().map(player => player.id), otherTargets = existing.filter(player => player.id !== hostId).map(player => player.id);
  const mapping = new Map(sourceIds.map(id => [id, id === fixture.actor ? hostId : otherTargets.shift()!]));
  const remap = (value: unknown): unknown => {
    if (typeof value === 'string') return mapping.get(value) || value;
    if (Array.isArray(value)) return value.map(remap);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [mapping.get(key) || key, remap(item)]));
    return value;
  };
  const state = remap(snapshot.state) as { players: { id: string; name: string; isBot: boolean; isConnected: boolean }[] };
  for (const player of state.players) { player.name = existing.find(current => current.id === player.id)!.name; player.isBot = player.id !== hostId; player.isConnected = true; }
  room.engine = BundRungEngine.fromSnapshot({ ...snapshot, state, sha256: createHash('sha256').update(JSON.stringify(state)).digest('hex') });
  room.revision++;
  for (const [socketId, playerId] of Object.entries(room.socketMap)) game.io.to(socketId).emit('gameStateUpdated', { ...room.engine.getClientGameState(playerId), session: { roomId: room.id, hostPlayerId: hostId, revision: room.revision, reconnectGraceMs: 30000 } });
  const own = room.engine.getPrivateState(hostId);
  res.json({ actorId: hostId, handCount: own.myHand.length, legalCardId: own.myHand.find(card => own.legalPlayableCardIds.includes(card.id))!.id, illegalCardId: own.myHand.find(card => !own.legalPlayableCardIds.includes(card.id))!.id });
});
game.app.post('/api/__test/disconnect', (req, res) => {
  const room = game.rooms.get(req.body.roomId), socketId = room?.hostPlayerId ? room.playerSocketMap[room.hostPlayerId] : null;
  if (!socketId) { res.status(400).json({ error: 'No connected host' }); return; }
  if (Number.isFinite(req.body.delayAckMs) && req.body.delayAckMs > 0) delayJoinAck.set(room!.id, Math.min(5000, req.body.delayAckMs));
  res.json({ ok: true });
  setTimeout(() => game.io.sockets.sockets.get(socketId)?.conn.close(), 20);
});
game.server.listen(Number(process.env.BROWSER_TEST_PORT || 3015), '127.0.0.1');
const close = () => { void game.close().then(() => process.exit(0)); };
process.once('SIGINT', close);process.once('SIGTERM', close);
