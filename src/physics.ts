import {
  BALL_RADIUS,
  BALL_RESTITUTION,
  CUE_SKINS,
  CUE_TYPE_SPECS,
  CUSHION_RESTITUTION,
  CUSHION_TANGENTIAL_DAMP,
  FELT_BOTTOM,
  FELT_LEFT,
  FELT_RIGHT,
  FELT_TOP,
  GRAVITY_Z,
  MAX_SHOT_SPEED,
  OUTER_CLAMP_BOTTOM,
  OUTER_CLAMP_LEFT,
  OUTER_CLAMP_RIGHT,
  OUTER_CLAMP_TOP,
  RAIL_HEIGHT_Z,
  ROLL_DECEL,
  ROLL_DRAG,
  ROLL_SPEED_THRESHOLD,
  SLIDE_DECEL,
  SLIDE_DRAG,
  STOP_SPEED,
  SUBSTEPS,
  TABLE_CENTER_X,
  TABLE_MODELS,
} from './constants';
import {
  add,
  clamp,
  closestPointOnSegment,
  dist,
  dot,
  len,
  lenSq,
  norm,
  rotateQuatByAngularVel,
  scale,
  sub,
} from './math';
import type {
  AimRayResult,
  Ball,
  CueSkinId,
  CueSpin,
  CueType,
  CushionSegment,
  PhysicsCallbacks,
  Pocket,
  ShotEvents,
  TableModelId,
  Vec2,
} from './types';

export function clampSpinToDisk(spin: CueSpin): CueSpin {
  const m = Math.hypot(spin.x, spin.y);
  if (m <= 1) {
    return { x: spin.x, y: spin.y };
  }
  return { x: spin.x / m, y: spin.y / m };
}

export function clampSpinForCueType(
  spin: CueSpin,
  cueType: CueType = 'play'
): CueSpin {
  const spec = CUE_TYPE_SPECS[cueType];
  const yClamped = cueType === 'jump' ? Math.max(-0.12, spin.y) : spin.y;
  const xClamped = spin.x;
  const m = Math.hypot(xClamped, yClamped);
  if (m <= spec.maxSpinRadius) {
    return { x: xClamped, y: yClamped };
  }
  const ratio = spec.maxSpinRadius / m;
  return { x: xClamped * ratio, y: yClamped * ratio };
}

export function computeCueShotSpeed(
  power01: number,
  cueType: CueType = 'play'
): number {
  const spec = CUE_TYPE_SPECS[cueType];
  const p = clamp(power01, 0, 1);
  return spec.minSpeed + Math.pow(p, spec.powerExponent) * (spec.maxSpeed - spec.minSpeed);
}

/**
 * Computes cue-ball squirt ("độ bạt") angle in radians.
 * Striking Right English (spinX > 0) pushes the ball slightly Left (< 0 angle in screen coords),
 * so players must aim slightly to the Right ("trừ phê sang phải") to compensate.
 */
export function computeSquirtAngle(
  spinX: number,
  power01: number,
  cueSkin: CueSkinId = 'classic',
  cueType: CueType = 'play'
): number {
  const skin = CUE_SKINS[cueSkin] ?? CUE_SKINS.classic;
  const spec = CUE_TYPE_SPECS[cueType];
  const maxRad = (skin.maxDeflectionDeg * spec.deflectionMult * Math.PI) / 180;
  const powerFactor = 0.28 + 0.72 * Math.pow(clamp(power01, 0, 1), 0.85);
  return -clamp(spinX, -1, 1) * maxRad * powerFactor;
}

export function applyCueShot(
  cueBall: Ball,
  aimAngle: number,
  speed: number,
  spin: CueSpin = { x: 0, y: 0 },
  cueSkin: CueSkinId = 'classic',
  cueType: CueType = 'play'
): void {
  const spec = CUE_TYPE_SPECS[cueType];
  const s = clampSpinForCueType(spin, cueType);
  const skin = CUE_SKINS[cueSkin] ?? CUE_SKINS.classic;
  const power01 = clamp(
    (speed - spec.minSpeed) / Math.max(1, spec.maxSpeed - spec.minSpeed),
    0,
    1
  );
  const squirt = computeSquirtAngle(s.x, power01, cueSkin, cueType);
  const launchAngle = aimAngle + squirt;
  const launchDir = { x: Math.cos(launchAngle), y: Math.sin(launchAngle) };

  cueBall.vel.x = launchDir.x * speed;
  cueBall.vel.y = launchDir.y * speed;
  if (cueType === 'jump') {
    cueBall.z = 0.5;
    cueBall.vz = 275 + power01 * 335;
  } else {
    cueBall.z = 0;
    cueBall.vz = 0;
  }
  const followFactor = s.y >= 0 ? 1.45 : 1.55;
  cueBall.spinState = {
    follow: s.y * speed * followFactor * skin.spinEfficiency,
    side: s.x * speed * 0.62 * skin.spinEfficiency,
    followDir: { ...launchDir },
    activeFollow: 0,
    hasHitBall: false,
  };
}

