import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import {
  SKEE_BALL_BALLS,
  SKEE_BALL_ROLL_GAP_MS,
  type ServerMessage,
  type SkeeBallRollWire,
  type SkeeBallView,
} from '@protoimsg/shared';
import { useWebSocket } from '../../contexts/WebSocketContext';
import { ArcadeRaceWindow, type RaceCommand } from './ArcadeRaceWindow';
import { SkeeBallEngine } from './SkeeBallEngine';
import type { RaceEngineHooks } from './RaceEngine';

interface SkeeBallGameProps {
  /** Your DID. */
  did: string;
  onClose: () => void;
}

const pick = (msg: ServerMessage): SkeeBallView | null =>
  msg.type === 'skee_ball_state' ? msg.data : null;

const makeEngine = (canvas: HTMLCanvasElement, hooks: RaceEngineHooks<SkeeBallRollWire>) =>
  new SkeeBallEngine(canvas, hooks);

/**
 * The arcade's skee-ball lanes, up close: three lanes side by side, nine
 * balls each a round, everyone rolling at once — best score wins.
 */
export function SkeeBallGame({ did, onClose }: SkeeBallGameProps) {
  const { t } = useTranslation('common');
  const { send } = useWebSocket();
  const command = useCallback(
    (cmd: RaceCommand<SkeeBallRollWire>) => {
      if (cmd.action === 'throw') {
        send({ type: 'skee_ball', action: 'roll', round: cmd.round, roll: cmd.input });
      } else send({ type: 'skee_ball', action: cmd.action });
    },
    [send],
  );
  return (
    <ArcadeRaceWindow
      game="skeeBall"
      did={did}
      pick={pick}
      command={command}
      makeEngine={makeEngine}
      balls={SKEE_BALL_BALLS}
      gapMs={SKEE_BALL_ROLL_GAP_MS}
      aimLabels={[t('town.skeeBall.aimLeft'), t('town.skeeBall.aimRight')]}
      onClose={onClose}
    />
  );
}
