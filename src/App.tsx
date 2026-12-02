import React, { useEffect, useState, useRef, lazy, Suspense } from 'react';
import { io, Socket } from 'socket.io-client';
import {
  FullClientGameState,
  ClientToServerEvents,
  ServerToClientEvents,
  Suit,
  TeamId,
  OpenTrumpModifier,
  GameType,
  JoinLobbyResult,
} from '../shared/types';
import { WelcomePortal } from './components/WelcomePortal';
import { LobbyView } from './components/LobbyView';
import { TossModal } from './components/TossModal';
import { CutModal } from './components/CutModal';
import { BiddingModal } from './components/BiddingModal';
import { TableLayout } from './components/TableLayout';
import { useVoiceChat } from './hooks/useVoiceChat';
import { Mic, MicOff, Volume2, VolumeX } from 'lucide-react';
import { sound } from './utils/sound';
import { browserStorage, createSeatToken, forgetSeat, readSeat, roomFromSearch, saveSeat, sessionExpired, type SavedSeat } from './utils/clientSession';

const ScorecardModal = lazy(() => import('./components/ScorecardModal').then(module => ({ default: module.ScorecardModal })));
const GameOverModal = lazy(() => import('./components/GameOverModal').then(module => ({ default: module.GameOverModal })));
const TutorialModal = lazy(() => import('./components/TutorialModal').then(module => ({ default: module.TutorialModal })));

