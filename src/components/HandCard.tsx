import React from 'react';
import type { Card } from '../../shared/types';
import { handAction, type HandActionContext } from '../utils/clientSession';
import { PlayingCard } from './PlayingCard';

export function HandCard({ card, context, selected, onSelect, onPlay }: {
  card: Card; context: HandActionContext; selected: boolean;
  onSelect: (cardId: string) => void; onPlay: (cardId: string) => void;
}) {
  const action = handAction(card.id, context);
  return (
    <div data-testid={`hand-card-${card.id}`} className={`relative transition-all duration-200 hover:z-30 ${selected ? 'scale-105 -translate-y-1.5 sm:-translate-y-2 ring-2 ring-amber-400 rounded-md z-10 shadow-glow-gold' : action === 'select' ? 'hover:scale-105 hover:-translate-y-1' : ''}`}>
      <PlayingCard card={card} size="sm" interactive isPlayable={action !== null} isSelected={context.selectingLead ? selected : undefined}
        disabled={action === null} className={action === null ? 'opacity-60' : ''}
        onClick={action ? () => action === 'select' ? onSelect(card.id) : onPlay(card.id) : undefined} />
    </div>
  );
}
