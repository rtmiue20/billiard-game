import {
  BALL_COLORS,
  BALL_RADIUS,
  CANVAS_HEIGHT,
  CANVAS_WIDTH,
  FELT_BOTTOM,
  FELT_LEFT,
  FELT_RIGHT,
  FELT_TOP,
  FOOT_SPOT_X,
  HEAD_STRING_X,
  TABLE_CENTER_X,
  TABLE_CENTER_Y,
  TABLE_MODELS,
  type TableModelSpec,
} from './constants';
import { dist } from './math';
import type { Ball, CushionSegment, GameVariant, Pocket, TableModelId, Vec2 } from './types';

export function getTableModelSpec(modelId: TableModelId = 'aplus'): TableModelSpec {
  return TABLE_MODELS[modelId] ?? TABLE_MODELS.aplus;
}

export function getPockets(modelId: TableModelId = 'aplus'): Pocket[] {
  const spec = getTableModelSpec(modelId);
  const ci = spec.cornerInset;
  const si = spec.sideInset;
  return [
    { id: 'TL', pos: { x: ci, y: ci }, radius: spec.cornerRadius },
    { id: 'TC', pos: { x: TABLE_CENTER_X, y: si }, radius: spec.sideRadius },
    { id: 'TR', pos: { x: CANVAS_WIDTH - ci, y: ci }, radius: spec.cornerRadius },
    { id: 'BL', pos: { x: ci, y: CANVAS_HEIGHT - ci }, radius: spec.cornerRadius },
    { id: 'BC', pos: { x: TABLE_CENTER_X, y: CANVAS_HEIGHT - si }, radius: spec.sideRadius },
    { id: 'BR', pos: { x: CANVAS_WIDTH - ci, y: CANVAS_HEIGHT - ci }, radius: spec.cornerRadius },
  ];
}

export function getCushions(modelId: TableModelId = 'aplus'): CushionSegment[] {
  const spec = getTableModelSpec(modelId);
  const cj = spec.cornerJaw; // corner jaw trim along straight rails
  const sj = spec.sideJaw; // side pocket jaw trim along top/bottom rails
  const backShift = spec.cornerBackShift;
  const sideHalf = spec.sideBackHalf;
  const railDepth = 20;

  const backTop = FELT_TOP - railDepth;
  const backBottom = FELT_BOTTOM + railDepth;
  const backLeft = FELT_LEFT - railDepth;
  const backRight = FELT_RIGHT + railDepth;

  const cornerBackLeftX = FELT_LEFT + cj - backShift;
  const cornerBackRightX = FELT_RIGHT - cj + backShift;
  const cornerBackTopY = FELT_TOP + cj - backShift;
  const cornerBackBottomY = FELT_BOTTOM - cj + backShift;

  return [
    // Straight rails
    { id: 'top-left', a: { x: FELT_LEFT + cj, y: FELT_TOP }, b: { x: TABLE_CENTER_X - sj, y: FELT_TOP } },
    { id: 'top-right', a: { x: TABLE_CENTER_X + sj, y: FELT_TOP }, b: { x: FELT_RIGHT - cj, y: FELT_TOP } },
    { id: 'bottom-left', a: { x: FELT_LEFT + cj, y: FELT_BOTTOM }, b: { x: TABLE_CENTER_X - sj, y: FELT_BOTTOM } },
    { id: 'bottom-right', a: { x: TABLE_CENTER_X + sj, y: FELT_BOTTOM }, b: { x: FELT_RIGHT - cj, y: FELT_BOTTOM } },
    { id: 'left', a: { x: FELT_LEFT, y: FELT_TOP + cj }, b: { x: FELT_LEFT, y: FELT_BOTTOM - cj } },
    { id: 'right', a: { x: FELT_RIGHT, y: FELT_TOP + cj }, b: { x: FELT_RIGHT, y: FELT_BOTTOM - cj } },

    // Corner pocket jaws (12 angled lips total including side jaws)
    // Top-left pocket
    { id: 'jaw-tl-h', a: { x: FELT_LEFT + cj, y: FELT_TOP }, b: { x: cornerBackLeftX, y: backTop }, isJaw: true },
    { id: 'jaw-tl-v', a: { x: FELT_LEFT, y: FELT_TOP + cj }, b: { x: backLeft, y: cornerBackTopY }, isJaw: true },
    // Top-right pocket
    { id: 'jaw-tr-h', a: { x: FELT_RIGHT - cj, y: FELT_TOP }, b: { x: cornerBackRightX, y: backTop }, isJaw: true },
    { id: 'jaw-tr-v', a: { x: FELT_RIGHT, y: FELT_TOP + cj }, b: { x: backRight, y: cornerBackTopY }, isJaw: true },
    // Bottom-left pocket
    { id: 'jaw-bl-h', a: { x: FELT_LEFT + cj, y: FELT_BOTTOM }, b: { x: cornerBackLeftX, y: backBottom }, isJaw: true },
    { id: 'jaw-bl-v', a: { x: FELT_LEFT, y: FELT_BOTTOM - cj }, b: { x: backLeft, y: cornerBackBottomY }, isJaw: true },
    // Bottom-right pocket
    { id: 'jaw-br-h', a: { x: FELT_RIGHT - cj, y: FELT_BOTTOM }, b: { x: cornerBackRightX, y: backBottom }, isJaw: true },
    { id: 'jaw-br-v', a: { x: FELT_RIGHT, y: FELT_BOTTOM - cj }, b: { x: backRight, y: cornerBackBottomY }, isJaw: true },

    // Top-center side pocket jaws
    { id: 'jaw-tc-l', a: { x: TABLE_CENTER_X - sj, y: FELT_TOP }, b: { x: TABLE_CENTER_X - sideHalf, y: backTop }, isJaw: true },
    { id: 'jaw-tc-r', a: { x: TABLE_CENTER_X + sj, y: FELT_TOP }, b: { x: TABLE_CENTER_X + sideHalf, y: backTop }, isJaw: true },
    // Bottom-center side pocket jaws
    { id: 'jaw-bc-l', a: { x: TABLE_CENTER_X - sj, y: FELT_BOTTOM }, b: { x: TABLE_CENTER_X - sideHalf, y: backBottom }, isJaw: true },
    { id: 'jaw-bc-r', a: { x: TABLE_CENTER_X + sj, y: FELT_BOTTOM }, b: { x: TABLE_CENTER_X + sideHalf, y: backBottom }, isJaw: true },
  ];
}

