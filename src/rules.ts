import { TURN_TIME_SECONDS } from './constants';
import type {
  AIDifficulty,
  Ball,
  BallGroup,
  CardPoolConfig,
  CueSkinId,
  DenConfig,
  GameMode,
  GameState,
  GameVariant,
  PlayerId,
  PlayerStanding,
  PlayerState,
  ShotEvents,
  TableModelId,
} from './types';

export function getLowestRemainingBallId(balls: Ball[]): number | null {
  let lowest: number | null = null;
  for (const ball of balls) {
    if (ball.pocketed || ball.isCue) continue;
    if (lowest === null || ball.id < lowest) {
      lowest = ball.id;
    }
  }
  return lowest;
}

export function getPlayerRemainingCards(player: PlayerState | undefined, balls: Ball[]): number[] {
  if (!player?.cards) return [];
  const remainingSet = new Set(
    balls.filter((b) => !b.pocketed && !b.isCue).map((b) => b.id)
  );
  return player.cards.filter((id) => remainingSet.has(id));
}

export function getNextPlayerId(current: PlayerId, playerCount: number): PlayerId {
  const count = Math.max(2, Math.min(4, Math.floor(playerCount)));
  return (((current - 1 + 1) % count) + 1) as PlayerId;
}

function clonePlayers(players: GameState['players']): GameState['players'] {
  const next: GameState['players'] = {
    1: { ...players[1], cards: players[1].cards ? [...players[1].cards] : undefined },
    2: { ...players[2], cards: players[2].cards ? [...players[2].cards] : undefined },
  };
  if (players[3]) {
    next[3] = { ...players[3], cards: players[3].cards ? [...players[3].cards] : undefined };
  }
  if (players[4]) {
    next[4] = { ...players[4], cards: players[4].cards ? [...players[4].cards] : undefined };
  }
  return next;
}

function getAllPlayers(players: GameState['players'], playerCount: number): PlayerState[] {
  const out: PlayerState[] = [];
  for (let i = 1; i <= playerCount; i++) {
    const p = players[i as PlayerId];
    if (p) out.push(p);
  }
  return out;
}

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
  const variant = state.variant ?? '8ball';

  if (variant === 'card') {
    return candidateBallId >= 1 && candidateBallId <= 15;
  }

  if (variant === '9ball' || variant === '10ball' || variant === 'den') {
    const lowest = getLowestRemainingBallId(balls);
    return lowest !== null && candidateBallId === lowest;
  }

  if (state.isBreakShot) {
    return candidateBallId >= 1 && candidateBallId <= 15;
  }
  if (state.tableOpen) {
    return candidateBallId >= 1 && candidateBallId <= 15 && candidateBallId !== 8;
  }

  const group = state.players[state.currentPlayer]?.group ?? null;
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
  player: PlayerId = state.currentPlayer
): boolean {
  const variant = state.variant ?? '8ball';
  if (variant === '10ball') {
    return getLowestRemainingBallId(balls) === 10;
  }
  if (variant !== '8ball') return false;
  if (state.tableOpen) return false;
  const group = state.players[player]?.group ?? null;
  if (!group) return false;
  return getRemainingGroupCount(balls, group) === 0;
}

export interface InitialGameOptions {
  variant?: GameVariant;
  playerCount?: number;
  playerNames?: string[];
  denConfig?: DenConfig;
  cardConfig?: CardPoolConfig;
  dealtCards?: Record<number, number[]>;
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
  const variant: GameVariant = options.variant ?? '8ball';
  const rawCount =
    variant === 'den'
      ? options.denConfig?.playerCount ?? options.playerCount ?? 3
      : variant === 'card'
        ? options.cardConfig?.playerCount ?? options.playerCount ?? 3
        : 2;
  const playerCount = Math.max(2, Math.min(4, Math.floor(rawCount)));
  const names = options.playerNames ?? [];
  const p1Name = names[0] ?? options.p1Name ?? 'Người chơi 1';
  const p2Name = names[1] ?? player2Name;

