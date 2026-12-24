import { TURN_TIME_SECONDS } from './constants';
import type {
  AIDifficulty,
  Ball,
  BallGroup,
  CueSkinId,
  GameMode,
  GameState,
  ShotEvents,
  TableModelId,
} from './types';

export function getBallGroup(ballId: number): BallGroup | null {
  if (ballId >= 1 && ballId <= 7) return 'solids';
  if (ballId >= 9 && ballId <= 15) return 'stripes';
  return null;
}

export function getGroupLabel(group: BallGroup | null): string {
  if (group === 'solids') return 'Bi Trơn (1–7)';
  if (group === 'stripes') return 'Bi Sọc (9–15)';
  return 'Bàn mở';
}

export function getRemainingGroupCount(balls: Ball[], group: BallGroup): number {
  let count = 0;
  for (const ball of balls) {
    if (ball.pocketed) continue;
    if (getBallGroup(ball.id) === group) {
      count += 1;
    }
  }
  return count;
}

export function getRemainingGroupBalls(balls: Ball[], group: BallGroup): Ball[] {
  return balls
    .filter((b) => !b.pocketed && getBallGroup(b.id) === group)
    .sort((a, b) => a.id - b.id);
}

export function isLegalTargetBall(
  state: GameState,
  balls: Ball[],
  candidateBallId: number
): boolean {
  if (candidateBallId === 0) return false;
  if (state.isBreakShot) {
    return candidateBallId >= 1 && candidateBallId <= 15;
  }
  if (state.tableOpen) {
    return candidateBallId >= 1 && candidateBallId <= 15 && candidateBallId !== 8;
  }

  const group = state.players[state.currentPlayer].group;
  if (!group) {
    return candidateBallId !== 8;
  }

  const remaining = getRemainingGroupCount(balls, group);
  if (remaining > 0) {
    return getBallGroup(candidateBallId) === group;
  }

  return candidateBallId === 8;
}

export function isPlayerOnEightBall(
  state: GameState,
  balls: Ball[],
  player: 1 | 2 = state.currentPlayer
): boolean {
  if (state.tableOpen) return false;
  const group = state.players[player].group;
  if (!group) return false;
  return getRemainingGroupCount(balls, group) === 0;
}

export interface InitialGameOptions {
  callPocket8?: boolean;
  p1Name?: string;
  p1CueSkin?: CueSkinId;
  p2CueSkin?: CueSkinId;
  p1Elo?: number;
  p2Elo?: number;
  turnTimeLeft?: number | null;
  tableModel?: TableModelId;
}

export function createInitialGameState(
  mode: GameMode = 'pvp',
  aiDifficulty: AIDifficulty = 'medium',
  player2Name = 'Người chơi 2',
  options: InitialGameOptions = {}
): GameState {
  const p1Name = options.p1Name ?? 'Người chơi 1';
  return {
    mode,
    aiDifficulty,
    tableModel: options.tableModel ?? 'aplus',
    isAiTurn: false,
    callPocket8: options.callPocket8 ?? false,
    calledPocketId: null,
    turnTimeLeft: options.turnTimeLeft ?? null,
    currentPlayer: 1,
    players: {
      1: {
        id: 1,
        name: p1Name,
        group: null,
        cueSkin: options.p1CueSkin,
        elo: options.p1Elo,
      },
      2: {
        id: 2,
        name: player2Name,
        group: null,
        cueSkin: options.p2CueSkin,
        elo: options.p2Elo,
      },
    },
    tableOpen: true,
    isBreakShot: true,
    kitchenOnly: true,
    phase: 'AIMING',
    statusText: `Cú phá bi mở màn — ${p1Name}`,
    foulText: null,
    winner: null,
    winReason: '',
  };
}

export function resolveTimeoutFoul(prevState: GameState): GameState {
  const opponent: 1 | 2 = prevState.currentPlayer === 1 ? 2 : 1;
  return {
    ...prevState,
    isAiTurn: prevState.mode === 'ai' && opponent === 2,
    currentPlayer: opponent,
    isBreakShot: false,
    kitchenOnly: false,
    calledPocketId: null,
    turnTimeLeft: prevState.turnTimeLeft !== null ? TURN_TIME_SECONDS : null,
    phase: 'BALL_IN_HAND',
    foulText: 'Lỗi: Hết thời gian lượt đánh!',
    statusText: `${prevState.players[opponent].name}: Đặt bi cái tự do trên bàn`,
  };
}

export interface ShotResolution {
  nextState: GameState;
  spotEightBall: boolean;
  respawnCueBall: boolean;
}

