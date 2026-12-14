import { useEffect, useRef } from 'react';
import { useStore } from 'zustand';
import { useTranslation } from 'react-i18next';
import {
  MATCH_POINTS,
  dominoMatch,
  elderStep,
  newMatch,
  nextRound,
  playerDraw,
  playerMove,
  setThinking,
} from '../../../game/features/dominoMatch';
import { legalMoves, placements, type Tile } from '../../../game/features/dominoes';
import { featureCommands } from '../../../game/features/featureStore';
import { gameCommands } from '../../../game/state/GameStore';
import { formatNumber } from '../../i18n';
import { DominoTile } from './DominoTile';
import './dominoes.css';
import { useReturnFocus } from '../../hooks/useReturnFocus';

/** Pause (ms) before each of the elder's actions, so the player can follow. */
const ELDER_DELAY_MS = 700;

function same(a: Tile, b: Tile): boolean {
  return a[0] === b[0] && a[1] === b[1];
}

/** Teahouse dominoes table (FEATURE_GAP #11): a friendly match against Mam Sabir, first to 30. No stakes. */
export function DominoTable() {
  useReturnFocus();
  const { t, i18n } = useTranslation('features');
  const lang = i18n.language;
  const m = useStore(dominoMatch);
  const lineRef = useRef<HTMLDivElement>(null);
  const reported = useRef(false);
  const { round, score } = m;

  // The elder's turn: one action per tick until it is the player's turn or the round ends.
  useEffect(() => {
    if (round.turn !== 1 || round.winner !== null) return;
    setThinking(true);
    const timer = window.setTimeout(() => {
      setThinking(false);
      elderStep();
    }, ELDER_DELAY_MS);
    return () => {
      window.clearTimeout(timer);
      setThinking(false);
    };
  }, [round]);

  useEffect(() => {
    if (m.matchWinner === null) reported.current = false;
    if (m.matchWinner === 0 && !reported.current) {
      reported.current = true;
      featureCommands.dominoesWon();
      gameCommands.uiSound('confirm');
    }
  }, [m.matchWinner]);

  useEffect(() => {
    const el = lineRef.current;
    if (el) el.scrollLeft = el.scrollWidth / 2 - el.clientWidth / 2;
  }, [round.line.length]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.code !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      featureCommands.setDominoesOpen(false);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  const myTurn = round.turn === 0 && round.winner === null && !m.thinking;
  const moves = myTurn ? legalMoves(round, 0) : [];
  const status =
    m.matchWinner !== null
      ? t(m.matchWinner === 0 ? 'dominoes.youWonMatch' : 'dominoes.elderWonMatch')
      : round.winner !== null
        ? t(round.winner === 0 ? 'dominoes.youWonRound' : 'dominoes.elderWonRound', {
            n: formatNumber(m.lastPoints, lang),
          })
        : myTurn
          ? t(
              moves.length > 0
                ? 'dominoes.yourTurn'
                : round.boneyard.length > 0
                  ? 'dominoes.mustDraw'
                  : 'dominoes.mustPass',
            )
          : t('dominoes.elderTurn');

  return (
    <div className="domino-scrim" data-testid="dominoes">
      <div className="domino-panel" role="dialog" aria-modal="true" aria-label={t('dominoes.title')}>
        <header className="domino-head">
          <h2>{t('dominoes.title')}</h2>
          <span className="domino-score" data-testid="domino-score">
            {t('dominoes.score', {
              you: formatNumber(score[0], lang),
              elder: formatNumber(score[1], lang),
              to: formatNumber(MATCH_POINTS, lang),
            })}
          </span>
          <button
            type="button"
            className="domino-close"
            data-testid="domino-close"
            onClick={() => featureCommands.setDominoesOpen(false)}
          >
            {t('dominoes.leave')}
          </button>
        </header>
        <div className="domino-elder">
          <span>{t('dominoes.elder')}</span>
          <span
            className="domino-backs"
            aria-label={t('dominoes.elderTiles', { n: formatNumber(round.hands[1].length, lang) })}
          >
            {round.hands[1].map((_, i) => (
              <i key={i} />
            ))}
          </span>
          <span className="domino-yard">
            {t('dominoes.boneyard', { n: formatNumber(round.boneyard.length, lang) })}
          </span>
        </div>
        <div className="domino-line" ref={lineRef} dir="ltr" data-testid="domino-line">
          {round.line.map((tile, i) => (
            <DominoTile key={`${i}-${tile[0]}${tile[1]}`} tile={tile} vertical={tile[0] === tile[1]} />
          ))}
        </div>
        <p className="domino-status" role="status" data-testid="domino-status">
          {status}
        </p>
        <div className="domino-hand" dir="ltr">
          {round.hands[0].map((tile) => {
            const ends = myTurn ? placements(round.line, tile) : [];
            const playable = ends.length > 0 && moves.some((mv) => same(mv.tile, tile));
            return (
              <div key={`${tile[0]}${tile[1]}`} className={`domino-slot${playable ? ' playable' : ''}`}>
                <DominoTile tile={tile} vertical />
                {playable &&
                  ends.map((end) => (
                    <button
                      key={end}
                      type="button"
                      className="domino-place"
                      data-testid={`domino-play-${tile[0]}${tile[1]}-${end}`}
                      aria-label={t(end === 'left' ? 'dominoes.playLeft' : 'dominoes.playRight')}
                      onClick={() => playerMove({ tile, end })}
                    >
                      {ends.length > 1 ? (end === 'left' ? '◀' : '▶') : '●'}
                    </button>
                  ))}
              </div>
            );
          })}
        </div>
        <footer className="domino-actions">
          {myTurn && moves.length === 0 && (
            <button type="button" data-testid="domino-draw" onClick={() => playerDraw()}>
              {t(round.boneyard.length > 0 ? 'dominoes.draw' : 'dominoes.pass')}
            </button>
          )}
          {round.winner !== null && m.matchWinner === null && (
            <button type="button" data-testid="domino-next" onClick={() => nextRound()}>
              {t('dominoes.nextRound')}
            </button>
          )}
          {m.matchWinner !== null && (
            <button type="button" data-testid="domino-again" onClick={() => newMatch(Date.now())}>
              {t('dominoes.again')}
            </button>
          )}
        </footer>
      </div>
    </div>
  );
}