export const App: React.FC = () => {
  const [socket, setSocket] = useState<Socket<ServerToClientEvents, ClientToServerEvents> | null>(null);
  const [gameState, setGameState] = useState<FullClientGameState | null>(null);
  const [myPlayerId, setMyPlayerId] = useState<string>('');
  const [showWelcomePortal, setShowWelcomePortal] = useState<boolean>(true);
  const [showScorecardModal, setShowScorecardModal] = useState<boolean>(false);
  const [showTutorialModal, setShowTutorialModal] = useState<boolean>(false);
  const [notification, setNotification] = useState<{ message: string; type?: string } | null>(null);
  const [roomId] = useState(() => roomFromSearch(window.location.search));
  const [initialSeat] = useState(() => readSeat(browserStorage(), roomId));
  const activeSeat = useRef<SavedSeat | null>(initialSeat);
  const [connection, setConnection] = useState<'connecting' | 'connected' | 'reconnecting' | 'failed'>('connecting');
  const [connectionMessage, setConnectionMessage] = useState('Connecting to the table…');
  const [isJoining, setIsJoining] = useState(false);
  const [sessionReady, setSessionReady] = useState(false);
  const requestJoin = useRef<((name: string, gameType: GameType, token?: string) => void) | null>(null);

  const {
    isMicMuted,
    isTableDeafened,
    micAudioLevel,
    speakingPlayerIds,
    mutedPlayerIds,
    toggleMic,
    toggleDeafen,
    micPermissionDenied,
  } = useVoiceChat({
    socket,
    myPlayerId,
    players: gameState?.publicState?.players || [],
  });
  // Initialize Socket connection
  useEffect(() => {
    let active = true;
    let joining = false;
    let requestVersion = 0;
    let joinTimeout: ReturnType<typeof setTimeout> | null = null;
    const isLocalDevVite = typeof window !== 'undefined' && (window.location.port === '5173' || window.location.port === '3000');
    const serverUrl =
      (import.meta as any).env?.VITE_SERVER_URL ||
      (typeof window !== 'undefined'
        ? isLocalDevVite
          ? `${window.location.protocol}//${window.location.hostname}:3001`
          : window.location.origin
        : 'http://localhost:3001');

    const socketInstance: Socket<ServerToClientEvents, ClientToServerEvents> = io(serverUrl, {
      transports: ['websocket', 'polling'],
      reconnectionAttempts: 10,
      reconnectionDelay: 1000,
    });

    const join = (name: string, gameType: GameType, token?: string) => {
      if (!socketInstance.connected) { setNotification({ message: 'Reconnect before joining the table.', type: 'error' }); return; }
      if (joining) return;
      if (!token) {
        try {
          const proposed: SavedSeat = { token: createSeatToken(), playerName: name, gameType, pending: true };
          activeSeat.current = proposed;
          token = proposed.token;
          saveSeat(browserStorage(), roomId, proposed);
        } catch {
          setNotification({ message: 'Secure seat recovery is unavailable in this browser. Please use a current browser and try again.', type: 'error' });
          return;
        }
      }
      joining = true;
      const version = ++requestVersion;
      setIsJoining(true);
      setSessionReady(false);
      setNotification(null);
      const finish = (result?: JoinLobbyResult, timedOut = false) => {
        if (!active || version !== requestVersion) return;
        if (joinTimeout) clearTimeout(joinTimeout);
        joinTimeout = null;
        joining = false;
        setIsJoining(false);
        if (timedOut || !result?.ok || !result.sessionToken || !result.playerId) {
          if (!timedOut && token && sessionExpired(result?.error)) { forgetSeat(browserStorage(), roomId); activeSeat.current = null; }
          setNotification({ message: timedOut ? 'Could not confirm your seat. Reconnect and try again.' : result?.error || 'Could not join the table.', type: 'error' });
          setShowWelcomePortal(true);
          setMyPlayerId('');
          return;
        }
        const seat: SavedSeat = { token: result.sessionToken, playerName: name, gameType };
        activeSeat.current = seat;
        if (!saveSeat(browserStorage(), result.roomId || roomId, seat)) setNotification({ message: 'Joined. Browser storage is unavailable, so keep this tab open to retain your seat.', type: 'warning' });
        setMyPlayerId(result.playerId);
        setSessionReady(true);
        setShowWelcomePortal(false);
      };
      joinTimeout = setTimeout(() => finish(undefined, true), 10000);
      socketInstance.emit('joinLobby', { playerName: name, roomId, gameType, sessionToken: token, createSession: activeSeat.current?.pending === true }, result => finish(result));
    };
    requestJoin.current = join;
    socketInstance.on('connect', () => {
      setConnection('connected');
      setConnectionMessage('Connected to the table.');
      const seat = activeSeat.current;
      if (seat) join(seat.playerName, seat.gameType, seat.token);
    });
    socketInstance.on('disconnect', () => {
      joining = false;
      requestVersion++;
      if (joinTimeout) clearTimeout(joinTimeout);
      joinTimeout = null;
      setConnection('reconnecting');
      setConnectionMessage('Connection lost. Reconnecting to your table…');
      setSessionReady(false);
      setIsJoining(false);
    });
    socketInstance.on('connect_error', () => {
      setConnectionMessage('Unable to reach the server. Retrying…');
      setSessionReady(false);
    });
    const reconnectFailed = () => {
      if (!active) return;
      setConnection('failed');
      setConnectionMessage('Connection failed. Check your connection and retry.');
    };
    socketInstance.io.on('reconnect_failed', reconnectFailed);

    socketInstance.on('gameStateUpdated', (state: FullClientGameState) => {
      setGameState(state);
      setMyPlayerId(state.privateState.myPlayerId || '');
    });

    socketInstance.on('notification', (data) => {
      setNotification(data);
    });

    setSocket(socketInstance);

    return () => {
      active = false;
      if (joinTimeout) clearTimeout(joinTimeout);
      requestJoin.current = null;
      socketInstance.removeAllListeners();
      socketInstance.io.off('reconnect_failed', reconnectFailed);
      socketInstance.disconnect();
    };
  }, [roomId]);

  useEffect(() => {
    if (!notification || notification.type === 'error') return;
    const timer = setTimeout(() => setNotification(null), 6000);
    return () => clearTimeout(timer);
  }, [notification]);
  const retryConnection = () => { setConnection('connecting'); setConnectionMessage('Reconnecting to the table…'); socket?.disconnect().connect(); };
  const waitingPlayers = gameState?.publicState.players.filter(player => !player.isBot && !player.isConnected) || [];
  const notices = (
    <div data-table-notices className="fixed top-2 left-1/2 -translate-x-1/2 z-[100] flex w-[min(94vw,38rem)] flex-col gap-2">
      {(connection !== 'connected' || isJoining) && <div role="status" aria-live="polite" className="rounded-xl border border-amber-400 bg-slate-950 p-3 text-sm text-amber-200 shadow-xl flex items-center justify-between gap-3">
        <span>{isJoining ? 'Confirming your seat…' : connectionMessage}</span>
        {!isJoining && <button type="button" onClick={retryConnection} className="rounded bg-amber-400 px-3 py-1 font-bold text-slate-950">Retry</button>}
      </div>}
      {notification && <div role={notification.type === 'error' ? 'alert' : 'status'} className="rounded-xl border border-amber-400 bg-slate-950 p-3 text-sm text-white shadow-xl flex items-center justify-between gap-3">
        <span>{notification.message}</span><button type="button" onClick={() => setNotification(null)} aria-label="Dismiss notification" className="rounded bg-slate-700 px-2 py-1">×</button>
      </div>}
      {micPermissionDenied && <div role="alert" className="rounded-xl border border-red-400 bg-slate-950 p-3 text-sm text-red-200 shadow-xl">Microphone unavailable. Allow microphone access in your browser, then try Enable Microphone again. You can continue playing without voice.</div>}
      {connection === 'connected' && !showWelcomePortal && waitingPlayers.length > 0 && <div role="status" className="rounded-xl border border-amber-400 bg-slate-950 p-3 text-sm text-amber-200 shadow-xl">Waiting for {waitingPlayers.map(player => player.name).join(', ')} to reconnect. Their seats are held for up to {Math.round((gameState?.session?.reconnectGraceMs || 120000) / 1000)} seconds.</div>}
    </div>
  );

  if (!gameState || !socket) {
    return (
      <div className="h-full w-full flex items-center justify-center bg-slate-950 text-amber-300">
        {notices}
        <div className="flex flex-col items-center gap-3">
          <div className="w-8 h-8 border-4 border-amber-400 border-t-transparent rounded-full animate-spin" />
          <div role="status" className="font-cinzel text-lg tracking-wider">{connection === 'failed' ? 'Table unavailable' : 'Loading the table…'}</div>
        </div>
      </div>
    );
  }

  const { publicState, privateState } = gameState;
  const phase = publicState.phase;
  const canAct = connection === 'connected' && Boolean(socket.connected) && sessionReady && !isJoining && waitingPlayers.length === 0;

  const sendGame = (action: () => void) => {
    if (!socket.connected || !canAct) { setNotification({ message: 'Wait for the table connection before taking an action.', type: 'warning' }); return; }
    action();
  };

  // Handlers
  const handleWelcomeJoin = (name: string, gameType: GameType) => {
    requestJoin.current?.(name, gameType, activeSeat.current?.token);
  };

  const handleJoinLobby = (name: string) => {
    requestJoin.current?.(name, 'BUND_RUNG', activeSeat.current?.token);
  };

  const handleAddBots = () => {
    sendGame(() => socket.emit('addBot', {}));
  };

  const handleStartToss = () => {
    sendGame(() => socket.emit('drawTossCard', { cardIndex: 0 })); // Trigger toss phase
  };

  const handleDrawTossCard = (cardIndex: number) => {
    sendGame(() => socket.emit('drawTossCard', { cardIndex }));
  };

  const handleDealerShuffle = () => {
    sendGame(() => socket.emit('dealerShuffle'));
  };

  const handleDealerOfferCut = () => {
    sendGame(() => socket.emit('dealerOfferCut'));
  };

  const handlePerformCut = (cardIndex: number) => {
    sendGame(() => socket.emit('performCut', { cardIndex }));
  };

  const handleDealerDistribute5Cards = () => {
    sendGame(() => socket.emit('dealerDistribute5Cards'));
  };

  const handleSubmitBid = (
    action: 'SELECT_CARD_TRUMP' | 'BWINJI' | 'PASS',
    cardIdOrSuit?: string,
    suit?: Suit
  ) => {
    sendGame(() => socket.emit('submitBid', { action, cardId: cardIdOrSuit, suit }));
  };

  const handlePlayCard = (cardId: string) => {
    if (!canAct || !gameState.privateState.legalPlayableCardIds.includes(cardId)) return;
    sendGame(() => socket.emit('playCard', { cardId }));
  };

  const handleRematchSameRoster = () => {
    sendGame(() => socket.emit('startNewMatch'));
  };

  const activeDealer = publicState.players[publicState.dealerPlayerIndex];

  return (
    <div className="relative h-[100dvh] w-screen overflow-hidden bg-slate-950 text-slate-100 flex flex-col font-sans select-none">
      {notices}
      <fieldset disabled={!canAct} className="contents" onClickCapture={event => { if (!canAct) { event.preventDefault(); event.stopPropagation(); } }}>
      {/* Main Table Layout (Always in background / active during play) */}
      <TableLayout
        publicState={publicState}
        privateState={privateState}
        onPlayCard={handlePlayCard}
        onOpenScorecard={() => setShowScorecardModal(true)}
        onOpenTutorial={() => setShowTutorialModal(true)}
        onSelectOpenRungSuit={(suit) =>
          sendGame(() => socket.emit('selectOpenRungSuit', { suit }))
        }
        onDeclareOpenRung={(suit, cardId, isFaceDown) =>
          sendGame(() => socket.emit('declareOpenRung', { suit, cardId, isFaceDown }))
        }
        onDeclareBwinjiLead={(cardId, isFaceDown) =>
          sendGame(() => socket.emit('declareBwinjiLead', { cardId, isFaceDown }))
        }
        onToggleInspectPartnerCards={() =>
          sendGame(() => socket.emit('toggleInspectPartnerCards'))
        }
        onRespondToFaceDownRung={(willPlay) =>
          sendGame(() => socket.emit('respondToFaceDownRung', { willPlay }))
        }
        onRequestTrumpReveal={() => sendGame(() => socket.emit('requestTrumpReveal'))}
        onShowTrumpCard={() => sendGame(() => socket.emit('showTrumpCard'))}
        onResumeAfterTrumpReveal={() => sendGame(() => socket.emit('resumeAfterTrumpReveal'))}
        onToggleShowHand={() => sendGame(() => socket.emit('toggleShowHand'))}
        onVoteSurrender={() => sendGame(() => socket.emit('voteSurrender'))}
        onDistributeNextGame={() => sendGame(() => socket.emit('dealerDistributeNextGame'))}
        speakingPlayerIds={speakingPlayerIds}
        mutedPlayerIds={mutedPlayerIds}
        isMicMuted={isMicMuted}
        isTableDeafened={isTableDeafened}
        onToggleMic={toggleMic}
        onToggleDeafen={toggleDeafen}
      />
      </fieldset>

      {/* 0. Welcome & Game Selection Portal (Always available before joining or on Switch Game) */}
      {showWelcomePortal && (
        <WelcomePortal
          initialPlayerName={activeSeat.current?.playerName || ''}
          isJoining={isJoining}
          isMicMuted={isMicMuted}
          onToggleMic={toggleMic}
          onSelectGameAndJoin={handleWelcomeJoin}
          activePlayerCount={publicState?.players?.length || 0}
          micAudioLevel={micAudioLevel}
        />
      )}

      {/* 1. Lobby Waiting Screen (Section 2.1 & 2.2) */}
      {(phase === 'WAITING_FOR_PLAYERS' || phase === 'TEAM_FORMATION') && !showWelcomePortal && (
        <fieldset disabled={!canAct} className="contents">
        <LobbyView
          players={publicState.players}
          myPlayerId={myPlayerId}
          isHost={gameState.session?.hostPlayerId === myPlayerId}
          gameType={publicState.gameType || 'BUND_RUNG'}
          teamNames={publicState.teamNames}
          isPostKhoti={publicState.isPostKhoti}
          hasSwappedSeats={publicState.hasSwappedSeats}
          dealerPlayerIndex={publicState.dealerPlayerIndex}
          onJoinLobby={handleJoinLobby}
          onAddBots={handleAddBots}
          onStartToss={() => sendGame(() => socket.emit('startMatchToss'))}
          onSwapSeats={(player1Id, player2Id) =>
            sendGame(() => socket.emit('swapPlayerSeats', { player1Id, player2Id }))
          }
          onUpdateTeamName={(team, name) =>
            sendGame(() => socket.emit('updateTeamName', { team, name }))
          }
          onOpenTutorial={() => setShowTutorialModal(true)}
          onChangeGame={() => setShowWelcomePortal(true)}
          statusMessage={publicState.statusMessage}
          speakingPlayerIds={speakingPlayerIds}
          mutedPlayerIds={mutedPlayerIds}
          isMicMuted={isMicMuted}
          isTableDeafened={isTableDeafened}
          micAudioLevel={micAudioLevel}
          onToggleMic={toggleMic}
          onToggleDeafen={toggleDeafen}
        />
        </fieldset>
      )}

      {/* Floating Persistent Voice Controls during Toss, Cut, Bidding, Scorecard & Game Over Modals */}
      {!showWelcomePortal && (!canAct || phase !== 'TRICK_PLAYING' && phase !== 'WAITING_FOR_PLAYERS' && phase !== 'TEAM_FORMATION') && (
        <div data-table-utilities className="fixed top-3 right-3 z-[60] flex items-center gap-1.5 bg-slate-900/95 border border-amber-500/50 rounded-xl p-1 shadow-2xl backdrop-blur-md">
          <button
            onClick={() => {
              sound.playCardSlide();
              toggleMic();
            }}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer ${
              !isMicMuted
                ? 'bg-gradient-to-r from-emerald-600 to-teal-600 text-white shadow-[0_0_15px_rgba(16,185,129,0.7)] border border-emerald-400'
                : 'bg-slate-800 hover:bg-slate-700 text-slate-300'
            }`}
            title={isMicMuted ? 'Unmute Microphone' : 'Mute Microphone'}
          >
            {!isMicMuted ? <Mic className="w-3.5 h-3.5 text-emerald-200 animate-pulse" /> : <MicOff className="w-3.5 h-3.5 text-slate-400" />}
            <span>{!isMicMuted ? 'Mic On' : 'Mic Off'}</span>
          </button>

          <button
            onClick={() => {
              sound.playCardSlide();
              toggleDeafen();
            }}
            className={`p-1.5 rounded-lg transition-all cursor-pointer ${
              isTableDeafened
                ? 'bg-red-900/90 text-red-200 border border-red-500/60 shadow-md'
                : 'hover:bg-slate-800 text-slate-300'
            }`}
            title={isTableDeafened ? 'Table Audio Muted (Click to Unmute)' : 'Mute Table Audio'}
          >
            {isTableDeafened ? <VolumeX className="w-3.5 h-3.5 text-red-400" /> : <Volume2 className="w-3.5 h-3.5 text-slate-300" />}
          </button>

          {/* Live Speaking Indicator in Floating Bar */}
          {speakingPlayerIds.size > 0 && (
            <div className="flex items-center gap-1 px-2 py-0.5 bg-emerald-950/80 border border-emerald-500/60 rounded-lg text-[10px] font-bold text-emerald-300 animate-pulse">
              <Mic className="w-3 h-3 text-emerald-300 animate-bounce" />
              <span>
                {Array.from(speakingPlayerIds)
                  .map((id) => publicState.players.find((p) => p.id === id)?.name.split(' ')[0] || 'Player')
                  .join(', ')}
              </span>
            </div>
          )}
        </div>
      )}

      {/* 2. Initial Toss Modal (Section 3.1) */}
      <fieldset disabled={!canAct} className="contents">
      {(phase === 'INITIAL_TOSS' || phase === 'TOSS_TIE_BREAKER' || phase === 'TOSS_COMPLETE') && (
        <TossModal
          players={publicState.players}
          myPlayerId={myPlayerId}
          dealerPlayerIndex={publicState.dealerPlayerIndex}
          tossCardsRemaining={publicState.tossCardsRemaining}
          tossDraws={publicState.tossDraws}
          tossDrawHistory={publicState.tossDrawHistory}
          tossDrawnThisRound={publicState.tossDrawnThisRound}
          tossRound={publicState.tossRound}
          tiedPlayerIds={publicState.tiedPlayerIds}
          isTieBreaker={phase === 'TOSS_TIE_BREAKER'}
          isTossComplete={phase === 'TOSS_COMPLETE'}
          onDrawCard={handleDrawTossCard}
          onDistributeCards={() => sendGame(() => socket.emit('dealerDistributeCards'))}
          statusMessage={publicState.statusMessage}
        />
      )}

      {/* 3. Dealer Cut & Shuffle Modal (Section 4.1 & 4.2) */}
      {(phase === 'PRE_DEAL_SHUFFLE' || phase === 'PRE_DEAL_CUT') && (
        <CutModal
          players={publicState.players}
          dealerPlayerIndex={publicState.dealerPlayerIndex}
          cutOfferPlayerId={publicState.cutOfferPlayerId}
          myPlayerId={myPlayerId}
          isCutPhase={phase === 'PRE_DEAL_CUT'}
          cutDone={publicState.cutDone}
          shuffleCount={publicState.shuffleCount}
          onShuffle={handleDealerShuffle}
          onOfferCut={handleDealerOfferCut}
          onPerformCut={handlePerformCut}
          onDistribute5Cards={handleDealerDistribute5Cards}
          statusMessage={publicState.statusMessage}
        />
      )}

      {/* 4. Bidding Modal (Section 5.1 & 5.2) */}
      {phase === 'BIDDING_PHASE' && (
        <BiddingModal
          myPlayerId={myPlayerId}
          biddingTurnPlayerId={publicState.biddingTurnPlayerId}
          biddingPassCount={publicState.biddingPassCount}
          biddingStatus={publicState.biddingStatus}
          my5Cards={privateState.myHand}
          players={publicState.players}
          trumpMode={publicState.trumpMode}
          trumpCallerPlayerId={publicState.trumpCallerPlayerId}
          onSubmitBid={handleSubmitBid}
          statusMessage={publicState.statusMessage}
        />
      )}
      </fieldset>

      {/* 5. Scorecard Modal (Section 6.1 & 6.2) */}
      <Suspense fallback={<div role="status" className="fixed inset-x-0 top-20 z-[90] text-center text-amber-200">Loading panel…</div>}>
      {showScorecardModal && activeDealer && (
        <ScorecardModal
          scorecard={publicState.scorecard}
          activeDealerName={activeDealer.name}
          activeDealerTeam={activeDealer.team}
          teamNames={publicState.teamNames}
          onClose={() => setShowScorecardModal(false)}
        />
      )}

      {/* 6. Match Over / KHOTI Modal (Section 7) */}
      {publicState.isMatchOver && (
        <GameOverModal
          losingTeamKhoti={publicState.losingTeamKhoti}
          matchWinnerTeam={publicState.matchWinnerTeam}
          score={publicState.scorecard.dealerScore}
          teamNames={publicState.teamNames}
          onRematchSameRoster={handleRematchSameRoster}
          canRematch={canAct && gameState.session?.hostPlayerId === myPlayerId}
        />
      )}

      {/* 7. Interactive Game & UI Tutorial Modal */}
      {showTutorialModal && <TutorialModal
        isOpen={showTutorialModal}
        onClose={() => setShowTutorialModal(false)}
      />}
      </Suspense>
    </div>
  );
};
export default App;