export function areAllBallsStopped(balls: Ball[]): boolean {
  for (const ball of balls) {
    if (ball.pocketed) continue;
    if (ball.vel.x !== 0 || ball.vel.y !== 0) {
      return false;
    }
    if ((ball.z ?? 0) > 0.01 || Math.abs(ball.vz ?? 0) > 0.01) {
      return false;
    }
    if (
      ball.spinState &&
      ball.spinState.hasHitBall &&
      Math.abs(ball.spinState.activeFollow) > 1.5
    ) {
      return false;
    }
  }
  return true;
}

export function stepPhysics(
  balls: Ball[],
  pockets: Pocket[],
  cushions: CushionSegment[],
  dt: number,
  events: ShotEvents,
  callbacks?: PhysicsCallbacks,
  tableModel: TableModelId = 'aplus'
): boolean {
  const tableSpec = TABLE_MODELS[tableModel] ?? TABLE_MODELS.aplus;
  const cushionRestitution = tableSpec.cushionRestitution ?? CUSHION_RESTITUTION;
  const frictionMult = tableSpec.clothFrictionMult ?? 1;
  const clampedDt = Math.min(Math.max(dt, 0), 1 / 30);
  const subDt = clampedDt / SUBSTEPS;

  // Track which ball-cushion pair already bounced during this step to avoid double-counting
  const railHitThisStep = new Set<string>();

  const capturePocketedBall = (ball: Ball): boolean => {
    if (ball.pocketed) return false;
    if ((ball.z ?? 0) >= 15) return false;
    const inThroat =
      ball.pos.x < FELT_LEFT - 4 ||
      ball.pos.x > FELT_RIGHT + 4 ||
      ball.pos.y < FELT_TOP - 4 ||
      ball.pos.y > FELT_BOTTOM + 4;
    for (const pocket of pockets) {
      const d = dist(ball.pos, pocket.pos);
      if (d < pocket.radius || (inThroat && d < pocket.radius + 5)) {
        ball.pocketed = true;
        ball.vel.x = 0;
        ball.vel.y = 0;
        ball.z = 0;
        ball.vz = 0;
        ball.spinState = undefined;
        if (ball.isCue) {
          events.cuePocketed = true;
        } else {
          if (ball.isEight) {
            events.eightPocketId = pocket.id;
          }
          if (!events.pocketedByPocket) {
            events.pocketedByPocket = {};
          }
          events.pocketedByPocket[ball.id] = pocket.id;
          ball.pocketAnim = {
            pocketPos: { x: pocket.pos.x, y: pocket.pos.y },
            startPos: { x: ball.pos.x, y: ball.pos.y },
            progress: 0,
          };
          if (!events.pocketedBallIds.includes(ball.id)) {
            events.pocketedBallIds.push(ball.id);
          }
        }
        callbacks?.onPocket?.(ball);
        return true;
      }
    }
    return false;
  };

  for (let s = 0; s < SUBSTEPS; s++) {
    // 1. Integrate positions & evolve pre-contact spin on worsted cloth
    for (const ball of balls) {
      if (ball.pocketed) continue;

      if (ball.spinState && !ball.spinState.hasHitBall) {
        if ((ball.z ?? 0) <= 2) {
          const speedNow = Math.hypot(ball.vel.x, ball.vel.y);
          if (speedNow > 1) {
            const naturalRoll = speedNow;
            const diffRoll = naturalRoll - ball.spinState.follow;
            const maxStep = SLIDE_DECEL * 1.55 * frictionMult * subDt;
            if (Math.abs(diffRoll) <= maxStep) {
              ball.spinState.follow = naturalRoll;
            } else {
              ball.spinState.follow += Math.sign(diffRoll) * maxStep;
            }
          }
          ball.spinState.side *= Math.max(0, 1 - 0.28 * frictionMult * subDt);
        }
      }

      // 1b. 3D parabolic jump height integration
      if ((ball.z ?? 0) > 0 || (ball.vz ?? 0) !== 0) {
        ball.z = (ball.z ?? 0) + (ball.vz ?? 0) * subDt;
        ball.vz = (ball.vz ?? 0) - GRAVITY_Z * subDt;
        if (ball.z <= 0) {
          ball.z = 0;
          const impactVz = -(ball.vz ?? 0);
          if (impactVz * 0.36 > 65) {
            ball.vz = impactVz * 0.36;
            ball.vel.x *= 0.92;
            ball.vel.y *= 0.92;
          } else {
            ball.vz = 0;
          }
          if (impactVz > 85) {
            callbacks?.onJumpLand?.(impactVz);
          }
        }
      }

      // Subtle slate-lip gravity roll-in for grounded balls balanced right on pocket edge
      if ((ball.z ?? 0) < 4) {
        for (const pocket of pockets) {
          const isSide = pocket.id === 'TC' || pocket.id === 'BC';
          if (isSide) {
            if (Math.abs(ball.pos.x - TABLE_CENTER_X) >= tableSpec.sideJaw) continue;
            const pastRailEdge =
              pocket.id === 'TC'
                ? ball.pos.y < FELT_TOP + BALL_RADIUS - 0.8
                : ball.pos.y > FELT_BOTTOM - BALL_RADIUS + 0.8;
            if (!pastRailEdge) continue;
          }
          const dx = pocket.pos.x - ball.pos.x;
          const dy = pocket.pos.y - ball.pos.y;
          const d = Math.hypot(dx, dy);
          const maxLipDist = pocket.radius + (isSide ? 5.0 : 5.2);
          if (d >= pocket.radius && d < maxLipDist && d > 1e-4) {
            ball.vel.x += (dx / d) * 270 * subDt;
            ball.vel.y += (dy / d) * 270 * subDt;
          }
        }
      }

      const speed = Math.hypot(ball.vel.x, ball.vel.y);
      if (speed > 0) {
        // Subtle pre-contact cloth swerve back toward the English side on grounded slower shots
        if (
          (ball.z ?? 0) <= 2 &&
          ball.spinState &&
          !ball.spinState.hasHitBall &&
          Math.abs(ball.spinState.side) > 5 &&
          speed > 20
        ) {
          const velDirX = ball.vel.x / speed;
          const velDirY = ball.vel.y / speed;
          const rightX = -velDirY;
          const rightY = velDirX;
          const swerveAccel =
            ball.spinState.side *
            0.025 *
            clamp(1 - speed / (MAX_SHOT_SPEED * 1.15), 0.15, 0.85);
          ball.vel.x += rightX * swerveAccel * subDt;
          ball.vel.y += rightY * swerveAccel * subDt;
        }

        ball.pos.x += ball.vel.x * subDt;
        ball.pos.y += ball.vel.y * subDt;
        ball.rollPhase += (speed * subDt) / ball.radius;
        ball.rollAngle = Math.atan2(ball.vel.y, ball.vel.x);
      }

      // 1c. True 3D quaternion rolling driven by velocity + active cue spin
      if (!ball.quat) {
        ball.quat = [1, 0, 0, 0];
      }
      const rBall = ball.radius;
      let wx = ball.vel.y / rBall;
      let wy = ball.vel.x / rBall;
      let wz = 0;

      if (ball.spinState) {
        wz += ball.spinState.side / (rBall * 0.9);
        if (!ball.spinState.hasHitBall) {
          const extra = (ball.spinState.follow * 1.45) / rBall;
          wx += ball.spinState.followDir.y * extra;
          wy += ball.spinState.followDir.x * extra;
        } else if (Math.abs(ball.spinState.activeFollow) > 1.5) {
          const extra = (ball.spinState.activeFollow * 1.15) / rBall;
          wx += ball.spinState.followDir.y * extra;
          wy += ball.spinState.followDir.x * extra;
        }
      }

      if (Math.abs(wx) + Math.abs(wy) + Math.abs(wz) > 1e-4) {
        ball.quat = rotateQuatByAngularVel(ball.quat, wx, wy, wz, subDt);
      }
    }

    // 2. Pocket capture check (airborne balls clear pockets)
    for (const ball of balls) {
      capturePocketedBall(ball);
    }

    // 3. Cushion collisions & off-table jump foul check
    for (const ball of balls) {
      if (ball.pocketed) continue;

      if ((ball.z ?? 0) > RAIL_HEIGHT_Z) {
        if (
          ball.pos.x < FELT_LEFT - 18 ||
          ball.pos.x > FELT_RIGHT + 18 ||
          ball.pos.y < FELT_TOP - 18 ||
          ball.pos.y > FELT_BOTTOM + 18
        ) {
          ball.pocketed = true;
          ball.vel.x = 0;
          ball.vel.y = 0;
          ball.z = 0;
          ball.vz = 0;
          ball.spinState = undefined;
          if (ball.isCue) {
            events.cuePocketed = true;
            events.jumpedOffTable = true;
          } else if (!events.pocketedBallIds.includes(ball.id)) {
            events.pocketedBallIds.push(ball.id);
          }
          callbacks?.onPocket?.(ball);
        }
        continue;
      }

      for (const seg of cushions) {
        const closest = closestPointOnSegment(ball.pos, seg.a, seg.b);
        const diff = sub(ball.pos, closest);
        const d = len(diff);

        if (d < ball.radius) {
          let n: Vec2;
          if (d > 1e-6) {
            n = scale(diff, 1 / d);
          } else {
            const segDir = norm(sub(seg.b, seg.a));
            n = { x: -segDir.y, y: segDir.x };
          }

          // Resolve overlap
          const overlap = ball.radius - d;
          ball.pos.x += n.x * overlap;
          ball.pos.y += n.y * overlap;

          const vn = dot(ball.vel, n);
          if (vn < 0) {
            const preSpeed = Math.hypot(ball.vel.x, ball.vel.y);
            const impactSpeed = -vn;
            const isKnuckle =
              !seg.isJaw &&
              (dist(closest, seg.a) < 4.0 || dist(closest, seg.b) < 4.0);
            const isPocketMouth = Boolean(seg.isJaw || isKnuckle);

            // Soft neoprene facing absorbs soft/medium pocket-speed hits & stiffens on hard blasts
            const speedFactor = clamp((impactSpeed - 110) / 340, 0, 1);
            const effectiveRestitution = isPocketMouth
              ? cushionRestitution * (0.44 + 0.36 * speedFactor)
              : cushionRestitution;

            let nearestPocket: Pocket | null = null;
            let toPocket: Vec2 = { x: 0, y: 0 };
            let movingIntoPocket = false;
            if (isPocketMouth && pockets.length > 0) {
              let bestD = Infinity;
              for (const p of pockets) {
                const pd = dist(ball.pos, p.pos);
                if (pd < bestD) {
                  bestD = pd;
                  nearestPocket = p;
                }
              }
              if (nearestPocket) {
                toPocket = norm(sub(nearestPocket.pos, ball.pos));
                movingIntoPocket = dot(ball.vel, toPocket) > 0;
              }
            }

            const tangentialDamp =
              isPocketMouth && movingIntoPocket ? 0.988 : CUSHION_TANGENTIAL_DAMP;

            const vtVec = sub(ball.vel, scale(n, vn));
            let newVel = add(
              scale(vtVec, tangentialDamp),
              scale(n, -vn * effectiveRestitution)
            );

            // Rounded cloth-wrapped knuckle forgiveness ONLY at soft pocket speed (< 350 px/s)
            if (
              isPocketMouth &&
              movingIntoPocket &&
              preSpeed < 350 &&
              dot(n, toPocket) > -0.68
            ) {
              const funnelFactor = 1 - preSpeed / 350;
              const funnelMag = 0.22 * funnelFactor * Math.min(preSpeed, 240);
              newVel = add(newVel, scale(toPocket, funnelMag));
              const newSpd = Math.hypot(newVel.x, newVel.y);
              if (newSpd > preSpeed && newSpd > 1e-4) {
                newVel = scale(newVel, preSpeed / newSpd);
              }
            }

            if (ball.spinState && Math.abs(ball.spinState.side) > 3) {
              const rightTangent = { x: n.y, y: -n.x };
              const rawKick =
                ball.spinState.side * 0.36 * clamp(-vn / 420, 0.06, 1.0);
              const maxFrictionKick =
                Math.abs(vn) * (1 + effectiveRestitution) * 0.38;
              const sideBoost = clamp(rawKick, -maxFrictionKick, maxFrictionKick);
              newVel = add(newVel, scale(rightTangent, sideBoost));
              ball.spinState.side *= 0.48;
            }

            if (ball.spinState && !ball.spinState.hasHitBall) {
              const fn = dot(ball.spinState.followDir, n);
              ball.spinState.followDir = norm(
                sub(ball.spinState.followDir, scale(n, 2 * fn))
              );
              ball.spinState.follow *= 0.6;
            }

            ball.vel.x = newVel.x;
            ball.vel.y = newVel.y;
            if ((ball.z ?? 0) > 0) {
              ball.vz = Math.min(ball.vz ?? 0, 0) * 0.3;
            }

            if (events.firstHitBallId !== null && impactSpeed > 15) {
              const key = `${ball.id}:${seg.id}`;
              if (!railHitThisStep.has(key)) {
                railHitThisStep.add(key);
                events.railHitsAfterContact += 1;
              }
            }
            if (impactSpeed > 18) {
              callbacks?.onCushionHit?.(impactSpeed);
            }
          }
        }
      }

      // Check pocket capture immediately after jaw collision BEFORE outer safety clamp
      if (capturePocketedBall(ball)) continue;

      // Safety outer clamp for grounded/low balls
      if (ball.pos.x < OUTER_CLAMP_LEFT) {
        ball.pos.x = OUTER_CLAMP_LEFT;
        ball.vel.x = Math.abs(ball.vel.x) * cushionRestitution;
      } else if (ball.pos.x > OUTER_CLAMP_RIGHT) {
        ball.pos.x = OUTER_CLAMP_RIGHT;
        ball.vel.x = -Math.abs(ball.vel.x) * cushionRestitution;
      }
      if (ball.pos.y < OUTER_CLAMP_TOP) {
        ball.pos.y = OUTER_CLAMP_TOP;
        ball.vel.y = Math.abs(ball.vel.y) * cushionRestitution;
      } else if (ball.pos.y > OUTER_CLAMP_BOTTOM) {
        ball.pos.y = OUTER_CLAMP_BOTTOM;
        ball.vel.y = -Math.abs(ball.vel.y) * cushionRestitution;
      }

      // Re-check capture after outer clamp so a ball cannot bounce out of a pocket mouth
      capturePocketedBall(ball);
    }

    // 4. 3D Sphere-to-sphere ball collisions (airborne cue hops cleanly over blockers)
    for (let i = 0; i < balls.length; i++) {
      const b1 = balls[i];
      if (b1.pocketed) continue;

      for (let j = i + 1; j < balls.length; j++) {
        const b2 = balls[j];
        if (b2.pocketed) continue;

        const diff = sub(b2.pos, b1.pos);
        const dz = (b2.z ?? 0) - (b1.z ?? 0);
        const d2Sq = lenSq(diff);
        const d3Sq = d2Sq + dz * dz;
        const minDist = b1.radius + b2.radius;

        if (d3Sq < minDist * minDist) {
          const d2 = Math.sqrt(d2Sq);
          const n = d2 > 1e-6 ? scale(diff, 1 / d2) : { x: 1, y: 0 };

          const targetD2 = Math.sqrt(Math.max(0, minDist * minDist - dz * dz));
          const corr = Math.max(0, (targetD2 - d2) * 0.5);
          b1.pos.x -= n.x * corr;
          b1.pos.y -= n.y * corr;
          b2.pos.x += n.x * corr;
          b2.pos.y += n.y * corr;

          const relVel = sub(b2.vel, b1.vel);
          const vn = dot(relVel, n);

          if (vn < 0) {
            if ((b1.isCue || b2.isCue) && events.firstHitBallId === null) {
              events.firstHitBallId = b1.isCue ? b2.id : b1.id;
            }

            const cosElev = dz === 0 ? 1 : clamp(targetD2 / minDist, 0.45, 1);
            const jImp = -(1 + BALL_RESTITUTION) * vn * 0.5 * cosElev;
            b1.vel.x -= n.x * jImp;
            b1.vel.y -= n.y * jImp;
            b2.vel.x += n.x * jImp;
            b2.vel.y += n.y * jImp;

            if ((b1.z ?? 0) > 0) b1.vz = -Math.abs(b1.vz ?? 0) * 0.3;
            if ((b2.z ?? 0) > 0) b2.vz = -Math.abs(b2.vz ?? 0) * 0.3;

            const cue =
              b1.isCue && b1.spinState && !b1.spinState.hasHitBall
                ? b1
                : b2.isCue && b2.spinState && !b2.spinState.hasHitBall
                  ? b2
                  : null;
            if (cue && cue.spinState) {
              const other = cue === b1 ? b2 : b1;
              const contactNormalFromCue = cue === b1 ? n : scale(n, -1);

              cue.spinState.hasHitBall = true;
              const vPostAlong = dot(cue.vel, cue.spinState.followDir);
              const rawActiveFollow = 0.33 * (cue.spinState.follow - vPostAlong);
              cue.spinState.activeFollow =
                Math.abs(rawActiveFollow) < 6 ? 0 : rawActiveFollow;
              cue.spinState.follow = 0;

              const tangent = {
                x: -contactNormalFromCue.y,
                y: contactNormalFromCue.x,
              };
              const relSpeed = Math.max(1, len(relVel));
              const contactFullness = clamp(-vn / relSpeed, 0.15, 1);
              const maxThrow = Math.abs(vn) * 0.06;
              const throwMag = clamp(
                -cue.spinState.side * 0.022 * contactFullness,
                -maxThrow,
                maxThrow
              );
              other.vel.x += tangent.x * throwMag;
              other.vel.y += tangent.y * throwMag;
              cue.spinState.side *= 0.72;
            }

            const impactSpeed = -vn * cosElev;
            if (impactSpeed > 12) {
              callbacks?.onBallHit?.(impactSpeed);
            }
            if (impactSpeed > 480) {
              callbacks?.onHardBallHit?.(
                scale(add(b1.pos, b2.pos), 0.5),
                impactSpeed
              );
            }
          }
        }
      }
    }

    // 5. Post-contact follow/draw cloth grip + two-stage friction (air drag while airborne)
    for (const ball of balls) {
      if (ball.pocketed) continue;

      if ((ball.z ?? 0) > 2) {
        const airFactor = Math.max(0, 1 - 0.04 * subDt);
        ball.vel.x *= airFactor;
        ball.vel.y *= airFactor;
        continue;
      }

      if (
        ball.spinState &&
        ball.spinState.hasHitBall &&
        Math.abs(ball.spinState.activeFollow) > 1.5
      ) {
        const transfer =
          ball.spinState.activeFollow * Math.min(1, 10 * frictionMult * subDt);
        ball.vel.x += ball.spinState.followDir.x * transfer;
        ball.vel.y += ball.spinState.followDir.y * transfer;
        ball.spinState.activeFollow -= transfer;
      }

      const speed = Math.hypot(ball.vel.x, ball.vel.y);
      if (speed === 0) continue;

      let newSpeed: number;
      if (speed > ROLL_SPEED_THRESHOLD) {
        newSpeed =
          speed * Math.max(0, 1 - SLIDE_DRAG * frictionMult * subDt) -
          SLIDE_DECEL * frictionMult * subDt;
      } else {
        newSpeed =
          speed * Math.max(0, 1 - ROLL_DRAG * frictionMult * subDt) -
          ROLL_DECEL * frictionMult * subDt;
      }

      const hasPendingFollow =
        ball.spinState &&
        ball.spinState.hasHitBall &&
        Math.abs(ball.spinState.activeFollow) > 1.5;

      if (newSpeed <= STOP_SPEED && !hasPendingFollow) {
        ball.vel.x = 0;
        ball.vel.y = 0;
      } else if (newSpeed > 0) {
        const ratio = newSpeed / speed;
        ball.vel.x *= ratio;
        ball.vel.y *= ratio;
      }
    }
  }

  // Advance pocket animation & subtle tumble for pocketed balls
  for (const ball of balls) {
    if (ball.pocketed && ball.pocketAnim && ball.pocketAnim.progress < 1) {
      ball.pocketAnim.progress = Math.min(1, ball.pocketAnim.progress + clampedDt * 4.5);
      ball.quat = rotateQuatByAngularVel(
        ball.quat ?? [1, 0, 0, 0],
        Math.sin(ball.rollAngle) * 7,
        Math.cos(ball.rollAngle) * 7,
        0,
        clampedDt
      );
      if (ball.pocketAnim.progress >= 1) {
        ball.pocketAnim = undefined;
      }
    }
  }

  const stopped = areAllBallsStopped(balls);
  if (stopped) {
    for (const ball of balls) {
      ball.spinState = undefined;
    }
  }
  return stopped;
}

