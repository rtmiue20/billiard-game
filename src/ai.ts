import {
  BALL_RADIUS,
  CUE_TYPE_SPECS,
  FELT_BOTTOM,
  FELT_LEFT,
  FELT_RIGHT,
  FELT_TOP,
  FOOT_SPOT_X,
  HEAD_STRING_X,
  TABLE_CENTER_X,
  TABLE_CENTER_Y,
} from './constants';
import {
  add,
  clamp,
  closestPointOnSegment,
  dist,
  dot,
  len,
  norm,
  scale,
  sub,
} from './math';
import { computeAimRay, computeJumpPreview } from './physics';
import { isLegalTargetBall, isPlayerOnEightBall } from './rules';
import { findSafeSpot, isValidCuePlacement } from './table';
import type {
  AIDifficulty,
  Ball,
  CueSpin,
  CueType,
  CushionSegment,
  GameState,
  Pocket,
  Vec2,
} from './types';

export interface AiShotPlan {
  aimAngle: number;
  power: number;
  spin: CueSpin;
  cueType: CueType;
  calledPocketId?: string | null;
}

export function getAiPlayerName(difficulty: AIDifficulty): string {
  switch (difficulty) {
    case 'easy':
      return 'Máy AI (Dễ)';
    case 'medium':
      return 'Máy AI (Vừa)';
    case 'hard':
      return 'Máy AI (Khó)';
  }
}

interface CandidateShot {
  aimAngle: number;
  power: number;
  spin: CueSpin;
  cueType: CueType;
  score: number;
  pocketId?: string;
}

function getPocketAimTarget(pocket: Pocket): Vec2 {
  const toCenter = norm({
    x: TABLE_CENTER_X - pocket.pos.x,
    y: TABLE_CENTER_Y - pocket.pos.y,
  });
  return add(pocket.pos, scale(toCenter, 7));
}

function isScratchRisk(
  ghostPos: Vec2,
  deflectDir: Vec2 | null,
  pockets: Pocket[]
): boolean {
  if (!deflectDir) return false;
  const endPos = add(ghostPos, scale(deflectDir, 350));
  for (const pocket of pockets) {
    const closest = closestPointOnSegment(pocket.pos, ghostPos, endPos);
    if (dist(pocket.pos, closest) < pocket.radius + 8) {
      return true;
    }
  }
  return false;
}

export function chooseAiCuePlacement(
  state: GameState,
  balls: Ball[],
  pockets: Pocket[],
  cushions: CushionSegment[]
): Vec2 {
  const targetBalls = balls.filter(
    (b) => !b.pocketed && !b.isCue && isLegalTargetBall(state, balls, b.id)
  );

  const candidates: Vec2[] = [];

  // 1. Ideal straight-in positions behind each legal target ball
  for (const tb of targetBalls) {
    for (const pocket of pockets) {
      const pocketTarget = getPocketAimTarget(pocket);
      const dirToPocket = norm(sub(pocketTarget, tb.pos));
      const ideal = sub(tb.pos, scale(dirToPocket, 130));
      if (isValidCuePlacement(ideal, balls, pockets, state.kitchenOnly)) {
        candidates.push(ideal);
      }
    }
  }

  // 2. Grid fallback across playable zone
  const minX = FELT_LEFT + BALL_RADIUS + 12;
  const maxX = state.kitchenOnly
    ? HEAD_STRING_X - BALL_RADIUS - 6
    : FELT_RIGHT - BALL_RADIUS - 12;
  for (let x = minX; x <= maxX; x += 65) {
    for (let y = FELT_TOP + 35; y <= FELT_BOTTOM - 35; y += 65) {
      const pt = { x, y };
      if (isValidCuePlacement(pt, balls, pockets, state.kitchenOnly)) {
        candidates.push(pt);
      }
    }
  }

  let bestPos: Vec2 | null = null;
  let bestScore = -Infinity;

  for (const pt of candidates) {
    for (const tb of targetBalls) {
      for (const pocket of pockets) {
        const pocketTarget = getPocketAimTarget(pocket);
        const dirToPocket = norm(sub(pocketTarget, tb.pos));
        if (
          (pocket.id === 'TC' || pocket.id === 'BC') &&
          Math.abs(dirToPocket.y) <= 0.48
        ) {
          continue;
        }
        const ghostPos = sub(tb.pos, scale(dirToPocket, BALL_RADIUS * 2));
        const aimDir = norm(sub(ghostPos, pt));
        const cosCut = dot(aimDir, dirToPocket);
        if (cosCut < 0.72) continue;

        const ray = computeAimRay(pt, aimDir, balls, cushions);
        if (ray.hitBall?.id !== tb.id || dist(ray.ghostPos, ghostPos) > 3.5) {
          continue;
        }

        let blocked = false;
        for (const other of balls) {
          if (other.pocketed || other.isCue || other.id === tb.id) continue;
          const cp = closestPointOnSegment(other.pos, tb.pos, pocketTarget);
          if (dist(other.pos, cp) < BALL_RADIUS * 2 + 2) {
            blocked = true;
            break;
          }
        }
        if (blocked) continue;

        const dCue = dist(pt, ghostPos);
        const dPocket = dist(tb.pos, pocketTarget);
        const score = cosCut * 120 - dCue * 0.04 - dPocket * 0.05;
        if (score > bestScore) {
          bestScore = score;
          bestPos = pt;
        }
      }
    }
  }

  if (bestPos) return bestPos;
  return findSafeSpot(
    { x: HEAD_STRING_X - 50, y: TABLE_CENTER_Y },
    balls,
    pockets,
    state.kitchenOnly
  );
}