  const makePlayer = (id: PlayerId, fallbackName: string): PlayerState => ({
    id,
    name: names[id - 1] ?? fallbackName,
    group: null,
    cueSkin: id === 1 ? options.p1CueSkin : options.p2CueSkin ?? options.p1CueSkin,
    elo: id === 1 ? options.p1Elo : id === 2 ? options.p2Elo : undefined,
    score: variant === 'den' ? 0 : undefined,
    cards: variant === 'card' ? options.dealtCards?.[id] ?? [] : undefined,
  });

  const players: GameState['players'] = {
    1: makePlayer(1, p1Name),
    2: makePlayer(2, p2Name),
  };
  if (playerCount >= 3) players[3] = makePlayer(3, 'Người chơi 3');
  if (playerCount >= 4) players[4] = makePlayer(4, 'Người chơi 4');

  const callPocket8 =
    options.callPocket8 ?? (variant === '10ball' ? true : false);

  return {
    mode,
    variant,
    playerCount,
    aiDifficulty,
    tableModel: options.tableModel ?? 'aplus',
    isAiTurn: false,
    callPocket8,
    calledPocketId: null,
    turnTimeLeft: options.turnTimeLeft ?? null,
    currentPlayer: 1,
    players,
    denConfig: options.denConfig,
    cardConfig: options.cardConfig,
    lastScoreDelta: null,
    tableOpen: true,
    isBreakShot: true,
    kitchenOnly: true,
    phase: 'AIMING',
    statusText: `Cú phá bi mở màn — ${players[1].name}`,
    foulText: null,
    winner: null,
    winReason: '',
  };
}

export function resolveTimeoutFoul(prevState: GameState): GameState {
  const nextPlayer = getNextPlayerId(prevState.currentPlayer, prevState.playerCount ?? 2);
  const nextName = prevState.players[nextPlayer]?.name ?? `Người chơi ${nextPlayer}`;
  return {
    ...prevState,
    isAiTurn: prevState.mode === 'ai' && nextPlayer === 2,
    currentPlayer: nextPlayer,
    isBreakShot: false,
    kitchenOnly: false,
    calledPocketId: null,
    turnTimeLeft: prevState.turnTimeLeft !== null ? TURN_TIME_SECONDS : null,
    phase: 'BALL_IN_HAND',
    foulText: 'Lỗi: Hết thời gian lượt đánh!',
    statusText: `${nextName}: Đặt bi cái tự do trên bàn`,
  };
}

export interface ShotResolution {
  nextState: GameState;
  spotEightBall: boolean;
  spotBallIds?: number[];
  respawnCueBall: boolean;
}

function getCommonFoul(
  prevState: GameState,
  events: ShotEvents,
  ballsBeforeShot: Ball[]
): string | null {
  if (events.cuePocketed) {
    return events.jumpedOffTable
      ? 'Lỗi: Bi cái nhảy ra khỏi bàn!'
      : 'Lỗi: Bi cái rơi xuống lỗ!';
  }
  if (events.firstHitBallId === null) {
    return 'Lỗi: Bi cái không chạm bi nào!';
  }
  if (!isLegalTargetBall(prevState, ballsBeforeShot, events.firstHitBallId)) {
    const lowest = getLowestRemainingBallId(ballsBeforeShot);
    if (
      prevState.variant === '9ball' ||
      prevState.variant === '10ball' ||
      prevState.variant === 'den'
    ) {
      return `Lỗi: Phải chạm bi số ${lowest ?? '?'} trước!`;
    }
    if (events.firstHitBallId === 8) {
      return 'Lỗi: Chạm bi số 8 đầu tiên khi chưa dọn hết nhóm bi!';
    }
    return 'Lỗi: Chạm sai nhóm bi mục tiêu!';
  }
  if (
    !prevState.isBreakShot &&
    events.pocketedBallIds.length === 0 &&
    events.railHitsAfterContact === 0
  ) {
    return 'Lỗi: Không có bi vào lỗ và không có bi chạm băng sau va chạm!';
  }
  return null;
}