/**
 * Ray-circle intersection returning smallest positive t, or null.
 */
function rayCircleIntersect(
  origin: Vec2,
  dir: Vec2,
  center: Vec2,
  radius: number
): number | null {
  const ocX = origin.x - center.x;
  const ocY = origin.y - center.y;
  const b = ocX * dir.x + ocY * dir.y;
  const c = ocX * ocX + ocY * ocY - radius * radius;
  const disc = b * b - c;
  if (disc < 0) return null;
  const sqrtD = Math.sqrt(disc);
  const t1 = -b - sqrtD;
  if (t1 > 1e-4) return t1;
  const t2 = -b + sqrtD;
  if (t2 > 1e-4) return t2;
  return null;
}

/**
 * Swept-circle distance against a cushion segment using capsule distance test.
 */
function rayCapsuleSegmentDistance(
  origin: Vec2,
  dir: Vec2,
  seg: CushionSegment,
  radius: number,
  maxDist: number
): { t: number; normal: Vec2 } | null {
  let bestT = maxDist + 1;
  let bestNormal: Vec2 | null = null;

  for (const pt of [seg.a, seg.b]) {
    const tEnd = rayCircleIntersect(origin, dir, pt, radius);
    if (tEnd !== null && tEnd < bestT) {
      bestT = tEnd;
      const hitCenter = add(origin, scale(dir, tEnd));
      bestNormal = norm(sub(hitCenter, pt));
    }
  }

  const segVec = sub(seg.b, seg.a);
  const segLen = len(segVec);
  if (segLen > 1e-6) {
    const tangent = scale(segVec, 1 / segLen);
    const baseNormal = { x: -tangent.y, y: tangent.x };

    for (const sign of [1, -1]) {
      const n = scale(baseNormal, sign);
      const denom = dot(dir, n);
      if (denom >= -1e-6) continue;

      const offsetA = add(seg.a, scale(n, radius));
      const tLine = dot(sub(offsetA, origin), n) / denom;
      if (tLine <= 1e-4 || tLine >= bestT) continue;

      const hitCenter = add(origin, scale(dir, tLine));
      const proj = dot(sub(hitCenter, offsetA), tangent);
      if (proj >= 0 && proj <= segLen) {
        bestT = tLine;
        bestNormal = n;
      }
    }
  }

  if (bestNormal && bestT <= maxDist) {
    return { t: bestT, normal: bestNormal };
  }
  return null;
}

