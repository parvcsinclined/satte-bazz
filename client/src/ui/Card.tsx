import { cardWords, rankLabel, suitOf, type Card } from '../../../shared/cards.ts';

export const SUITS = [
  'M12 2.500c3.200 4.200 8 6.600 8 11.200a4.400 4.400 0 0 1-6.900 3.600c.2 1.900.9 3.200 1.900 4.200H9c1-1 1.700-2.300 1.900-4.200A4.400 4.400 0 0 1 4 13.700C4 9.100 8.800 6.700 12 2.500Z',
  'M12 21C6.800 16.700 3 13.300 3 8.900A4.900 4.900 0 0 1 12 6.200 4.900 4.900 0 0 1 21 8.900C21 13.300 17.200 16.700 12 21Z',
  'M12 2.300 19.300 12 12 21.700 4.700 12Z',
  'M12 2.500a4.300 4.300 0 0 1 3.800 6.300 4.300 4.300 0 1 1-2.700 8.200c.2 2 .9 3.400 1.900 4.500H9c1-1.100 1.700-2.500 1.900-4.500a4.300 4.300 0 1 1-2.700-8.200A4.300 4.300 0 0 1 12 2.500Z',
];
export const Suit = ({ suit }: { suit: number }) => <svg viewBox="0 0 24 24" aria-hidden="true"><path d={SUITS[suit]} fill="currentColor" /></svg>;

/** One playing card. card -1 is face down. Its size comes from the CSS variable --w. */
export function PlayingCard({ card, down, className = '', style }: { card: Card; down?: boolean; className?: string; style?: React.CSSProperties }) {
  const back = down || card < 0, s = card >= 0 ? suitOf(card) : 0;
  return (
    <div className={`card ${back ? 'is-down' : ''} ${className}`} style={style} role="img" aria-label={back ? 'face-down card' : cardWords(card)}>
      <div className="card-in">
        <div className={`card-face s${s}`}>{card >= 0 && !back && <><b>{rankLabel(card)}</b><i><Suit suit={s} /></i><em><Suit suit={s} /></em></>}</div>
        <div className="card-back" />
      </div>
    </div>
  );
}
/** A card inside a line of text. */
export const Mini = ({ card, lit = true }: { card: Card; lit?: boolean }) => card < 0
  ? <span className="mini hid" aria-label="not shown" />
  : <span className={`mini s${suitOf(card)} ${lit ? '' : 'dim'}`} role="img" aria-label={cardWords(card)}>{rankLabel(card)}<Suit suit={suitOf(card)} /></span>;