function resolveNineBallShot(
  prevState: GameState,
  events: ShotEvents,
  ballsBeforeShot: Ball[]
): ShotResolution {
  const shooter = prevState.currentPlayer;
  const nextPlayer = getNextPlayerId(shooter, 2);
  const nextPlayers = clonePlayers(prevState.players);
  const foul = getCommonFoul(prevState, events, ballsBeforeShot);
  const ninePocketed = events.pocketedBallIds.includes(9);

  if (foul !== null) {
    return {
      nextState: {
        ...prevState,
        isAiTurn: prevState.mode === 'ai' && nextPlayer === 2,
        currentPlayer: nextPlayer,
        calledPocketId: null,
        turnTimeLeft: prevState.turnTimeLeft !== null ? TURN_TIME_SECONDS : null,
        players: nextPlayers,
        isBreakShot: false,
        kitchenOnly: false,
        phase: 'BALL_IN_HAND',
        foulText: foul,
        lastScoreDelta: null,
        statusText: `${nextPlayers[nextPlayer]!.name}: Đặt bi cái tự do trên bàn`,
        winner: null,
        winReason: '',
      },
      spotEightBall: false,
      spotBallIds: ninePocketed ? [9] : undefined,
      respawnCueBall: events.cuePocketed,
    };
  }

  if (ninePocketed) {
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
        lastScoreDelta: null,
        winner: shooter,
        statusText: `${nextPlayers[shooter]!.name} chiến thắng 9-Ball!`,
        winReason: prevState.isBreakShot
          ? 'Golden Break — Bi số 9 rơi ngay cú phá!'
          : 'Đưa bi số 9 vào lỗ hợp lệ!',
      },
      spotEightBall: false,
      respawnCueBall: false,
    };
  }

  const continues = events.pocketedBallIds.length > 0;
  const turn = continues ? shooter : nextPlayer;
  return {
    nextState: {
      ...prevState,
      isAiTurn: prevState.mode === 'ai' && turn === 2,
      currentPlayer: turn,
      calledPocketId: null,
      turnTimeLeft: prevState.turnTimeLeft !== null ? TURN_TIME_SECONDS : null,
      players: nextPlayers,
      isBreakShot: false,
      kitchenOnly: false,
      phase: 'AIMING',
      foulText: null,
      lastScoreDelta: null,
      statusText: continues
        ? `${nextPlayers[shooter]!.name} ghi điểm — tiếp tục lượt!`
        : `Lượt của ${nextPlayers[turn]!.name}`,
      winner: null,
      winReason: '',
    },
    spotEightBall: false,
    respawnCueBall: false,
  };
}