export function computeAimRay(
  cuePos: Vec2,
  rawDir: Vec2,
  balls: Ball[],
  cushions: CushionSegment[],
  spin: CueSpin = { x: 0, y: 0 }
): AimRayResult {
  const dir = norm(rawDir);
  if (lenSq(dir) < 1e-8) {
    return {
      ghostPos: { ...cuePos },
      hitBall: null,
      targetDir: null,
      cueDeflectDir: null,
      hitRailNormal: null,
      distance: 0,
      cueCurvePoints: [],
    };
  }

  const maxRayDist = 1400;
  let bestBallT = Infinity;
  let hitBall: Ball | null = null;

  for (const ball of balls) {
    if (ball.isCue || ball.pocketed) continue;
    const t = rayCircleIntersect(cuePos, dir, ball.pos, BALL_RADIUS * 2);
    if (t !== null && t < bestBallT) {
      bestBallT = t;
      hitBall = ball;
    }
  }

  let bestRailT = maxRayDist;
  let bestRailNormal: Vec2 | null = null;

  for (const seg of cushions) {
    const res = rayCapsuleSegmentDistance(cuePos, dir, seg, BALL_RADIUS, bestRailT);
    if (res && res.t < bestRailT) {
      bestRailT = res.t;
      bestRailNormal = res.normal;
    }
  }

  if (hitBall && bestBallT <= bestRailT) {
    const ghostPos = add(cuePos, scale(dir, bestBallT));
    const targetDir = norm(sub(hitBall.pos, ghostPos));

    const vn = dot(dir, targetDir);
    const vTan = sub(dir, scale(targetDir, vn));
    const cueDeflectDir = lenSq(vTan) > 1e-4 ? norm(vTan) : null;

    // Predicted curved follow/draw path matching rigid-body (follow - vPostAlong) delta
    const cueCurvePoints: Vec2[] = [];
    if (Math.abs(spin.y) > 0.04) {
      const vPostAlong = Math.max(0, 1 - vn * vn);
      const spinTarget = spin.y * (spin.y >= 0 ? 1.45 : 1.55);
      const followDelta = 0.33 * (spinTarget - vPostAlong);
      const vSpin = scale(dir, followDelta);
      if (Math.abs(followDelta) > 0.04) {
        for (let i = 0; i <= 6; i++) {
          const t = i / 6;
          const px = clamp(
            ghostPos.x + vTan.x * (72 * t) + vSpin.x * (120 * t * t),
            FELT_LEFT + BALL_RADIUS,
            FELT_RIGHT - BALL_RADIUS
          );
          const py = clamp(
            ghostPos.y + vTan.y * (72 * t) + vSpin.y * (120 * t * t),
            FELT_TOP + BALL_RADIUS,
            FELT_BOTTOM - BALL_RADIUS
          );
          cueCurvePoints.push({ x: px, y: py });
        }
      }
    }

    return {
      ghostPos,
      hitBall,
      targetDir,
      cueDeflectDir,
      hitRailNormal: null,
      distance: bestBallT,
      cueCurvePoints,
    };
  }

  const ghostPos = add(cuePos, scale(dir, bestRailT));
  const cueCurvePoints: Vec2[] = [];

  if (bestRailNormal && Math.abs(spin.x) > 0.05) {
    const dn = dot(dir, bestRailNormal);
    const reflected = sub(dir, scale(bestRailNormal, 2 * dn));
    const rightTangent = { x: bestRailNormal.y, y: -bestRailNormal.x };
    const englishDir = norm(add(reflected, scale(rightTangent, spin.x * 0.26)));
    const endPt = {
      x: clamp(
        ghostPos.x + englishDir.x * 95,
        FELT_LEFT + BALL_RADIUS,
        FELT_RIGHT - BALL_RADIUS
      ),
      y: clamp(
        ghostPos.y + englishDir.y * 95,
        FELT_TOP + BALL_RADIUS,
        FELT_BOTTOM - BALL_RADIUS
      ),
    };
    cueCurvePoints.push({ ...ghostPos }, endPt);
  }

  return {
    ghostPos,
    hitBall: null,
    targetDir: null,
    cueDeflectDir: null,
    hitRailNormal: bestRailNormal,
    distance: bestRailT,
    cueCurvePoints,
  };
}

