import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../../hooks/useAuth';
import { resolvePdsForDid } from '../../lib/resolve-pds';
import { API_URL } from '../../lib/config';
import { HopperGame } from './HopperGame';

// Lazy: Hurdles sits behind HURDLES_ENABLED. With the flag off its chunk is
// never fetched, so users can't hit stale-deploy preload errors for a game
// they can't reach.
const HurdlesGame = lazy(() => import('./HurdlesGame').then((m) => ({ default: m.HurdlesGame })));
import {
  LeaderboardCol,
  StatsCol,
  AttributionsCol,
  HURDLES_CREDITS,
  HOPPER_CREDITS,
  type LbEntry,
  type GameStats,
  EMPTY_STATS,
} from './GameLeaderboard';
import { GameSelect, type Difficulty, type GameId } from './GameSelect';
import type { CabinetLink } from './useCabinetStream';
import styles from './GamesPanel.module.css';

export type { Difficulty } from './GameSelect';
type ActiveGame = GameId | null;

interface GamesPanelProps {
  /**
   * Just this game, played at its cabinet in the town's arcade: it opens on
   * the game's difficulty screen, and finishing a run comes back to it.
   */
  cabinet?: GameId;
  /** At a cabinet: where each run goes as it's played, for the arcade's wall screen. */
  live?: CabinetLink;
}