function makeBall(id: number, x: number, y: number): Ball {
  return {
    id,
    pos: { x, y },
    vel: { x: 0, y: 0 },
    radius: BALL_RADIUS,
    color: BALL_COLORS[id] ?? '#ffffff',
    isCue: id === 0,
    isStripe: id >= 9 && id <= 15,
    isEight: id === 8,
    pocketed: false,
    rollPhase: 0,
    rollAngle: 0,
    quat: [1, 0, 0, 0],
  };
}

function shuffle<T>(arr: T[], rng: () => number): T[] {
  const out = [...arr];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = out[i];
    out[i] = out[j];
    out[j] = tmp;
  }
  return out;
}

export function createRackBalls(rng: () => number = Math.random): Ball[] {
  const balls: Ball[] = [];

  // Cue ball starts behind head string
  balls.push(makeBall(0, HEAD_STRING_X - 50, TABLE_CENTER_Y));

  const solids = shuffle([1, 2, 3, 4, 5, 6, 7], rng);
  const stripes = shuffle([9, 10, 11, 12, 13, 14, 15], rng);

  // Back corners must be one solid and one stripe
  const solidFirst = rng() < 0.5;
  const cornerA = solidFirst ? solids.pop()! : stripes.pop()!;
  const cornerB = solidFirst ? stripes.pop()! : solids.pop()!;

  const pool = shuffle([...solids, ...stripes], rng);

  const rowDx = BALL_RADIUS * Math.sqrt(3) + 0.25;
  const colDy = BALL_RADIUS * 2 + 0.25;

  for (let row = 0; row < 5; row++) {
    const x = FOOT_SPOT_X + row * rowDx;
    const startY = TABLE_CENTER_Y - row * (colDy * 0.5);
    for (let col = 0; col <= row; col++) {
      const y = startY + col * colDy;
      let id: number;
      if (row === 2 && col === 1) {
        id = 8;
      } else if (row === 4 && col === 0) {
        id = cornerA;
      } else if (row === 4 && col === 4) {
        id = cornerB;
      } else {
        id = pool.pop()!;
      }
      balls.push(makeBall(id, x, y));
    }
  }

  return balls;
}

export function createNineBallRack(rng: () => number = Math.random): Ball[] {
  const balls: Ball[] = [makeBall(0, HEAD_STRING_X - 50, TABLE_CENTER_Y)];
  const middlePool = shuffle([2, 3, 4, 5, 6, 7, 8], rng);
  const rowDx = BALL_RADIUS * Math.sqrt(3) + 0.25;
  const colDy = BALL_RADIUS * 2 + 0.25;
  const counts = [1, 2, 3, 2, 1];

  for (let row = 0; row < counts.length; row++) {
    const count = counts[row];
    const x = FOOT_SPOT_X + row * rowDx;
    const startY = TABLE_CENTER_Y - ((count - 1) * colDy) * 0.5;
    for (let col = 0; col < count; col++) {
      const y = startY + col * colDy;
      let id: number;
      if (row === 0 && col === 0) id = 1;
      else if (row === 2 && col === 1) id = 9;
      else id = middlePool.pop()!;
      balls.push(makeBall(id, x, y));
    }
  }
  return balls;
}