export interface JumpPreviewResult {
  landingPos: Vec2;
  landsOffTable: boolean;
  clearsObstacle: boolean;
  postLandingGhost: AimRayResult;
}

export interface PocketCheatInfo {
  pocketId: Pocket['id'];
  jawLeft: Vec2;
  jawRight: Vec2;
  entryPoint: Vec2;
  cheatRatio: number; // -1..+1 relative to shooter's left/right along targetDir (0 = dead center)
  zone: 'center' | 'cheat_left' | 'cheat_right' | 'tight_knuckle';
}

function raySegmentIntersect(
  origin: Vec2,
  dir: Vec2,
  a: Vec2,
  b: Vec2
): { t: number; point: Vec2 } | null {
  const seg = sub(b, a);
  const denom = dir.x * seg.y - dir.y * seg.x;
  if (Math.abs(denom) < 1e-6) return null;
  const ao = sub(a, origin);
  const t = (ao.x * seg.y - ao.y * seg.x) / denom;
  const u = (ao.x * dir.y - ao.y * dir.x) / denom;
  if (t > 1e-4 && u >= -0.35 && u <= 1.35) {
    return { t, point: add(origin, scale(dir, t)) };
  }
  return null;
}

export function evaluatePocketCheatEntry(
  ballPos: Vec2,
  rawTargetDir: Vec2,
  balls: Ball[],
  pockets: Pocket[],
  cushions: CushionSegment[],
  tableModel: TableModelId = 'aplus',
  excludeBallId?: number
): PocketCheatInfo | null {
  const targetDir = norm(rawTargetDir);
  if (lenSq(targetDir) < 1e-8) return null;

  const spec = TABLE_MODELS[tableModel] ?? TABLE_MODELS.aplus;
  const cj = spec.cornerJaw;
  const sj = spec.sideJaw;

  const mouths: Record<Pocket['id'], [Vec2, Vec2]> = {
    TL: [
      { x: FELT_LEFT, y: FELT_TOP + cj },
      { x: FELT_LEFT + cj, y: FELT_TOP },
    ],
    TC: [
      { x: TABLE_CENTER_X - sj, y: FELT_TOP },
      { x: TABLE_CENTER_X + sj, y: FELT_TOP },
    ],
    TR: [
      { x: FELT_RIGHT - cj, y: FELT_TOP },
      { x: FELT_RIGHT, y: FELT_TOP + cj },
    ],
    BL: [
      { x: FELT_LEFT, y: FELT_BOTTOM - cj },
      { x: FELT_LEFT + cj, y: FELT_BOTTOM },
    ],
    BC: [
      { x: TABLE_CENTER_X - sj, y: FELT_BOTTOM },
      { x: TABLE_CENTER_X + sj, y: FELT_BOTTOM },
    ],
    BR: [
      { x: FELT_RIGHT - cj, y: FELT_BOTTOM },
      { x: FELT_RIGHT, y: FELT_BOTTOM - cj },
    ],
  };

  let best: { t: number; info: PocketCheatInfo } | null = null;

  for (const pocket of pockets) {
    const pair = mouths[pocket.id];
    if (!pair) continue;
    const [rawA, rawB] = pair;
    // Skip pockets facing away from the object ball travel direction
    const toPocket = sub(pocket.pos, ballPos);
    if (dot(targetDir, toPocket) <= 0) continue;

    const hit = raySegmentIntersect(ballPos, targetDir, rawA, rawB);
    if (!hit) continue;

    // Order left/right from the shooter's viewpoint looking along targetDir
    // In screen coords (Y down), cross(dir, v) < 0 is LEFT and > 0 is RIGHT
    const crossA =
      targetDir.x * (rawA.y - hit.point.y) - targetDir.y * (rawA.x - hit.point.x);
    const crossB =
      targetDir.x * (rawB.y - hit.point.y) - targetDir.y * (rawB.x - hit.point.x);
    const jawLeft = crossA <= crossB ? rawA : rawB;
    const jawRight = crossA <= crossB ? rawB : rawA;

    const mouthVec = sub(jawRight, jawLeft);
    const mouthWidth = len(mouthVec);
    if (mouthWidth < 1e-4) continue;
    const mouthCenter = scale(add(jawLeft, jawRight), 0.5);
    const mouthAxis = scale(mouthVec, 1 / mouthWidth);
    const signedOffset = dot(sub(hit.point, mouthCenter), mouthAxis);
    const usableHalf = Math.max(4, mouthWidth * 0.5 - BALL_RADIUS);
    const cheatRatio = signedOffset / usableHalf;

    if (Math.abs(cheatRatio) > 1.3) continue;

    // Ensure no other unpocketed ball blocks the path before entering the mouth
    let blocked = false;
    for (const b of balls) {
      if (b.pocketed || b.id === excludeBallId || b.isCue) continue;
      const tb = rayCircleIntersect(ballPos, targetDir, b.pos, BALL_RADIUS * 2 - 1);
      if (tb !== null && tb < hit.t) {
        blocked = true;
        break;
      }
    }
    if (blocked) continue;

    // Ensure no straight mid-rail cushion blocks the ray significantly before the mouth
    for (const seg of cushions) {
      if (seg.isJaw) continue;
      const res = rayCapsuleSegmentDistance(ballPos, targetDir, seg, BALL_RADIUS - 0.5, hit.t - 3);
      if (res && res.t < hit.t - 3) {
        const nearEnd =
          dist(add(ballPos, scale(targetDir, res.t)), seg.a) < BALL_RADIUS + 4 ||
          dist(add(ballPos, scale(targetDir, res.t)), seg.b) < BALL_RADIUS + 4;
        if (!nearEnd) {
          blocked = true;
          break;
        }
      }
    }
    if (blocked) continue;

    let zone: PocketCheatInfo['zone'];
    if (Math.abs(cheatRatio) <= 0.32) zone = 'center';
    else if (Math.abs(cheatRatio) <= 0.94) zone = cheatRatio < 0 ? 'cheat_left' : 'cheat_right';
    else zone = 'tight_knuckle';

    if (!best || hit.t < best.t) {
      best = {
        t: hit.t,
        info: {
          pocketId: pocket.id,
          jawLeft,
          jawRight,
          entryPoint: hit.point,
          cheatRatio,
          zone,
        },
      };
    }
  }

  return best ? best.info : null;
}

