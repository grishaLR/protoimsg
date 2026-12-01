import { useEffect, useRef, useState } from 'react';
import { currentSpriteUrl, normalizedSpriteUrl } from '../../lib/actor-sprite';
import { GAME_MASTER_DID } from '../../lib/config';
import styles from './PoolGame.module.css';

/** rpg.actor sheets: 48×48 frames, three across (a walk), facing down in row 0. */
const FRAME = 48;
const COLS = 3;
const STEP_MS = 160;

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      resolve(img);
    };
    img.onerror = () => {
      reject(new Error(`failed to load ${src}`));
    };
    img.src = src;
  });
}

/** One sheet per DID per page: the same players come and go from the table. */
const sheets = new Map<string, Promise<HTMLImageElement | null>>();

function sheetFor(did: string | null): Promise<HTMLImageElement | null> {
  const key = did ?? GAME_MASTER_DID;
  let sheet = sheets.get(key);
  if (!sheet) {
    sheet = (async () => {
      try {
        return await loadImage(await currentSpriteUrl(key));
      } catch {
        // No sprite (or it won't load): the town guide stands in, as in town.
        return loadImage(normalizedSpriteUrl(GAME_MASTER_DID)).catch(() => null);
      }
    })();
    sheets.set(key, sheet);
  }
  return sheet;
}

interface PoolSpriteProps {
  /** Whose sprite; null for "someone" (shown as the town guide). */
  did: string | null;
  /** Their shot: they walk on the spot. */
  active: boolean;
}

/** A player's rpg.actor sprite, facing you — walking on the spot while it's their shot. */
export function PoolSprite({ did, active }: PoolSpriteProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [img, setImg] = useState<HTMLImageElement | null>(null);

  useEffect(() => {
    let live = true;
    void sheetFor(did).then((sheet) => {
      if (live) setImg(sheet);
    });
    return () => {
      live = false;
    };
  }, [did]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const draw = (frame: number) => {
      ctx.clearRect(0, 0, FRAME, FRAME);
      if (!img) return;
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(img, frame * FRAME, 0, FRAME, FRAME, 0, 0, FRAME, FRAME);
    };
    draw(0);
    if (!active || !img) return;
    let frame = 0;
    const id = setInterval(() => {
      frame = (frame + 1) % COLS;
      draw(frame);
    }, STEP_MS);
    return () => {
      clearInterval(id);
    };
  }, [img, active]);

  return (
    <canvas
      ref={canvasRef}
      className={styles.sprite}
      width={FRAME}
      height={FRAME}
      aria-hidden="true"
    />
  );
}