export function createTenBallRack(rng: () => number = Math.random): Ball[] {
  const balls: Ball[] = [makeBall(0, HEAD_STRING_X - 50, TABLE_CENTER_Y)];
  const pool = shuffle([2, 3, 4, 5, 6, 7, 8, 9], rng);
  const rowDx = BALL_RADIUS * Math.sqrt(3) + 0.25;
  const colDy = BALL_RADIUS * 2 + 0.25;

  for (let row = 0; row < 4; row++) {
    const x = FOOT_SPOT_X + row * rowDx;
    const startY = TABLE_CENTER_Y - row * (colDy * 0.5);
    for (let col = 0; col <= row; col++) {
      const y = startY + col * colDy;
      let id: number;
      if (row === 0 && col === 0) id = 1;
      else if (row === 2 && col === 1) id = 10;
      else id = pool.pop()!;
      balls.push(makeBall(id, x, y));
    }
  }
  return balls;
}

export function createRackForVariant(
  variant: GameVariant,
  opts?: { denBallCount?: 9 | 10 | 15; rng?: () => number }
): Ball[] {
  const rng = opts?.rng ?? Math.random;
  if (variant === '9ball') return createNineBallRack(rng);
  if (variant === '10ball') return createTenBallRack(rng);
  if (variant === 'den') {
    const count = opts?.denBallCount ?? 9;
    if (count === 9) return createNineBallRack(rng);
    if (count === 10) return createTenBallRack(rng);
  }
  return createRackBalls(rng);
}

export function dealSecretCards(
  playerCount: number,
  cardsPerPlayer: number,
  rng: () => number = Math.random
): Record<number, number[]> {
  const safeCount = Math.max(2, Math.min(4, Math.floor(playerCount)));
  const maxPerPlayer = Math.floor(15 / safeCount);
  const perPlayer = Math.max(1, Math.min(maxPerPlayer, Math.floor(cardsPerPlayer)));
  const deck = shuffle([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15], rng);
  const dealt: Record<number, number[]> = {};
  for (let p = 1; p <= safeCount; p++) {
    dealt[p] = deck
      .splice(0, perPlayer)
      .sort((a, b) => a - b);
  }
  return dealt;
}

export function isValidCuePlacement(
  pos: Vec2,
  balls: Ball[],
  pockets: Pocket[],
  kitchenOnly: boolean
): boolean {
  const minX = FELT_LEFT + BALL_RADIUS;
  const maxX = kitchenOnly ? HEAD_STRING_X - BALL_RADIUS : FELT_RIGHT - BALL_RADIUS;
  const minY = FELT_TOP + BALL_RADIUS;
  const maxY = FELT_BOTTOM - BALL_RADIUS;

  if (pos.x < minX || pos.x > maxX || pos.y < minY || pos.y > maxY) {
    return false;
  }

  const minBallDist = BALL_RADIUS * 2 + 1.5;
  for (const ball of balls) {
    if (ball.isCue || ball.pocketed) continue;
    if (dist(pos, ball.pos) < minBallDist) {
      return false;
    }
  }

  for (const pocket of pockets) {
    if (dist(pos, pocket.pos) < pocket.radius + BALL_RADIUS * 0.4) {
      return false;
    }
  }

  return true;
}

export function findSafeSpot(
  preferredPos: Vec2,
  balls: Ball[],
  pockets: Pocket[],
  kitchenOnly = false
): Vec2 {
  if (isValidCuePlacement(preferredPos, balls, pockets, kitchenOnly)) {
    return { x: preferredPos.x, y: preferredPos.y };
  }

  const minX = FELT_LEFT + BALL_RADIUS;
  const maxX = kitchenOnly ? HEAD_STRING_X - BALL_RADIUS : FELT_RIGHT - BALL_RADIUS;
  const step = 6;

  // Scan along the horizontal line from preferred spot, then small vertical offsets
  for (let dyAbs = 0; dyAbs <= 180; dyAbs += step) {
    const dys = dyAbs === 0 ? [0] : [-dyAbs, dyAbs];
    for (const dy of dys) {
      const y = preferredPos.y + dy;
      if (y < FELT_TOP + BALL_RADIUS || y > FELT_BOTTOM - BALL_RADIUS) continue;
      for (let dxAbs = step; dxAbs <= 800; dxAbs += step) {
        const right = { x: preferredPos.x + dxAbs, y };
        if (right.x <= maxX && isValidCuePlacement(right, balls, pockets, kitchenOnly)) {
          return right;
        }
        const left = { x: preferredPos.x - dxAbs, y };
        if (left.x >= minX && isValidCuePlacement(left, balls, pockets, kitchenOnly)) {
          return left;
        }
      }
    }
  }

  return {
    x: Math.max(minX, Math.min(maxX, preferredPos.x)),
    y: TABLE_CENTER_Y,
  };
}