function resolveTenBallShot(
  prevState: GameState,
  events: ShotEvents,
  ballsBeforeShot: Ball[]
): ShotResolution {
  const shooter = prevState.currentPlayer;
  const nextPlayer = getNextPlayerId(shooter, 2);
  const nextPlayers = clonePlayers(prevState.players);
  const foul = getCommonFoul(prevState, events, ballsBeforeShot);
  const tenPocketed = events.pocketedBallIds.includes(10);
  const tenPocketId = events.pocketedByPocket?.[10];
  const wasDirectTen = getLowestRemainingBallId(ballsBeforeShot) === 10;

  if (foul !== null) {
    return {
      nextState: {
        ...prevState,
        isAiTurn: prevState.mode === 'ai' && nextPlayer === 2,
        currentPlayer: nextPlayer,
        calledPocketId: null,
        turnTimeLeft: prevState.turnTimeLeft !== null ? TURN_TIME_SECONDS : null,
        players: nextPlayers,
        isBreakShot: false,
        kitchenOnly: false,
        phase: 'BALL_IN_HAND',
        foulText: foul,
        lastScoreDelta: null,
        statusText: `${nextPlayers[nextPlayer]!.name}: Đặt bi cái tự do trên bàn`,
        winner: null,
        winReason: '',
      },
      spotEightBall: false,
      spotBallIds: tenPocketed ? [10] : undefined,
      respawnCueBall: events.cuePocketed,
    };
  }

  if (tenPocketed) {
    if (
      prevState.callPocket8 &&
      wasDirectTen &&
      prevState.calledPocketId &&
      tenPocketId &&
      tenPocketId !== prevState.calledPocketId
    ) {
      return {
        nextState: {
          ...prevState,
          isAiTurn: prevState.mode === 'ai' && nextPlayer === 2,
          currentPlayer: nextPlayer,
          calledPocketId: null,
          turnTimeLeft: prevState.turnTimeLeft !== null ? TURN_TIME_SECONDS : null,
          players: nextPlayers,
          isBreakShot: false,
          kitchenOnly: false,
          phase: 'BALL_IN_HAND',
          foulText: 'Bi số 10 vào sai lỗ đã chỉ định — đặt lại bi 10!',
          lastScoreDelta: null,
          statusText: `${nextPlayers[nextPlayer]!.name}: Đặt bi cái tự do trên bàn`,
          winner: null,
          winReason: '',
        },
        spotEightBall: false,
        spotBallIds: [10],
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
        lastScoreDelta: null,
        winner: shooter,
        statusText: `${nextPlayers[shooter]!.name} chiến thắng 10-Ball!`,
        winReason: 'Đưa bi số 10 vào lỗ hợp lệ!',
      },
      spotEightBall: false,
      respawnCueBall: false,
    };
  }

  const continues = events.pocketedBallIds.length > 0;
  const turn = continues ? shooter : nextPlayer;
  return {
    nextState: {
      ...prevState,
      isAiTurn: prevState.mode === 'ai' && turn === 2,
      currentPlayer: turn,
      calledPocketId: null,
      turnTimeLeft: prevState.turnTimeLeft !== null ? TURN_TIME_SECONDS : null,
      players: nextPlayers,
      isBreakShot: false,
      kitchenOnly: false,
      phase: 'AIMING',
      foulText: null,
      lastScoreDelta: null,
      statusText: continues
        ? `${nextPlayers[shooter]!.name} ghi điểm — tiếp tục lượt!`
        : `Lượt của ${nextPlayers[turn]!.name}`,
      winner: null,
      winReason: '',
    },
    spotEightBall: false,
    respawnCueBall: false,
  };
}