export function chooseAiShot(
  state: GameState,
  balls: Ball[],
  pockets: Pocket[],
  cushions: CushionSegment[],
  difficulty: AIDifficulty,
  rng: () => number = Math.random
): AiShotPlan {
  const cueBall = balls.find((b) => b.isCue);
  if (!cueBall || cueBall.pocketed) {
    return { aimAngle: 0, power: 0.5, spin: { x: 0, y: 0 }, cueType: 'play' };
  }

  // 1. Opening Break Shot with dedicated Break Cue
  if (state.isBreakShot) {
    const baseAngle = Math.atan2(
      TABLE_CENTER_Y - cueBall.pos.y,
      FOOT_SPOT_X - cueBall.pos.x
    );
    return {
      aimAngle: baseAngle + (rng() - 0.5) * 0.025,
      power: 0.88 + rng() * 0.1,
      spin: { x: 0, y: 0.2 },
      cueType: 'break',
    };
  }

  const targetBalls = balls.filter(
    (b) => !b.pocketed && !b.isCue && isLegalTargetBall(state, balls, b.id)
  );

  // 2. Direct Pot Evaluation
  const candidates: CandidateShot[] = [];

  for (const b of targetBalls) {
    for (const pocket of pockets) {
      const pocketTarget = getPocketAimTarget(pocket);
      const toPocket = sub(pocketTarget, b.pos);
      const dPocket = len(toPocket);
      const dirToPocket = scale(toPocket, 1 / Math.max(1, dPocket));

      // Skip overly shallow side-pocket angles that clip the jaws
      if (
        (pocket.id === 'TC' || pocket.id === 'BC') &&
        Math.abs(dirToPocket.y) <= 0.48
      ) {
        continue;
      }

      const ghostPos = sub(b.pos, scale(dirToPocket, BALL_RADIUS * 2));
      if (
        ghostPos.x < FELT_LEFT + BALL_RADIUS ||
        ghostPos.x > FELT_RIGHT - BALL_RADIUS ||
        ghostPos.y < FELT_TOP + BALL_RADIUS ||
        ghostPos.y > FELT_BOTTOM - BALL_RADIUS
      ) {
        continue;
      }

      const toGhost = sub(ghostPos, cueBall.pos);
      const dCue = len(toGhost);
      if (dCue < 1) continue;
      const aimDir = scale(toGhost, 1 / dCue);

      const cosCut = dot(aimDir, dirToPocket);
      if (cosCut < 0.16) continue;

      // Ensure unobstructed path from cue ball to ghost point
      const ray = computeAimRay(cueBall.pos, aimDir, balls, cushions);
      if (ray.hitBall?.id !== b.id || dist(ray.ghostPos, ghostPos) >= 3.0) {
        continue;
      }

      // Ensure unobstructed corridor from target ball to pocket mouth
      let corridorBlocked = false;
      for (const other of balls) {
        if (other.pocketed || other.isCue || other.id === b.id) continue;
        const cp = closestPointOnSegment(other.pos, b.pos, pocketTarget);
        if (dist(other.pos, cp) < BALL_RADIUS * 2 + 2) {
          corridorBlocked = true;
          break;
        }
      }
      if (corridorBlocked) continue;

      // Score & scratch-avoidance spin
      let score = Math.pow(cosCut, 2.0) * 130 - dCue * 0.045 - dPocket * 0.065;
      let spin: CueSpin = { x: 0, y: 0 };

      if (isScratchRisk(ray.ghostPos, ray.cueDeflectDir, pockets)) {
        if (difficulty === 'medium' || difficulty === 'hard') {
          spin = { x: 0, y: cosCut > 0.75 ? -0.55 : 0.45 };
          score -= 22;
        } else {
          score -= 55;
        }
      }

      // Calibrate speed to the progressive Playing Cue stroke curve
      const playSpec = CUE_TYPE_SPECS.play;
      const desiredSpeed = clamp(
        260 + (dCue + dPocket * 1.15) * 0.52 / Math.max(0.55, cosCut),
        240,
        playSpec.maxSpeed * 0.92
      );
      const power = clamp(
        Math.pow(
          (desiredSpeed - playSpec.minSpeed) / (playSpec.maxSpeed - playSpec.minSpeed),
          1 / playSpec.powerExponent
        ),
        0.25,
        0.92
      );

      candidates.push({
        aimAngle: Math.atan2(aimDir.y, aimDir.x),
        power,
        spin,
        cueType: 'play',
        score,
        pocketId: pocket.id,
      });
    }
  }

  let chosen: CandidateShot | null = null;

  if (candidates.length > 0) {
    candidates.sort((a, b) => b.score - a.score);
    if (difficulty === 'easy') {
      const poolSize = Math.min(3, candidates.length);
      chosen = candidates[Math.floor(rng() * poolSize)];
    } else {
      chosen = candidates[0];
    }
  }

  // 3. Fallback: Direct legal contact or 1-rail kick shot
  if (!chosen) {
    for (const b of targetBalls) {
      const baseDir = norm(sub(b.pos, cueBall.pos));
      const perp = { x: -baseDir.y, y: baseDir.x };
      const offsets = [0, BALL_RADIUS * 0.85, -BALL_RADIUS * 0.85];
      for (const off of offsets) {
        const aimPt = add(b.pos, scale(perp, off));
        const dir = norm(sub(aimPt, cueBall.pos));
        const ray = computeAimRay(cueBall.pos, dir, balls, cushions);
        if (ray.hitBall && isLegalTargetBall(state, balls, ray.hitBall.id)) {
          chosen = {
            aimAngle: Math.atan2(dir.y, dir.x),
            power: 0.62,
            spin: { x: 0, y: 0 },
            cueType: 'play',
            score: 10,
          };
          break;
        }
      }
      if (chosen) break;
    }
  }

  // Try Jump Cue over blocker when snookered (medium/hard AI)
  if (!chosen && (difficulty === 'medium' || difficulty === 'hard')) {
    for (const b of targetBalls) {
      const dir = norm(sub(b.pos, cueBall.pos));
      for (const jumpPwr of [0.42, 0.58, 0.74]) {
        const preview = computeJumpPreview(cueBall.pos, dir, jumpPwr, balls, cushions);
        if (
          preview.clearsObstacle &&
          !preview.landsOffTable &&
          preview.postLandingGhost.hitBall?.id === b.id
        ) {
          chosen = {
            aimAngle: Math.atan2(dir.y, dir.x),
            power: jumpPwr,
            spin: { x: 0, y: 0 },
            cueType: 'jump',
            score: 8,
          };
          break;
        }
      }
      if (chosen) break;
    }
  }

  if (!chosen) {
    // 1-rail kick sweep (96 angles)
    const steps = 96;
    for (let i = 0; i < steps; i++) {
      const angle = (i / steps) * Math.PI * 2;
      const dir = { x: Math.cos(angle), y: Math.sin(angle) };
      const ray = computeAimRay(cueBall.pos, dir, balls, cushions);
      if (!ray.hitBall && ray.hitRailNormal) {
        const n = ray.hitRailNormal;
        const reflected = norm(sub(dir, scale(n, 2 * dot(dir, n))));
        const ray2 = computeAimRay(ray.ghostPos, reflected, balls, cushions);
        if (ray2.hitBall && isLegalTargetBall(state, balls, ray2.hitBall.id)) {
          chosen = {
            aimAngle: angle,
            power: 0.74,
            spin: { x: 0, y: 0 },
            cueType: 'play',
            score: 5,
          };
          break;
        }
      }
    }
  }

  if (!chosen) {
    const fallbackAngle =
      targetBalls.length > 0
        ? Math.atan2(
            targetBalls[0].pos.y - cueBall.pos.y,
            targetBalls[0].pos.x - cueBall.pos.x
          )
        : 0;
    chosen = {
      aimAngle: fallbackAngle,
      power: 0.58,
      spin: { x: 0, y: 0 },
      cueType: 'play',
      score: 0,
    };
  }

  const needsCallPocket = isPlayerOnEightBall(state, balls, 2);
  const calledPocketId = needsCallPocket ? chosen.pocketId ?? 'TL' : null;

  // 4. Difficulty-calibrated noise
  if (difficulty === 'easy') {
    return {
      aimAngle: chosen.aimAngle + (rng() - 0.5) * 0.085,
      power: clamp(chosen.power + (rng() - 0.5) * 0.22, 0.2, 0.95),
      spin: { x: 0, y: 0 },
      cueType: chosen.cueType,
      calledPocketId,
    };
  }
  if (difficulty === 'medium') {
    return {
      aimAngle: chosen.aimAngle + (rng() - 0.5) * 0.024,
      power: clamp(chosen.power + (rng() - 0.5) * 0.1, 0.2, 0.95),
      spin: chosen.spin,
      cueType: chosen.cueType,
      calledPocketId,
    };
  }
  return {
    aimAngle: chosen.aimAngle + (rng() - 0.5) * 0.005,
    power: clamp(chosen.power + (rng() - 0.5) * 0.03, 0.2, 0.95),
    spin: chosen.spin,
    cueType: chosen.cueType,
    calledPocketId,
  };
}
