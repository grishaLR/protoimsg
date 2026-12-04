import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import {
  BASKETBALL_HOT_MS,
  BASKETBALL_SHOT_GAP_MS,
  type BasketballShotWire,
  type BasketballView,
  type ServerMessage,
} from '@protoimsg/shared';
import { useWebSocket } from '../../contexts/WebSocketContext';
import { ArcadeRaceWindow, type RaceCommand } from './ArcadeRaceWindow';
import { BasketballEngine } from './BasketballEngine';
import type { RaceEngineHooks } from './RaceEngine';

interface BasketballGameProps {
  /** Your DID. */
  did: string;
  onClose: () => void;
}

const pick = (msg: ServerMessage): BasketballView | null =>
  msg.type === 'basketball_state' ? msg.data : null;

const makeEngine = (canvas: HTMLCanvasElement, hooks: RaceEngineHooks<BasketballShotWire>) =>
  new BasketballEngine(canvas, hooks);

/**
 * The arcade's basketball hoops, up close: three hoops side by side, a
 * shootout against the clock for everyone at once — most points wins.
 */
export function BasketballGame({ did, onClose }: BasketballGameProps) {
  const { t } = useTranslation('common');
  const { send } = useWebSocket();
  const command = useCallback(
    (cmd: RaceCommand<BasketballShotWire>) => {
      if (cmd.action === 'throw') {
        send({ type: 'basketball', action: 'shot', round: cmd.round, shot: cmd.input });
      } else send({ type: 'basketball', action: cmd.action });
    },
    [send],
  );
  const aimText = useCallback((angle: number) => t('town.basketball.angle', { n: angle }), [t]);
  return (
    <ArcadeRaceWindow
      game="basketball"
      did={did}
      pick={pick}
      command={command}
      makeEngine={makeEngine}
      balls={null}
      gapMs={BASKETBALL_SHOT_GAP_MS}
      hotMs={BASKETBALL_HOT_MS}
      aimLabels={[t('town.basketball.flatter'), t('town.basketball.steeper')]}
      aimText={aimText}
      onClose={onClose}
    />
  );
}