export function GamesPanel({ cabinet, live }: GamesPanelProps = {}) {
  const { did, agent } = useAuth();
  const [activeGame, setActiveGame] = useState<ActiveGame>(null);
  const [difficulty, setDifficulty] = useState<Difficulty>('fast');
  const [mobilePage, setMobilePage] = useState(0); // 0=Game 1=Scores
  const [pickedGame, setPickedGame] = useState<GameId | null>(cabinet ?? null);
  const [leaderboards, setLeaderboards] = useState<{ fast: LbEntry[]; faster: LbEntry[] }>({
    fast: [],
    faster: [],
  });
  const [handleMap, setHandleMap] = useState<Record<string, string>>({});
  const [gameStats, setGameStats] = useState<{ fast: GameStats; faster: GameStats }>({
    fast: EMPTY_STATS,
    faster: EMPTY_STATS,
  });

  const { data: pds } = useQuery({
    queryKey: ['pds', did],
    enabled: !!did,
    staleTime: 60 * 60 * 1000,
    queryFn: () => resolvePdsForDid(did as string),
  });

  const fetchGameStats = useCallback(
    (game: NonNullable<ActiveGame>) => {
      if (!agent || !did) return;
      agent.com.atproto.repo
        .getRecord({ repo: did, collection: 'actor.rpg.stats', rkey: 'self' })
        .then((res) => {
          const gd = (res.data.value as Record<string, unknown> | undefined)?.[game] as
            | Record<string, unknown>
            | undefined;
          const fast = gd?.fast as GameStats | undefined;
          const faster = gd?.faster as GameStats | undefined;
          setGameStats({ fast: fast ?? EMPTY_STATS, faster: faster ?? EMPTY_STATS });
        })
        .catch(() => {
          setGameStats({ fast: EMPTY_STATS, faster: EMPTY_STATS });
        });
    },
    [agent, did],
  );

  // The game being played, or at a cabinet the one it plays (its scores show from the start).
  const shownGame = activeGame ?? cabinet ?? null;

  useEffect(() => {
    if (!shownGame) return;
    fetchGameStats(shownGame);
  }, [shownGame, fetchGameStats]);

  const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const fetchLeaderboards = useCallback((game: NonNullable<ActiveGame>) => {
    Promise.allSettled([
      fetch(`${API_URL}/api/games/leaderboard/${game}_fast`).then(
        (r) => r.json() as Promise<{ entries: LbEntry[] }>,
      ),
      fetch(`${API_URL}/api/games/leaderboard/${game}_faster`).then(
        (r) => r.json() as Promise<{ entries: LbEntry[] }>,
      ),
    ])
      .then(([fastRes, fasterRes]) => {
        setLeaderboards({
          fast: fastRes.status === 'fulfilled' ? fastRes.value.entries : [],
          faster: fasterRes.status === 'fulfilled' ? fasterRes.value.entries : [],
        });
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!shownGame) return;
    fetchLeaderboards(shownGame);
  }, [shownGame, fetchLeaderboards]);

  useEffect(() => {
    const allDids = [...new Set([...leaderboards.fast, ...leaderboards.faster].map((e) => e.did))];
    if (allDids.length === 0) return;
    const qs = allDids.map((d) => `actors=${d}`).join('&');
    fetch(`https://public.api.bsky.app/xrpc/app.bsky.actor.getProfiles?${qs}`)
      .then((r) => r.json())
      .then((data: { profiles?: { did: string; handle: string; displayName?: string }[] }) => {
        const map: Record<string, string> = {};
        for (const p of data.profiles ?? []) map[p.did] = p.displayName?.trim() || p.handle;
        setHandleMap(map);
      })
      .catch(() => {});
  }, [leaderboards]);

  useEffect(() => {
    setMobilePage(0);
  }, [activeGame]);

  const reset = () => {
    if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
    setActiveGame(null);
    setPickedGame(cabinet ?? null);
    // At a cabinet the scores stay up (and refresh: you may have just made them).
    if (cabinet) {
      fetchLeaderboards(cabinet);
      fetchGameStats(cabinet);
      return;
    }
    setLeaderboards({ fast: [], faster: [] });
    setHandleMap({});
    setGameStats({ fast: EMPTY_STATS, faster: EMPTY_STATS });
  };

  const launch = (game: NonNullable<ActiveGame>, diff: Difficulty) => {
    setDifficulty(diff);
    setActiveGame(game);
  };

  const handleScore = useCallback(
    (score: number, diff: Difficulty) => {
      if (!did || !activeGame) return;

      // Optimistically insert player's score into the played difficulty's leaderboard
      setLeaderboards((prev) => {
        const board = prev[diff];
        const alreadyOn = board.some((e) => e.did === did);
        const without = board.filter((e) => e.did !== did);
        const updated = [...without, { did, score }].sort((a, b) => b.score - a.score).slice(0, 5);
        // Only update if player makes/improves their spot on this board
        if (!alreadyOn && !updated.some((e) => e.did === did)) return prev;
        return { ...prev, [diff]: updated };
      });

      // Re-fetch leaderboards + stats after 3s to confirm server data
      if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
      refreshTimerRef.current = setTimeout(() => {
        fetchLeaderboards(activeGame);
        fetchGameStats(activeGame);
      }, 3000);
    },
    [did, activeGame, fetchLeaderboards, fetchGameStats],
  );

  /** Hurdles' leaderboards and your stats, in a row (above the game at a cabinet, no heading). */
  const hurdlesScores = (viewer: string) => (
    <div className={styles.lbBelow}>
      <div className={styles.lbRow}>
        <LeaderboardCol
          title="fast"
          entries={leaderboards.fast}
          viewerDid={viewer}
          handleMap={handleMap}
        />
        <LeaderboardCol
          title="faster"
          entries={leaderboards.faster}
          viewerDid={viewer}
          handleMap={handleMap}
        />
        <StatsCol stats={gameStats} />
      </div>
    </div>
  );

  const mobileNav = (
    <div className={styles.mobileNav}>
      <button className={styles.mobileBack} onClick={reset} type="button">
        ← back
      </button>
      <div className={styles.mobileNavPages}>
        <button
          className={styles.mobileNavArrow}
          onClick={() => {
            setMobilePage((p) => Math.max(0, p - 1));
          }}
          disabled={mobilePage === 0}
          type="button"
        >
          ◀
        </button>
        <span className={styles.mobileNavLabel}>{['Game', 'Scores'][mobilePage]}</span>
        <button
          className={styles.mobileNavArrow}
          onClick={() => {
            setMobilePage((p) => Math.min(1, p + 1));
          }}
          disabled={mobilePage === 1}
          type="button"
        >
          ▶
        </button>
      </div>
    </div>
  );

  if (activeGame && (!did || !pds)) {
    return (
      <div className={styles.panel}>
        <div className={styles.loading}>loading…</div>
      </div>
    );
  }

  // Playing Hurdles (on the games page, or at its cabinet): the scores
  // above, the game in the middle, the credits below.
  if (activeGame === 'hurdles' && did && pds) {
    const gamePage = !cabinet && mobilePage !== 0 ? styles.mobileHidden : '';
    const scoresPage = !cabinet && mobilePage !== 1 ? styles.mobileHidden : '';
    return (
      <div className={`${styles.panel} ${styles.gameActive} ${cabinet ? styles.inCabinet : ''}`}>
        {!cabinet && mobileNav}
        <div className={`${styles.gameCol} ${styles.centered}`}>
          {/* On a phone (the games page), the game and the scores take turns. */}
          <div className={scoresPage}>{hurdlesScores(did)}</div>
          <div className={`${styles.gameWrap} ${gamePage}`}>
            <Suspense fallback={<div className={styles.loading}>loading…</div>}>
              <HurdlesGame
                did={did}
                pds={pds}
                difficulty={difficulty}
                onClose={reset}
                onScore={handleScore}
                live={cabinet ? live : undefined}
              />
            </Suspense>
          </div>
          <div className={scoresPage}>
            <AttributionsCol items={HURDLES_CREDITS} />
          </div>
        </div>
      </div>
    );
  }

  if (activeGame === 'hopper' && did && pds) {
    return (
      <div className={`${styles.panel} ${styles.gameActive} ${cabinet ? styles.inCabinet : ''}`}>
        {mobileNav}
        <div className={styles.gameRow}>
          <div className={`${styles.lbSide} ${mobilePage !== 1 ? styles.mobileHidden : ''}`}>
            <AttributionsCol items={HOPPER_CREDITS} />
          </div>
          <div className={`${styles.gameWrap} ${mobilePage !== 0 ? styles.mobileHidden : ''}`}>
            <HopperGame
              did={did}
              pds={pds}
              difficulty={difficulty}
              onClose={reset}
              onScore={handleScore}
              live={cabinet ? live : undefined}
            />
          </div>
          <div className={`${styles.lbSide} ${mobilePage !== 1 ? styles.mobileHidden : ''}`}>
            <LeaderboardCol
              title="fast"
              entries={leaderboards.fast}
              viewerDid={did}
              handleMap={handleMap}
            />
            <LeaderboardCol
              title="faster"
              entries={leaderboards.faster}
              viewerDid={did}
              handleMap={handleMap}
            />
            <StatsCol stats={gameStats} />
          </div>
        </div>
      </div>
    );
  }

  // At the Hurdles cabinet, before a run: its wide screen, with the high
  // scores and credits below it (as when it's being played).
  if (cabinet === 'hurdles' && did) {
    return (
      <div className={`${styles.panel} ${styles.gameActive} ${styles.inCabinet}`}>
        <div className={`${styles.gameCol} ${styles.centered}`}>
          {hurdlesScores(did)}
          <div className={styles.gameWrap}>
            <GameSelect game={cabinet} onPick={setPickedGame} onLaunch={launch} only={cabinet} />
          </div>
          <AttributionsCol items={HURDLES_CREDITS} />
        </div>
      </div>
    );
  }

  // At the Hopper cabinet, before a run: its credits and its high scores
  // either side of the difficulty screen (as when it's being played).
  if (cabinet && did) {
    return (
      <div className={`${styles.panel} ${styles.gameActive} ${styles.inCabinet}`}>
        <div className={styles.gameRow}>
          <div className={styles.lbSide}>
            <AttributionsCol items={HOPPER_CREDITS} />
          </div>
          <div className={styles.gameWrap}>
            <GameSelect game={cabinet} onPick={setPickedGame} onLaunch={launch} only={cabinet} />
          </div>
          <div className={styles.lbSide}>
            <LeaderboardCol
              title="fast"
              entries={leaderboards.fast}
              viewerDid={did}
              handleMap={handleMap}
            />
            <LeaderboardCol
              title="faster"
              entries={leaderboards.faster}
              viewerDid={did}
              handleMap={handleMap}
            />
            <StatsCol stats={gameStats} />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={styles.panel}>
      {!cabinet && <h2 className={styles.heading}>Fun</h2>}
      <GameSelect game={pickedGame} onPick={setPickedGame} onLaunch={launch} only={cabinet} />
    </div>
  );
}