export function resolveShot(
  prevState: GameState,
  events: ShotEvents,
  ballsBeforeShot: Ball[],
  _ballsAfterShot: Ball[]
): ShotResolution {
  const shooter = prevState.currentPlayer;
  const opponent: 1 | 2 = shooter === 1 ? 2 : 1;
  const shooterGroup = prevState.players[shooter].group;

  const wasOnEight =
    !prevState.tableOpen &&
    shooterGroup !== null &&
    getRemainingGroupCount(ballsBeforeShot, shooterGroup) === 0;

  const eightPocketed = events.pocketedBallIds.includes(8);

  // Determine foul reason
  let foul: string | null = null;
  if (events.cuePocketed) {
    foul = events.jumpedOffTable
      ? 'Lỗi: Bi cái nhảy ra khỏi bàn!'
      : 'Lỗi: Bi cái rơi xuống lỗ!';
  } else if (events.firstHitBallId === null) {
    foul = 'Lỗi: Bi cái không chạm bi nào!';
  } else if (!isLegalTargetBall(prevState, ballsBeforeShot, events.firstHitBallId)) {
    if (events.firstHitBallId === 8) {
      foul = 'Lỗi: Chạm bi số 8 đầu tiên khi chưa dọn hết nhóm bi!';
    } else {
      foul = 'Lỗi: Chạm sai nhóm bi mục tiêu!';
    }
  } else if (
    !prevState.isBreakShot &&
    events.pocketedBallIds.length === 0 &&
    events.railHitsAfterContact === 0
  ) {
    foul = 'Lỗi: Không có bi vào lỗ và không có bi chạm băng sau va chạm!';
  }

  const nextPlayers: GameState['players'] = {
    1: { ...prevState.players[1] },
    2: { ...prevState.players[2] },
  };

  // Handle 8-ball pocketed
  if (eightPocketed) {
    if (prevState.isBreakShot) {
      // Standard WPA 8-on-break: spot the 8-ball back on the foot spot
      const nextCurrent: 1 | 2 = foul ? opponent : shooter;
      const statusText = foul
        ? `Bi 8 được đặt lại! Lượt ${nextPlayers[nextCurrent].name} (đặt bi cái tự do)`
        : `Bi 8 vào khi phá bi — đặt lại bàn! ${nextPlayers[nextCurrent].name} đánh tiếp`;

      return {
        nextState: {
          mode: prevState.mode,
          aiDifficulty: prevState.aiDifficulty,
          tableModel: prevState.tableModel,
          isAiTurn: prevState.mode === 'ai' && nextCurrent === 2,
          callPocket8: prevState.callPocket8,
          calledPocketId: null,
          turnTimeLeft: prevState.turnTimeLeft !== null ? TURN_TIME_SECONDS : null,
          currentPlayer: nextCurrent,
          players: nextPlayers,
          tableOpen: true,
          isBreakShot: false,
          kitchenOnly: false,
          phase: foul ? 'BALL_IN_HAND' : 'AIMING',
          statusText,
          foulText: foul,
          winner: null,
          winReason: '',
        },
        spotEightBall: true,
        respawnCueBall: events.cuePocketed,
      };
    }

    if (!wasOnEight) {
      return {
        nextState: {
          ...prevState,
          isAiTurn: false,
          players: nextPlayers,
          isBreakShot: false,
          kitchenOnly: false,
          phase: 'GAME_OVER',
          foulText: null,
          winner: opponent,
          statusText: `${nextPlayers[opponent].name} chiến thắng!`,
          winReason: `${nextPlayers[shooter].name} đánh rơi bi số 8 khi chưa dọn hết bi nhóm!`,
        },
        spotEightBall: false,
        respawnCueBall: false,
      };
    }

    if (foul !== null) {
      return {
        nextState: {
          ...prevState,
          isAiTurn: false,
          players: nextPlayers,
          isBreakShot: false,
          kitchenOnly: false,
          phase: 'GAME_OVER',
          foulText: foul,
          winner: opponent,
          statusText: `${nextPlayers[opponent].name} chiến thắng!`,
          winReason: `${nextPlayers[shooter].name} phạm lỗi trong cú đánh quyết định bi số 8! (${foul})`,
        },
        spotEightBall: false,
        respawnCueBall: false,
      };
    }

    if (
      prevState.callPocket8 &&
      prevState.calledPocketId &&
      events.eightPocketId &&
      events.eightPocketId !== prevState.calledPocketId
    ) {
      return {
        nextState: {
          ...prevState,
          isAiTurn: false,
          calledPocketId: null,
          turnTimeLeft: null,
          players: nextPlayers,
          isBreakShot: false,
          kitchenOnly: false,
          phase: 'GAME_OVER',
          foulText: null,
          winner: opponent,
          statusText: `${nextPlayers[opponent].name} chiến thắng!`,
          winReason: `${nextPlayers[shooter].name} đưa bi số 8 vào sai lỗ đã chỉ định!`,
        },
        spotEightBall: false,
        respawnCueBall: false,
      };
    }

    return {
      nextState: {
        ...prevState,
        isAiTurn: false,
        calledPocketId: null,
        turnTimeLeft: null,
        players: nextPlayers,
        isBreakShot: false,
        kitchenOnly: false,
        phase: 'GAME_OVER',
        foulText: null,
        winner: shooter,
        statusText: `${nextPlayers[shooter].name} chiến thắng!`,
        winReason: 'Đưa bi số 8 vào lỗ hợp lệ!',
      },
      spotEightBall: false,
      respawnCueBall: false,
    };
  }

  // Normal foul outcome
  if (foul !== null) {
    return {
      nextState: {
        mode: prevState.mode,
        aiDifficulty: prevState.aiDifficulty,
        tableModel: prevState.tableModel,
        isAiTurn: prevState.mode === 'ai' && opponent === 2,
        callPocket8: prevState.callPocket8,
        calledPocketId: null,
        turnTimeLeft: prevState.turnTimeLeft !== null ? TURN_TIME_SECONDS : null,
        currentPlayer: opponent,
        players: nextPlayers,
        tableOpen: prevState.tableOpen,
        isBreakShot: false,
        kitchenOnly: false,
        phase: 'BALL_IN_HAND',
        statusText: `${nextPlayers[opponent].name}: Đặt bi cái tự do trên bàn`,
        foulText: foul,
        winner: null,
        winReason: '',
      },
      spotEightBall: false,
      respawnCueBall: events.cuePocketed,
    };
  }

  // Legal non-8-ball shot
  const pocketedSolids = events.pocketedBallIds.filter((id) => id >= 1 && id <= 7);
  const pocketedStripes = events.pocketedBallIds.filter((id) => id >= 9 && id <= 15);
  let tableOpen = prevState.tableOpen;

  // Assign groups on post-break open table
  if (prevState.tableOpen && !prevState.isBreakShot) {
    if (pocketedSolids.length > 0 && pocketedStripes.length === 0) {
      nextPlayers[shooter].group = 'solids';
      nextPlayers[opponent].group = 'stripes';
      tableOpen = false;
    } else if (pocketedStripes.length > 0 && pocketedSolids.length === 0) {
      nextPlayers[shooter].group = 'stripes';
      nextPlayers[opponent].group = 'solids';
      tableOpen = false;
    } else if (pocketedSolids.length > 0 && pocketedStripes.length > 0) {
      const firstGroup =
        events.firstHitBallId !== null ? getBallGroup(events.firstHitBallId) : null;
      const assigned: BallGroup = firstGroup ?? 'solids';
      nextPlayers[shooter].group = assigned;
      nextPlayers[opponent].group = assigned === 'solids' ? 'stripes' : 'solids';
      tableOpen = false;
    }
  }

  // Determine whether shooter keeps the turn
  let continues = false;
  if (prevState.isBreakShot || tableOpen) {
    continues = pocketedSolids.length + pocketedStripes.length > 0;
  } else {
    const myGroup = nextPlayers[shooter].group;
    if (myGroup === 'solids') {
      continues = pocketedSolids.length > 0;
    } else if (myGroup === 'stripes') {
      continues = pocketedStripes.length > 0;
    }
  }

  const nextCurrent: 1 | 2 = continues ? shooter : opponent;
  let statusText: string;

  if (prevState.tableOpen && !tableOpen && nextPlayers[shooter].group) {
    statusText = `${nextPlayers[shooter].name} nhận ${getGroupLabel(
      nextPlayers[shooter].group
    )} — tiếp tục đánh!`;
  } else if (continues) {
    statusText = `${nextPlayers[shooter].name} ghi điểm — tiếp tục lượt!`;
  } else {
    statusText = `Lượt của ${nextPlayers[nextCurrent].name}`;
  }

  return {
    nextState: {
      mode: prevState.mode,
      aiDifficulty: prevState.aiDifficulty,
      tableModel: prevState.tableModel,
      isAiTurn: prevState.mode === 'ai' && nextCurrent === 2,
      callPocket8: prevState.callPocket8,
      calledPocketId: null,
      turnTimeLeft: prevState.turnTimeLeft !== null ? TURN_TIME_SECONDS : null,
      currentPlayer: nextCurrent,
      players: nextPlayers,
      tableOpen,
      isBreakShot: false,
      kitchenOnly: false,
      phase: 'AIMING',
      statusText,
      foulText: null,
      winner: null,
      winReason: '',
    },
    spotEightBall: false,
    respawnCueBall: false,
  };
}
