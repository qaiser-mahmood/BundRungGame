import React, { useState, useRef } from 'react';
import { useDialogFocus } from '../hooks/useDialogFocus';
import { motion, AnimatePresence } from 'framer-motion';
import { Player } from '../../shared/types';
import { PlayingCard } from './PlayingCard';
import { Scissors, Shuffle, CheckCircle, Hand, Layers, RefreshCw } from 'lucide-react';
import { sound } from '../utils/sound';

interface CutModalProps {
  players: Player[];
  dealerPlayerIndex: number;
  cutOfferPlayerId: string | null;
  myPlayerId: string;
  isCutPhase: boolean;
  cutDone: boolean;
  shuffleCount?: number;
  onShuffle: () => void;
  onOfferCut: () => void;
  onPerformCut: (cardIndex: number) => void;
  onDistribute5Cards: () => void;
  statusMessage: string;
}

export const CutModal: React.FC<CutModalProps> = ({
  players,
  dealerPlayerIndex,
  cutOfferPlayerId,
  myPlayerId,
  isCutPhase,
  cutDone,
  shuffleCount = 0,
  onShuffle,
  onOfferCut,
  onPerformCut,
  onDistribute5Cards,
  statusMessage,
}) => {
  const dialogRef = useRef<HTMLDivElement>(null);
  useDialogFocus(dialogRef, true);

  const [selectedCutIndex, setSelectedCutIndex] = useState<number | null>(null);
  const [isSwapping, setIsSwapping] = useState(false);

  const dealer = players[dealerPlayerIndex];
  const isDealer = dealer && dealer.id === myPlayerId;
  const isCutPlayer = cutOfferPlayerId === myPlayerId;
  const cutPlayer = players.find((p) => p.id === cutOfferPlayerId);

  const shufflePercent = Math.min(100, shuffleCount * 20);

  const handleCardClick = (idx: number) => {
    if (!isCutPlayer || isSwapping) return;
    setSelectedCutIndex(idx);
    setIsSwapping(true);
    sound.playCardSlide();

    // Trigger animated cut and lock
    setTimeout(() => {
      onPerformCut(idx);
      setIsSwapping(false);
      setSelectedCutIndex(null);
    }, 600);
  };

  return (
    <div ref={dialogRef} role="dialog" aria-modal="true" aria-label="Shuffle and cut the deck" tabIndex={-1} className="fixed inset-0 z-40 flex items-center justify-center p-2 sm:p-4 bg-black/35 pointer-events-auto overflow-y-auto">
      <motion.div
        initial={{ opacity: 0, scale: 0.95, y: 10 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        className="w-full max-w-xl bg-gradient-to-b from-slate-900/95 via-slate-900/95 to-felt-dark/95 border-2 border-amber-500/50 rounded-2xl p-4 sm:p-6 shadow-2xl text-center relative overflow-hidden backdrop-blur-md my-auto"
      >
        {/* Header */}
        <div className="inline-flex items-center gap-1.5 px-3 py-0.5 bg-amber-500/10 border border-amber-500/30 rounded-full mb-2">
          <Scissors className="w-3.5 h-3.5 text-amber-400" />
          <span className="text-[10px] sm:text-xs font-bold text-amber-300 uppercase tracking-wider">
            Deck Cut & Shuffle
          </span>
        </div>

        <h3 className="text-xl sm:text-2xl font-cinzel font-black gold-gradient-text mb-1">
          {isCutPhase
            ? 'CUT THE DECK'
            : cutDone
            ? 'DECK CUT COMPLETE'
            : 'DEALER PRE-DEAL'}
        </h3>
        <p className="text-xs sm:text-sm text-slate-300 mb-3">
          {statusMessage}
        </p>

        {/* Dealer Pre-Deal & Post-Cut Controls */}
        {!isCutPhase && (
          <div className="flex flex-col items-center gap-3 py-2">
            <div className="flex -space-x-3 justify-center mb-1">
              {[0, 1, 2, 3].map((i) => (
                <PlayingCard key={i} faceDown size="sm" />
              ))}
            </div>

            {/* Post-Cut State: Shuffle Disabled, Distribute 5 Cards Active */}
            {cutDone ? (
              isDealer ? (
                <div className="flex flex-col items-center gap-3 mt-1">
                  <div className="text-[11px] text-emerald-400 font-bold">
                    ✓ Deck has been cut and locked. Shuffling is now disabled.
                  </div>

                  <div className="flex flex-col sm:flex-row items-center gap-2.5">
                    <button
                      disabled
                      className="px-4 py-2 bg-slate-900 text-slate-600 font-semibold rounded-xl text-xs sm:text-sm border border-slate-800 flex items-center justify-center gap-2 cursor-not-allowed opacity-50"
                      title="Deck is cut and locked. Cannot shuffle."
                    >
                      <Shuffle className="w-4 h-4" /> Shuffle Disabled
                    </button>

                    <button
                      onClick={() => {
                        sound.playCardSlide();
                        onDistribute5Cards();
                      }}
                      className="px-6 py-2.5 bg-gradient-to-r from-amber-400 via-yellow-500 to-amber-600 hover:from-amber-300 text-slate-950 font-cinzel font-black rounded-xl text-xs sm:text-sm shadow-glow-gold flex items-center justify-center gap-2 transition cursor-pointer animate-pulse"
                    >
                      <Layers className="w-4 h-4" /> Distribute 5 Cards
                    </button>
                  </div>
                </div>
              ) : (
                <div className="text-xs text-amber-300/90 bg-slate-800/60 px-4 py-2 rounded-lg border border-slate-700 flex items-center gap-2">
                  <RefreshCw className="w-3.5 h-3.5 animate-spin text-amber-400" />
                  <span>Waiting for Dealer (<strong>{dealer?.name}</strong>) to distribute 5 cards...</span>
                </div>
              )
            ) : (
              /* Pre-Cut State: Dealer can Shuffle or Offer Cut */
              isDealer ? (
                <div className="flex flex-col items-center gap-2.5 mt-1">
                  <div className="text-[11px] text-slate-400 text-center">
                    Tip: More clicks perform more thorough shuffling.
                  </div>

                  <div className="flex flex-col sm:flex-row gap-2.5">
                    <button
                      onClick={() => {
                        sound.playShuffle();
                        onShuffle();
                      }}
                      className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-amber-300 font-semibold rounded-xl text-xs sm:text-sm border border-amber-500/30 flex items-center justify-center gap-2 transition cursor-pointer active:scale-95 shadow-md"
                    >
                      <Shuffle className="w-4 h-4 text-amber-400" />
                      <span>{shuffleCount === 0 ? 'Shuffle Deck' : 'Shuffle Again'}</span>
                    </button>

                    <button
                      onClick={() => {
                        sound.playCardSlide();
                        onOfferCut();
                      }}
                      className="px-5 py-2 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 text-slate-950 font-bold rounded-xl text-xs sm:text-sm shadow-glow-gold flex items-center justify-center gap-2 transition cursor-pointer"
                    >
                      <Hand className="w-4 h-4" /> Offer Cut to {players[(dealerPlayerIndex + 1) % 4]?.name}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="text-xs text-amber-300/80 bg-slate-800/60 px-4 py-2 rounded-lg border border-slate-700 flex items-center gap-2">
                  <RefreshCw className="w-3.5 h-3.5 animate-spin text-amber-400" />
                  <span>Waiting for Dealer (<strong>{dealer?.name}</strong>) to shuffle / offer cut...</span>
                </div>
              )
            )}
          </div>
        )}

        {/* Interactive Deck Cut Pile (Section 4.2) */}
        {isCutPhase && (
          <div className="py-2">
            <div className="text-xs font-semibold text-amber-300 mb-3">
              {isCutPlayer ? (
                <span className="text-amber-400 animate-pulse">
                  👉 Click any card in the deck pile below to cut & swap:
                </span>
              ) : (
                `Waiting for ${cutPlayer?.name} to cut the deck...`
              )}
            </div>

            <div className="relative h-28 flex items-center justify-center my-4">
              <div className="flex -space-x-8 sm:-space-x-10 justify-center">
                {Array.from({ length: 18 }).map((_, idx) => {
                  const cardActualIndex = Math.floor((idx / 18) * 52);
                  const isCutPoint = selectedCutIndex === cardActualIndex;

                  return (
                    <motion.button
                      key={idx}
                      type="button"
                      disabled={!isCutPlayer || isSwapping}
                      aria-label={`Cut deck at card ${cardActualIndex + 1}`}
                      whileHover={isCutPlayer && !isSwapping ? { y: -16, scale: 1.15 } : {}}
                      onClick={() => handleCardClick(cardActualIndex)}
                      className={`relative ${isCutPlayer ? 'cursor-pointer' : 'cursor-not-allowed'}`}
                    >
                      <PlayingCard
                        faceDown
                        size="md"
                        className={isCutPoint ? 'ring-4 ring-emerald-400 -translate-y-4' : ''}
                      />
                    </motion.button>
                  );
                })}
              </div>
            </div>

            {isSwapping && (
              <div className="text-xs font-bold text-emerald-400 animate-pulse flex items-center justify-center gap-1.5 mt-2">
                <CheckCircle className="w-4 h-4" /> Splitting and swapping Top & Bottom piles...
              </div>
            )}
          </div>
        )}
      </motion.div>
    </div>
  );
};