function resolveDenShot(
  prevState: GameState,
  events: ShotEvents,
  ballsBeforeShot: Ball[],
  ballsAfterShot: Ball[]
): ShotResolution {
  const shooter = prevState.currentPlayer;
  const count = prevState.playerCount ?? 3;
  const nextPlayer = getNextPlayerId(shooter, count);
  const nextPlayers = clonePlayers(prevState.players);
  const denCfg = prevState.denConfig ?? {
    playerCount: 3 as const,
    ballCount: 9 as const,
    scoreMap: { 3: 1, 6: 2, 9: 3 },
    foulPenalty: 0,
  };
  const foul = getCommonFoul(prevState, events, ballsBeforeShot);

  if (foul !== null) {
    let scoreDelta: string | null = null;
    if (denCfg.foulPenalty > 0) {
      nextPlayers[shooter]!.score = (nextPlayers[shooter]!.score ?? 0) - denCfg.foulPenalty;
      scoreDelta = `-${denCfg.foulPenalty}đ`;
    }
    const spotted = events.pocketedBallIds.filter(
      (id) => (denCfg.scoreMap[id] ?? 0) > 0
    );
    return {
      nextState: {
        ...prevState,
        isAiTurn: false,
        currentPlayer: nextPlayer,
        calledPocketId: null,
        players: nextPlayers,
        isBreakShot: false,
        kitchenOnly: false,
        phase: 'BALL_IN_HAND',
        foulText:
          spotted.length > 0
            ? `${foul} (Đặt lại bi điểm: ${spotted.join(', ')})`
            : foul,
        lastScoreDelta: scoreDelta,
        statusText: `${nextPlayers[nextPlayer]!.name}: Đặt bi cái tự do trên bàn`,
        winner: null,
        winReason: '',
      },
      spotEightBall: false,
      spotBallIds: spotted.length > 0 ? spotted : undefined,
      respawnCueBall: events.cuePocketed,
    };
  }

  let earned = 0;
  const scoredDetails: string[] = [];
  for (const id of events.pocketedBallIds) {
    const pts = denCfg.scoreMap[id] ?? 0;
    if (pts > 0) {
      earned += pts;
      scoredDetails.push(`Bi ${id} (+${pts}đ)`);
    }
  }
  if (earned > 0) {
    nextPlayers[shooter]!.score = (nextPlayers[shooter]!.score ?? 0) + earned;
  }

  const remainingScoringBalls = ballsAfterShot.filter(
    (b) => !b.pocketed && !b.isCue && (denCfg.scoreMap[b.id] ?? 0) > 0
  );
  const remainingAnyBalls = ballsAfterShot.filter((b) => !b.pocketed && !b.isCue);
  const gameFinished =
    remainingAnyBalls.length === 0 ||
    (Object.keys(denCfg.scoreMap).length > 0 && remainingScoringBalls.length === 0);

  if (gameFinished) {
    const standings: PlayerStanding[] = getAllPlayers(nextPlayers, count)
      .map((p) => ({
        id: p.id,
        name: p.name,
        score: p.score ?? 0,
      }))
      .sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
    const topScore = standings[0]?.score ?? 0;
    const leaders = standings.filter((s) => (s.score ?? 0) === topScore);
    const winner = leaders[0]?.id ?? shooter;
    const isTie = leaders.length > 1;

    return {
      nextState: {
        ...prevState,
        isAiTurn: false,
        calledPocketId: null,
        players: nextPlayers,
        isBreakShot: false,
        kitchenOnly: false,
        phase: 'GAME_OVER',
        foulText: null,
        lastScoreDelta: earned > 0 ? `+${earned}đ` : null,
        finalStandings: standings,
        winner,
        statusText: isTie
          ? `Hòa điểm cao nhất (${topScore}đ)!`
          : `${leaders[0]!.name} vô địch Đánh Đền (${topScore}đ)!`,
        winReason: isTie
          ? `Đồng hạng nhất: ${leaders.map((l) => l.name).join(' & ')} (${topScore}đ)`
          : 'Đã ăn hết toàn bộ bi tính điểm trên bàn!',
      },
      spotEightBall: false,
      respawnCueBall: false,
    };
  }

  const continues = events.pocketedBallIds.length > 0;
  const turn = continues ? shooter : nextPlayer;
  const deltaText = earned > 0 ? `+${earned}đ` : null;
  let statusText: string;
  if (earned > 0) {
    statusText = `${nextPlayers[shooter]!.name} ăn ${scoredDetails.join(', ')} — đánh tiếp!`;
  } else if (continues) {
    statusText = `${nextPlayers[shooter]!.name} vào bi thường — tiếp tục lượt!`;
  } else {
    statusText = `Lượt của ${nextPlayers[turn]!.name}`;
  }

  return {
    nextState: {
      ...prevState,
      isAiTurn: false,
      currentPlayer: turn,
      calledPocketId: null,
      players: nextPlayers,
      isBreakShot: false,
      kitchenOnly: false,
      phase: 'AIMING',
      foulText: null,
      lastScoreDelta: deltaText,
      statusText,
      winner: null,
      winReason: '',
    },
    spotEightBall: false,
    respawnCueBall: false,
  };
}