export function computeJumpPreview(
  cuePos: Vec2,
  rawDir: Vec2,
  power01: number,
  balls: Ball[],
  cushions: CushionSegment[]
): JumpPreviewResult {
  const dir = norm(rawDir);
  const p = clamp(power01, 0, 1);
  const speed = computeCueShotSpeed(p, 'jump');
  const vz0 = 275 + p * 335;
  const tLand = (2 * vz0) / GRAVITY_Z;
  const dLand = speed * tLand * 0.98;

  // Sample flight curve to detect clipping low/close balls before reaching clearance
  let clearsObstacle = true;
  const steps = 28;
  for (let i = 1; i <= steps; i++) {
    const t = (i / steps) * tLand;
    const d = speed * t * 0.98;
    const z = 0.5 + vz0 * t - 0.5 * GRAVITY_Z * t * t;
    const px = cuePos.x + dir.x * d;
    const py = cuePos.y + dir.y * d;
    for (const ball of balls) {
      if (ball.isCue || ball.pocketed) continue;
      const dx = px - ball.pos.x;
      const dy = py - ball.pos.y;
      const d3Sq = dx * dx + dy * dy + z * z;
      if (d3Sq < (BALL_RADIUS * 2) * (BALL_RADIUS * 2)) {
        clearsObstacle = false;
        break;
      }
    }
    if (!clearsObstacle) break;
  }

  const landingPos = {
    x: cuePos.x + dir.x * dLand,
    y: cuePos.y + dir.y * dLand,
  };
  const landsOffTable =
    landingPos.x < FELT_LEFT ||
    landingPos.x > FELT_RIGHT ||
    landingPos.y < FELT_TOP ||
    landingPos.y > FELT_BOTTOM;

  const clampedLanding = {
    x: clamp(landingPos.x, FELT_LEFT + BALL_RADIUS, FELT_RIGHT - BALL_RADIUS),
    y: clamp(landingPos.y, FELT_TOP + BALL_RADIUS, FELT_BOTTOM - BALL_RADIUS),
  };

  const postLandingGhost = computeAimRay(clampedLanding, dir, balls, cushions);

  return {
    landingPos,
    landsOffTable,
    clearsObstacle,
    postLandingGhost,
  };
}