function resolveCardShot(
  prevState: GameState,
  events: ShotEvents,
  ballsBeforeShot: Ball[],
  ballsAfterShot: Ball[]
): ShotResolution {
  const shooter = prevState.currentPlayer;
  const count = prevState.playerCount ?? 3;
  const nextPlayer = getNextPlayerId(shooter, count);
  const nextPlayers = clonePlayers(prevState.players);
  const foul = getCommonFoul(prevState, events, ballsBeforeShot);

  // Check if any player has cleared all their secret cards after this shot
  const playerList = getAllPlayers(nextPlayers, count);
  const finishedPlayers = playerList.filter(
    (p) => (p.cards?.length ?? 0) > 0 && getPlayerRemainingCards(p, ballsAfterShot).length === 0
  );

  if (finishedPlayers.length > 0) {
    const standings: PlayerStanding[] = playerList
      .map((p) => ({
        id: p.id,
        name: p.name,
        cards: p.cards ?? [],
        cardsLeft: getPlayerRemainingCards(p, ballsAfterShot).length,
      }))
      .sort((a, b) => (a.cardsLeft ?? 0) - (b.cardsLeft ?? 0));
    const winnerPlayer =
      finishedPlayers.find((p) => p.id === shooter) ?? finishedPlayers[0];

    return {
      nextState: {
        ...prevState,
        isAiTurn: false,
        calledPocketId: null,
        players: nextPlayers,
        isBreakShot: false,
        kitchenOnly: false,
        phase: 'GAME_OVER',
        foulText: foul,
        lastScoreDelta: null,
        finalStandings: standings,
        winner: winnerPlayer.id,
        statusText: `${winnerPlayer.name} hết bài trước — CHIẾN THẮNG!`,
        winReason: 'Đã dọn sạch toàn bộ lá bài bí mật trên tay!',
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
        currentPlayer: nextPlayer,
        calledPocketId: null,
        players: nextPlayers,
        isBreakShot: false,
        kitchenOnly: false,
        phase: 'BALL_IN_HAND',
        foulText: foul,
        lastScoreDelta: null,
        statusText: `${nextPlayers[nextPlayer]!.name}: Đặt bi cái tự do trên bàn`,
        winner: null,
        winReason: '',
      },
      spotEightBall: false,
      respawnCueBall: events.cuePocketed,
    };
  }

  const continues = events.pocketedBallIds.length > 0;
  const turn = continues ? shooter : nextPlayer;
  return {
    nextState: {
      ...prevState,
      isAiTurn: false,
      currentPlayer: turn,
      calledPocketId: null,
      players: nextPlayers,
      isBreakShot: false,
      kitchenOnly: false,
      phase: 'AIMING',
      foulText: null,
      lastScoreDelta: null,
      statusText: continues
        ? `${nextPlayers[shooter]!.name} vào bi (${events.pocketedBallIds.join(', ')}) — đánh tiếp!`
        : `Lượt của ${nextPlayers[turn]!.name}`,
      winner: null,
      winReason: '',
    },
    spotEightBall: false,
    respawnCueBall: false,
  };
}

export function resolveShot(
  prevState: GameState,
  events: ShotEvents,
  ballsBeforeShot: Ball[],
  ballsAfterShot: Ball[]
): ShotResolution {
  const variant = prevState.variant ?? '8ball';
  if (variant === '9ball') {
    return resolveNineBallShot(prevState, events, ballsBeforeShot);
  }
  if (variant === '10ball') {
    return resolveTenBallShot(prevState, events, ballsBeforeShot);
  }
  if (variant === 'den') {
    return resolveDenShot(prevState, events, ballsBeforeShot, ballsAfterShot);
  }
  if (variant === 'card') {
    return resolveCardShot(prevState, events, ballsBeforeShot, ballsAfterShot);
  }

  const shooter = prevState.currentPlayer === 2 ? 2 : 1;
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
          variant: prevState.variant ?? '8ball',
          playerCount: prevState.playerCount ?? 2,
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
        variant: prevState.variant ?? '8ball',
        playerCount: prevState.playerCount ?? 2,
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
      variant: prevState.variant ?? '8ball',
      playerCount: prevState.playerCount ?? 2,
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
