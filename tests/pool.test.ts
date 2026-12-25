import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { attachPoolServer, computeEloChange } from '../server/poolServer';
import { chooseAiCuePlacement, chooseAiShot } from '../src/ai';
import {
  BALL_RADIUS,
  FELT_LEFT,
  FELT_RIGHT,
  MAX_SHOT_SPEED,
  MIN_SHOT_SPEED,
  TABLE_CENTER_Y,
  TABLE_MODELS,
} from '../src/constants';
import { dist, quatToBasis } from '../src/math';
import {
  applyCueShot,
  computeAimRay,
  computeCueShotSpeed,
  computeSquirtAngle,
  evaluatePocketCheatEntry,
  stepPhysics,
} from '../src/physics';
import { createInitialGameState, getBallGroup, resolveShot } from '../src/rules';
import {
  createNineBallRack,
  createRackBalls,
  createTenBallRack,
  dealSecretCards,
  getCushions,
  getPockets,
  isValidCuePlacement,
} from '../src/table';
import type { Ball, ServerWsMessage, ShotEvents, TableModelId } from '../src/types';

function emptyEvents(): ShotEvents {
  return {
    firstHitBallId: null,
    pocketedBallIds: [],
    railHitsAfterContact: 0,
    cuePocketed: false,
  };
}

function makeTestBall(id: number, x: number, y: number, vx = 0, vy = 0): Ball {
  return {
    id,
    pos: { x, y },
    vel: { x: vx, y: vy },
    radius: BALL_RADIUS,
    color: '#ffffff',
    isCue: id === 0,
    isStripe: id >= 9 && id <= 15,
    isEight: id === 8,
    pocketed: false,
    rollPhase: 0,
    rollAngle: 0,
  };
}

describe('Table rack setup', () => {
  it('creates 16 balls with 8-ball centered, mixed back corners, and no overlaps', () => {
    const balls = createRackBalls(() => 0.37);
    expect(balls).toHaveLength(16);

    const ids = new Set(balls.map((b) => b.id));
    expect(ids.size).toBe(16);

    // Non-cue balls sorted by position to verify rack layout
    const rack = balls.filter((b) => !b.isCue);
    expect(rack).toHaveLength(15);

    // 8-ball should be at row 2, col 1 (index 0 + 1+2 + 1 = 4)
    expect(rack[4].id).toBe(8);

    // Back corners: row 4 col 0 (index 10) and row 4 col 4 (index 14)
    const g1 = getBallGroup(rack[10].id);
    const g2 = getBallGroup(rack[14].id);
    expect(g1).not.toBeNull();
    expect(g2).not.toBeNull();
    expect(g1).not.toBe(g2);

    // Zero overlaps between any pair of balls
    for (let i = 0; i < balls.length; i++) {
      for (let j = i + 1; j < balls.length; j++) {
        expect(dist(balls[i].pos, balls[j].pos)).toBeGreaterThanOrEqual(BALL_RADIUS * 2 - 0.01);
      }
    }
  });
});

describe('Physics engine', () => {
  const pockets = getPockets();
  const cushions = getCushions();

  it('transfers momentum cleanly in head-on collision without tunneling even at MAX_SHOT_SPEED', () => {
    const cue = makeTestBall(0, 400, TABLE_CENTER_Y, MAX_SHOT_SPEED, 0);
    const target = makeTestBall(1, 460, TABLE_CENTER_Y, 0, 0);
    const events = emptyEvents();

    // Advance one frame at 60Hz (large initial move but sub-stepped)
    stepPhysics([cue, target], pockets, cushions, 1 / 60, events);
    stepPhysics([cue, target], pockets, cushions, 1 / 60, events);

    expect(events.firstHitBallId).toBe(1);
    expect(target.vel.x).toBeGreaterThan(1000);
    expect(target.pos.x).toBeGreaterThan(cue.pos.x);
  });

  it('reflects ball velocity off straight cushions', () => {
    const ball = makeTestBall(0, FELT_RIGHT - BALL_RADIUS - 5, TABLE_CENTER_Y, 600, 0);
    const events = emptyEvents();

    for (let i = 0; i < 6; i++) {
      stepPhysics([ball], pockets, cushions, 1 / 60, events);
    }

    expect(ball.vel.x).toBeLessThan(0);
    expect(ball.pos.x).toBeLessThanOrEqual(FELT_RIGHT - BALL_RADIUS + 0.1);
  });

  it('brings moving balls to a complete stop via friction', () => {
    const ball = makeTestBall(0, 500, TABLE_CENTER_Y, 450, 0);
    const events = emptyEvents();

    let stopped = false;
    for (let i = 0; i < 360; i++) {
      stopped = stepPhysics([ball], pockets, cushions, 1 / 60, events);
      if (stopped) break;
    }

    expect(stopped).toBe(true);
    expect(ball.vel.x).toBe(0);
    expect(ball.vel.y).toBe(0);
    expect(ball.pos.x).toBeGreaterThan(FELT_LEFT);
    expect(ball.pos.x).toBeLessThan(FELT_RIGHT);
  });
});

describe('8-Ball Pool rules engine', () => {
  it('keeps table open and continues shooter turn when pocketing a solid on break', () => {
    const initial = createInitialGameState();
    const balls = createRackBalls(() => 0.5);
    const events: ShotEvents = {
      firstHitBallId: 1,
      pocketedBallIds: [2],
      railHitsAfterContact: 4,
      cuePocketed: false,
    };

    const res = resolveShot(initial, events, balls, balls);
    expect(res.nextState.tableOpen).toBe(true);
    expect(res.nextState.isBreakShot).toBe(false);
    expect(res.nextState.currentPlayer).toBe(1);
    expect(res.nextState.phase).toBe('AIMING');
    expect(res.nextState.foulText).toBeNull();
  });

  it('assigns stripes to current player when pocketing a stripe on post-break open table', () => {
    const state = {
      ...createInitialGameState(),
      isBreakShot: false,
      kitchenOnly: false,
    };
    const balls = createRackBalls(() => 0.5);
    const events: ShotEvents = {
      firstHitBallId: 10,
      pocketedBallIds: [10],
      railHitsAfterContact: 1,
      cuePocketed: false,
    };

    const res = resolveShot(state, events, balls, balls);
    expect(res.nextState.tableOpen).toBe(false);
    expect(res.nextState.players[1].group).toBe('stripes');
    expect(res.nextState.players[2].group).toBe('solids');
    expect(res.nextState.currentPlayer).toBe(1);
    expect(res.nextState.phase).toBe('AIMING');
  });

  it('triggers foul, switches turn, and grants ball-in-hand on scratch', () => {
    const state = {
      ...createInitialGameState(),
      isBreakShot: false,
      kitchenOnly: false,
    };
    const balls = createRackBalls(() => 0.5);
    const events: ShotEvents = {
      firstHitBallId: 3,
      pocketedBallIds: [],
      railHitsAfterContact: 1,
      cuePocketed: true,
    };

    const res = resolveShot(state, events, balls, balls);
    expect(res.nextState.currentPlayer).toBe(2);
    expect(res.nextState.phase).toBe('BALL_IN_HAND');
    expect(res.nextState.foulText).toBeTruthy();
    expect(res.respawnCueBall).toBe(true);
  });

  it('triggers foul and ball-in-hand when hitting wrong group first', () => {
    const state = createInitialGameState();
    state.isBreakShot = false;
    state.tableOpen = false;
    state.kitchenOnly = false;
    state.players[1].group = 'solids';
    state.players[2].group = 'stripes';

    const balls = createRackBalls(() => 0.5);
    const events: ShotEvents = {
      firstHitBallId: 11, // stripe!
      pocketedBallIds: [],
      railHitsAfterContact: 1,
      cuePocketed: false,
    };

    const res = resolveShot(state, events, balls, balls);
    expect(res.nextState.currentPlayer).toBe(2);
    expect(res.nextState.phase).toBe('BALL_IN_HAND');
    expect(res.nextState.foulText).toContain('sai nhóm');
  });

  it('loses immediately when pocketing 8-ball early', () => {
    const state = createInitialGameState();
    state.isBreakShot = false;
    state.tableOpen = false;
    state.players[1].group = 'solids';
    state.players[2].group = 'stripes';

    const balls = createRackBalls(() => 0.5);
    const events: ShotEvents = {
      firstHitBallId: 8,
      pocketedBallIds: [8],
      railHitsAfterContact: 0,
      cuePocketed: false,
    };

    const res = resolveShot(state, events, balls, balls);
    expect(res.nextState.phase).toBe('GAME_OVER');
    expect(res.nextState.winner).toBe(2);
  });

  it('wins when pocketing 8-ball legally after clearing group', () => {
    const state = createInitialGameState();
    state.isBreakShot = false;
    state.tableOpen = false;
    state.players[1].group = 'solids';
    state.players[2].group = 'stripes';

    // Only 8-ball, cue ball, and one stripe remain
    const balls = [
      makeTestBall(0, 300, 300),
      makeTestBall(8, 600, 300),
      makeTestBall(12, 800, 300),
    ];
    const events: ShotEvents = {
      firstHitBallId: 8,
      pocketedBallIds: [8],
      railHitsAfterContact: 0,
      cuePocketed: false,
    };

    const res = resolveShot(state, events, balls, balls);
    expect(res.nextState.phase).toBe('GAME_OVER');
    expect(res.nextState.winner).toBe(1);
  });
});

describe('Cue ball spin & english physics', () => {
  const pockets = getPockets();
  const cushions = getCushions();

  function simulateSpinShot(spinY: number): Ball {
    const cue = makeTestBall(0, 400, TABLE_CENTER_Y);
    const target = makeTestBall(1, 520, TABLE_CENTER_Y);
    const events = emptyEvents();

    applyCueShot(cue, 0, 750, { x: 0, y: spinY });
    for (let i = 0; i < 420; i++) {
      if (stepPhysics([cue, target], pockets, cushions, 1 / 60, events)) break;
    }
    return cue;
  }

  it('produces distinct follow (cule), stun, and backward draw (trô) motion on head-on hit', () => {
    const followCue = simulateSpinShot(1);
    const stunCue = simulateSpinShot(0);
    const drawCue = simulateSpinShot(-1);

    expect(followCue.pos.x).toBeGreaterThan(stunCue.pos.x + 40);
    expect(drawCue.pos.x).toBeLessThan(stunCue.pos.x - 40);
    // Authentic backward pull behind impact point (~490)
    expect(drawCue.pos.x).toBeLessThan(480);
  });

  it('bends cushion rebound angle with left and right english (áp phê)', () => {
    const cueRight = makeTestBall(0, 400, 140);
    const cueLeft = makeTestBall(0, 400, 140);

    // Aim straight North (-PI / 2) into top cushion
    applyCueShot(cueRight, -Math.PI / 2, 600, { x: 1, y: 0 });
    applyCueShot(cueLeft, -Math.PI / 2, 600, { x: -1, y: 0 });

    const evR = emptyEvents();
    const evL = emptyEvents();
    for (let i = 0; i < 20; i++) {
      stepPhysics([cueRight], pockets, cushions, 1 / 60, evR);
      stepPhysics([cueLeft], pockets, cushions, 1 / 60, evL);
    }

    expect(cueRight.vel.y).toBeGreaterThan(0);
    expect(cueLeft.vel.y).toBeGreaterThan(0);
    expect(cueRight.vel.x).toBeGreaterThan(40);
    expect(cueLeft.vel.x).toBeLessThan(-40);
  });

  it('applies higher squirt deflection on classic wooden cue than low-deflection carbon/neon cues', () => {
    const runSquirtShot = (skin: 'classic' | 'carbon' | 'neon') => {
      const cue = makeTestBall(0, 300, TABLE_CENTER_Y);
      applyCueShot(cue, 0, 1100, { x: 0.9, y: 0 }, skin);
      const ev = emptyEvents();
      for (let i = 0; i < 18; i++) {
        stepPhysics([cue], pockets, cushions, 1 / 60, ev);
      }
      return cue;
    };

    const classic = runSquirtShot('classic');
    const carbon = runSquirtShot('carbon');
    const neon = runSquirtShot('neon');

    // Right English squirts Left (< TABLE_CENTER_Y)
    expect(classic.pos.y).toBeLessThan(TABLE_CENTER_Y);
    expect(carbon.pos.y).toBeLessThan(TABLE_CENTER_Y);
    expect(neon.pos.y).toBeLessThan(TABLE_CENTER_Y);

    const classicDef = Math.abs(classic.pos.y - TABLE_CENTER_Y);
    const carbonDef = Math.abs(carbon.pos.y - TABLE_CENTER_Y);
    const neonDef = Math.abs(neon.pos.y - TABLE_CENTER_Y);

    expect(classicDef).toBeGreaterThan(carbonDef * 2.5);
    expect(carbonDef).toBeGreaterThan(neonDef);
  });

  it('allows real-world "trừ phê" aim compensation to hit target ball squarely with full right english', () => {
    const speed = computeCueShotSpeed(0.85, 'play');
    const effPower01 = (speed - 55) / (1080 - 55);
    const squirt = computeSquirtAngle(1, effPower01, 'classic', 'play');

    // Uncompensated straight shot misses left of center (y < TABLE_CENTER_Y)
    const cueRaw = makeTestBall(0, 300, TABLE_CENTER_Y);
    const evRaw = emptyEvents();
    applyCueShot(cueRaw, 0, speed, { x: 1, y: 0 }, 'classic', 'play');
    for (let i = 0; i < 35; i++) {
      stepPhysics([cueRaw], pockets, cushions, 1 / 60, evRaw);
    }
    expect(cueRaw.pos.y).toBeLessThan(TABLE_CENTER_Y - 12);

    // Compensated "trừ phê sang phải" aim hits dead-on target
    const cueComp = makeTestBall(0, 300, TABLE_CENTER_Y);
    const target = makeTestBall(1, 720, TABLE_CENTER_Y);
    const evComp = emptyEvents();
    applyCueShot(cueComp, -squirt, speed, { x: 1, y: 0 }, 'classic', 'play');
    for (let i = 0; i < 45; i++) {
      stepPhysics([cueComp, target], pockets, cushions, 1 / 60, evComp);
    }
    expect(evComp.firstHitBallId).toBe(1);
    expect(Math.abs(target.pos.y - TABLE_CENTER_Y)).toBeLessThan(12);
  });

  it('uses a smooth progressive power curve for playing cue vs high-energy break cue', () => {
    const midPlay = computeCueShotSpeed(0.5, 'play');
    const maxPlay = computeCueShotSpeed(1, 'play');
    const hardBreak = computeCueShotSpeed(0.95, 'break');

    // Mid-range playing stroke stays controlled (< 480 px/s) for positional play
    expect(midPlay).toBeLessThan(480);
    expect(maxPlay).toBeLessThan(1150);
    expect(hardBreak).toBeGreaterThan(1350);
  });

  it('jumps cleanly over a blocking ball with Jump Cue while Playing Cue hits the blocker', () => {
    // Playing cue collides with blocker ball #12 first
    const cuePlay = makeTestBall(0, 300, TABLE_CENTER_Y);
    const blockerPlay = makeTestBall(12, 430, TABLE_CENTER_Y);
    const targetPlay = makeTestBall(1, 620, TABLE_CENTER_Y);
    const evPlay = emptyEvents();
    applyCueShot(cuePlay, 0, computeCueShotSpeed(0.58, 'play'), { x: 0, y: 0 }, 'classic', 'play');
    for (let i = 0; i < 60; i++) {
      stepPhysics([cuePlay, blockerPlay, targetPlay], pockets, cushions, 1 / 60, evPlay);
    }
    expect(evPlay.firstHitBallId).toBe(12);

    // Jump cue rises airborne over blocker #12 and hits target #1 behind it!
    const cueJump = makeTestBall(0, 300, TABLE_CENTER_Y);
    const blockerJump = makeTestBall(12, 430, TABLE_CENTER_Y);
    const targetJump = makeTestBall(1, 620, TABLE_CENTER_Y);
    const evJump = emptyEvents();
    let maxZ = 0;
    applyCueShot(cueJump, 0, computeCueShotSpeed(0.58, 'jump'), { x: 0, y: 0 }, 'classic', 'jump');
    for (let i = 0; i < 80; i++) {
      stepPhysics([cueJump, blockerJump, targetJump], pockets, cushions, 1 / 60, evJump);
      if ((cueJump.z ?? 0) > maxZ) maxZ = cueJump.z ?? 0;
    }
    expect(maxZ).toBeGreaterThan(30);
    expect(blockerJump.pos.x).toBe(430); // blocker remained untouched!
    expect(evJump.firstHitBallId).toBe(1);
  });

  it('calls a foul when jumping the cue ball off the table', () => {
    // Jump over the straight top rail (away from center side pocket)
    const cue = makeTestBall(0, 450, 140);
    const ev = emptyEvents();
    applyCueShot(cue, -Math.PI / 2, computeCueShotSpeed(0.9, 'jump'), { x: 0, y: 0 }, 'classic', 'jump');
    for (let i = 0; i < 60; i++) {
      stepPhysics([cue], pockets, cushions, 1 / 60, ev);
    }
    expect(ev.cuePocketed).toBe(true);
    expect(ev.jumpedOffTable).toBe(true);

    const state = createInitialGameState('pvp');
    state.isBreakShot = false;
    state.kitchenOnly = false;
    const res = resolveShot(state, ev, [cue], [cue]);
    expect(res.nextState.phase).toBe('BALL_IN_HAND');
    expect(res.nextState.foulText).toBe('Lỗi: Bi cái nhảy ra khỏi bàn!');
  });
});

describe('AI shot planner & ball-in-hand placement', () => {
  const pockets = getPockets();
  const cushions = getCushions();

  it('selects and pockets an aligned legal target ball on hard difficulty', () => {
    const state = createInitialGameState('ai', 'hard', 'Máy AI (Khó)');
    state.isBreakShot = false;
    state.kitchenOnly = false;
    state.tableOpen = false;
    state.currentPlayer = 2;
    state.players[1].group = 'solids';
    state.players[2].group = 'stripes';

    // Aligned shot for stripe ball 10 straight toward top-right corner pocket (1144, 56)
    const cue = makeTestBall(0, 880, 320);
    const legal = makeTestBall(10, 1020, 180);
    const opponent = makeTestBall(2, 300, 450);
    const balls = [cue, legal, opponent];

    const plan = chooseAiShot(state, balls, pockets, cushions, 'hard', () => 0.5);
    const aimDir = { x: Math.cos(plan.aimAngle), y: Math.sin(plan.aimAngle) };
    const ray = computeAimRay(cue.pos, aimDir, balls, cushions);

    expect(ray.hitBall?.id).toBe(10);

    // Simulate the AI's shot and verify it pockets ball 10 legally
    const speed = MIN_SHOT_SPEED + plan.power * (MAX_SHOT_SPEED - MIN_SHOT_SPEED);
    applyCueShot(cue, plan.aimAngle, speed, plan.spin);
    const events = emptyEvents();
    for (let i = 0; i < 420; i++) {
      if (stepPhysics(balls, pockets, cushions, 1 / 60, events)) break;
    }

    expect(events.firstHitBallId).toBe(10);
    expect(events.pocketedBallIds).toContain(10);
    expect(events.cuePocketed).toBe(false);
  });

  it('returns a valid ball-in-hand cue placement', () => {
    const state = createInitialGameState('ai', 'medium', 'Máy AI (Vừa)');
    state.isBreakShot = false;
    state.kitchenOnly = false;
    state.phase = 'BALL_IN_HAND';
    state.currentPlayer = 2;

    const balls = createRackBalls(() => 0.5);
    const placement = chooseAiCuePlacement(state, balls, pockets, cushions);

    expect(isValidCuePlacement(placement, balls, pockets, false)).toBe(true);
  });
});

describe('Stage 3: Call-Pocket 8-ball rule & ELO calculation', () => {
  it('wins when pocketing 8-ball into the called pocket and loses on wrong pocket', () => {
    const state = createInitialGameState('pvp', 'medium', 'P2', { callPocket8: true });
    state.isBreakShot = false;
    state.tableOpen = false;
    state.players[1].group = 'solids';
    state.players[2].group = 'stripes';
    state.calledPocketId = 'TR';

    const balls = [
      makeTestBall(0, 400, 300),
      makeTestBall(8, 900, 200),
      makeTestBall(12, 300, 500),
    ];

    const winRes = resolveShot(
      state,
      {
        firstHitBallId: 8,
        pocketedBallIds: [8],
        railHitsAfterContact: 0,
        cuePocketed: false,
        eightPocketId: 'TR',
      },
      balls,
      balls
    );
    expect(winRes.nextState.phase).toBe('GAME_OVER');
    expect(winRes.nextState.winner).toBe(1);

    const loseRes = resolveShot(
      state,
      {
        firstHitBallId: 8,
        pocketedBallIds: [8],
        railHitsAfterContact: 0,
        cuePocketed: false,
        eightPocketId: 'TL',
      },
      balls,
      balls
    );
    expect(loseRes.nextState.phase).toBe('GAME_OVER');
    expect(loseRes.nextState.winner).toBe(2);
    expect(loseRes.nextState.winReason).toContain('sai lỗ');
  });

  it('calculates fair ELO rating deltas including upsets', () => {
    const even = computeEloChange(1200, 1200);
    expect(even.winnerDelta).toBe(16);
    expect(even.loserDelta).toBe(-16);

    const upset = computeEloChange(1100, 1400);
    const favored = computeEloChange(1400, 1100);
    expect(upset.winnerDelta).toBeGreaterThan(favored.winnerDelta);
  });
});

describe('Stage 3: Live WebSocket multiplayer server', () => {
  it('supports private room creation, joining, turn enforcement, and authoritative shot broadcast', async () => {
    const tmpStore = path.join(os.tmpdir(), `pool-test-store-${Date.now()}.json`);
    const httpServer = http.createServer();
    const controller = attachPoolServer(httpServer, { storePath: tmpStore });

    await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
    const addr = httpServer.address();
    if (!addr || typeof addr === 'string') {
      throw new Error('Failed to bind ephemeral port');
    }
    const wsUrl = `ws://127.0.0.1:${addr.port}/ws`;

    const connectClient = (playerId: string, name: string) =>
      new Promise<{ ws: WebSocket; msgs: ServerWsMessage[]; waitFor: (type: ServerWsMessage['type']) => Promise<ServerWsMessage> }>((resolve, reject) => {
        const ws = new WebSocket(wsUrl);
        const msgs: ServerWsMessage[] = [];
        const waiters: Array<{ type: ServerWsMessage['type']; res: (m: ServerWsMessage) => void }> = [];

        ws.on('message', (data) => {
          const parsed = JSON.parse(String(data)) as ServerWsMessage;
          msgs.push(parsed);
          for (let i = waiters.length - 1; i >= 0; i--) {
            if (waiters[i].type === parsed.type) {
              const w = waiters.splice(i, 1)[0];
              w.res(parsed);
            }
          }
        });

        ws.on('open', () => {
          ws.send(JSON.stringify({ type: 'hello', playerId, name, cueSkin: 'neon' }));
          resolve({
            ws,
            msgs,
            waitFor: (type) => {
              const found = msgs.find((m) => m.type === type);
              if (found) return Promise.resolve(found);
              return new Promise((res) => waiters.push({ type, res }));
            },
          });
        });

        ws.on('error', reject);
      });

    const c1 = await connectClient('test-p1', 'Tester 1');
    const c2 = await connectClient('test-p2', 'Tester 2');

    try {
      c1.ws.send(JSON.stringify({ type: 'create_room', tableModel: 'rasson' }));
      const created = (await c1.waitFor('room_created')) as Extract<
        ServerWsMessage,
        { type: 'room_created' }
      >;
      expect(created.roomCode).toMatch(/^[A-Z0-9]{4}$/);

      c2.ws.send(JSON.stringify({ type: 'join_room', roomCode: created.roomCode }));
      const m1 = (await c1.waitFor('match_start')) as Extract<
        ServerWsMessage,
        { type: 'match_start' }
      >;
      const m2 = (await c2.waitFor('match_start')) as Extract<
        ServerWsMessage,
        { type: 'match_start' }
      >;

      expect(m1.seat).toBe(1);
      expect(m2.seat).toBe(2);
      expect(m1.state.callPocket8).toBe(true);
      expect(m1.state.tableModel).toBe('rasson');
      expect(m2.state.tableModel).toBe('rasson');

      // Client 2 tries shooting out of turn — must be ignored
      c2.ws.send(
        JSON.stringify({ type: 'shoot', aimAngle: 0, power: 0.7, spin: { x: 0, y: 0 } })
      );
      await new Promise((r) => setTimeout(r, 60));
      expect(c1.msgs.some((m) => m.type === 'shot_started')).toBe(false);

      // Client 1 takes the opening break shot
      c1.ws.send(
        JSON.stringify({ type: 'shoot', aimAngle: 0, power: 0.8, spin: { x: 0, y: 0 } })
      );
      const shot1 = (await c1.waitFor('shot_started')) as Extract<
        ServerWsMessage,
        { type: 'shot_started' }
      >;
      const shot2 = (await c2.waitFor('shot_started')) as Extract<
        ServerWsMessage,
        { type: 'shot_started' }
      >;
      expect(shot1.shooter).toBe(1);
      expect(shot2.shooter).toBe(1);

      // Both clients finish animation -> server commits authoritative turn_state
      c1.ws.send(JSON.stringify({ type: 'client_sim_done' }));
      c2.ws.send(JSON.stringify({ type: 'client_sim_done' }));
      const turn1 = (await c1.waitFor('turn_state')) as Extract<
        ServerWsMessage,
        { type: 'turn_state' }
      >;
      const turn2 = (await c2.waitFor('turn_state')) as Extract<
        ServerWsMessage,
        { type: 'turn_state' }
      >;
      expect(turn1.state.isBreakShot).toBe(false);
      expect(turn2.balls).toHaveLength(16);
    } finally {
      c1.ws.close();
      c2.ws.close();
      controller.close();
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
      if (fs.existsSync(tmpStore)) fs.unlinkSync(tmpStore);
    }
  });
});

describe('Tournament table models (Rasson, Alexx, APlus, Diamond, Brunswick)', () => {
  it('orders pocket radii and jaw openings strictly: diamond < rasson < aplus < brunswick < alexx', () => {
    const order: TableModelId[] = ['diamond', 'rasson', 'aplus', 'brunswick', 'alexx'];
    for (let i = 0; i < order.length - 1; i++) {
      const tighter = TABLE_MODELS[order[i]];
      const wider = TABLE_MODELS[order[i + 1]];
      expect(tighter.cornerRadius).toBeLessThan(wider.cornerRadius);
      expect(tighter.sideRadius).toBeLessThan(wider.sideRadius);
      expect(tighter.cornerJaw).toBeLessThan(wider.cornerJaw);
      expect(tighter.sideJaw).toBeLessThan(wider.sideJaw);
      expect(tighter.pocketInchesNum).toBeLessThan(wider.pocketInchesNum);
    }

    // Ensure rail-hugging balls (center y = 75) clear side pocket capture zones
    for (const id of order) {
      const spec = TABLE_MODELS[id];
      expect(75 - spec.sideInset).toBeGreaterThan(spec.sideRadius - 1);
      // Corner diagonal mouth width must comfortably exceed ball diameter (30px)
      expect(spec.cornerJaw * Math.SQRT2).toBeGreaterThan(BALL_RADIUS * 2 + 10);
    }
  });

  it('pockets an off-center corner shot on wide Alexx while rejecting it on tighter Rasson and Diamond', () => {
    const runShot = (
      model: TableModelId,
      x: number,
      y: number,
      vx: number,
      vy: number
    ): boolean => {
      const pockets = getPockets(model);
      const cushions = getCushions(model);
      const ball = makeTestBall(1, x, y, vx, vy);
      const events = emptyEvents();
      for (let i = 0; i < 180; i++) {
        if (stepPhysics([ball], pockets, cushions, 1 / 60, events, undefined, model)) {
          break;
        }
      }
      return events.pocketedBallIds.includes(1);
    };

    // Off-center rail cut drops on Alexx (4.8") but rattles out on Rasson (4.15") & Diamond (4.0")
    expect(runShot('alexx', 1010, 120, 400, -200)).toBe(true);
    expect(runShot('rasson', 1010, 120, 400, -200)).toBe(false);
    expect(runShot('diamond', 1010, 120, 400, -200)).toBe(false);

    // Tighter cut still drops on Rasson (4.15") but rejects on strictest Diamond (4.0")
    expect(runShot('rasson', 980, 120, 400, -150)).toBe(true);
    expect(runShot('diamond', 980, 120, 400, -150)).toBe(false);
  });

  it('rolls farther on faster Diamond cloth than slower Alexx cloth for identical initial speed', () => {
    const measureDistance = (model: TableModelId): number => {
      const pockets = getPockets(model);
      const cushions = getCushions(model);
      const cue = makeTestBall(0, 180, TABLE_CENTER_Y, 340, 0);
      const events = emptyEvents();
      for (let i = 0; i < 400; i++) {
        if (stepPhysics([cue], pockets, cushions, 1 / 60, events, undefined, model)) {
          break;
        }
      }
      return cue.pos.x - 180;
    };

    const diamondDist = measureDistance('diamond');
    const alexxDist = measureDistance('alexx');
    expect(diamondDist).toBeGreaterThan(alexxDist + 40);
  });

  it('preserves tableModel across resolveShot transitions', () => {
    const state = createInitialGameState('pvp', 'medium', 'P2', { tableModel: 'rasson' });
    const balls = createRackBalls(() => 0.5);
    const res = resolveShot(
      state,
      { firstHitBallId: 1, pocketedBallIds: [], railHitsAfterContact: 1, cuePocketed: false },
      balls,
      balls
    );
    expect(res.nextState.tableModel).toBe('rasson');
  });
});

describe('3D ball rolling quaternion physics', () => {
  const pockets = getPockets();
  const cushions = getCushions();

  it('rotates a rolling ball forward with unit-norm quaternion', () => {
    const ball = makeTestBall(1, 200, TABLE_CENTER_Y, 180, 0);
    ball.quat = [1, 0, 0, 0];
    const events = emptyEvents();

    // Roll for 6 frames (~18px, > 1 radian of rotation)
    for (let i = 0; i < 6; i++) {
      stepPhysics([ball], pockets, cushions, 1 / 60, events);
    }

    expect(ball.quat).toBeDefined();
    const norm = Math.hypot(...ball.quat!);
    expect(norm).toBeCloseTo(1, 5);

    const { ez } = quatToBasis(ball.quat!);
    expect(ez.x).toBeGreaterThan(0.5);
  });

  it('rotates differently under follow, draw, and right english spin', () => {
    const followBall = makeTestBall(0, 200, TABLE_CENTER_Y);
    const drawBall = makeTestBall(0, 200, TABLE_CENTER_Y);
    const sideBall = makeTestBall(0, 200, TABLE_CENTER_Y);

    applyCueShot(followBall, 0, 320, { x: 0, y: 1 });
    applyCueShot(drawBall, 0, 320, { x: 0, y: -1 });
    applyCueShot(sideBall, 0, 320, { x: 1, y: 0 });

    const e1 = emptyEvents();
    const e2 = emptyEvents();
    const e3 = emptyEvents();
    stepPhysics([followBall], pockets, cushions, 1 / 60, e1);
    stepPhysics([drawBall], pockets, cushions, 1 / 60, e2);
    stepPhysics([sideBall], pockets, cushions, 1 / 60, e3);

    const bFollow = quatToBasis(followBall.quat!);
    const bDraw = quatToBasis(drawBall.quat!);
    const bSide = quatToBasis(sideBall.quat!);

    // Follow tilts top pole (+Z) strongly forward (+X); draw spins backward (-X)
    expect(bFollow.ez.x).toBeGreaterThan(0.4);
    expect(bDraw.ez.x).toBeLessThan(0.1);
    // Right English rotates around +Z so local +X gains nonzero +Y
    expect(bSide.ex.y).toBeGreaterThan(0.15);
  });
});

describe('Multi-variant billiard modes (9-Ball, 10-Ball, Đánh Đền, Lá Bài)', () => {
  it('builds valid 9-Ball diamond rack (10 balls, 1 at apex, 9 in center) and enforces lowest-ball rule', () => {
    const rack = createNineBallRack(() => 0.42);
    expect(rack).toHaveLength(10);
    expect(rack[1].id).toBe(1);
    expect(rack.find((b) => b.id === 9)).toBeDefined();

    const state = createInitialGameState('pvp', 'medium', 'P2', { variant: '9ball' });

    // Hitting 2 before 1 is a foul; if 9 drops on foul, spotBallIds includes 9
    const foulRes = resolveShot(
      state,
      { firstHitBallId: 2, pocketedBallIds: [9], railHitsAfterContact: 1, cuePocketed: false },
      rack,
      rack
    );
    expect(foulRes.nextState.phase).toBe('BALL_IN_HAND');
    expect(foulRes.spotBallIds).toEqual([9]);

    // Legal hit on 1 sinking 9 wins immediately
    const winRes = resolveShot(
      state,
      { firstHitBallId: 1, pocketedBallIds: [9], railHitsAfterContact: 1, cuePocketed: false },
      rack,
      rack
    );
    expect(winRes.nextState.phase).toBe('GAME_OVER');
    expect(winRes.nextState.winner).toBe(1);
  });

  it('builds 10-Ball rack (11 balls) and enforces call-pocket on direct 10-ball shot', () => {
    const rack = createTenBallRack(() => 0.55);
    expect(rack).toHaveLength(11);
    expect(rack[1].id).toBe(1);

    const onlyTen = [
      makeTestBall(0, 200, TABLE_CENTER_Y),
      makeTestBall(10, 800, TABLE_CENTER_Y),
    ];
    const state = createInitialGameState('pvp', 'medium', 'P2', {
      variant: '10ball',
      callPocket8: true,
    });
    state.isBreakShot = false;
    state.calledPocketId = 'TR';

    // Wrong pocket spots the 10-ball
    const wrong = resolveShot(
      state,
      {
        firstHitBallId: 10,
        pocketedBallIds: [10],
        pocketedByPocket: { 10: 'BR' },
        railHitsAfterContact: 1,
        cuePocketed: false,
      },
      onlyTen,
      onlyTen
    );
    expect(wrong.nextState.phase).toBe('BALL_IN_HAND');
    expect(wrong.spotBallIds).toEqual([10]);

    // Called pocket wins
    const right = resolveShot(
      state,
      {
        firstHitBallId: 10,
        pocketedBallIds: [10],
        pocketedByPocket: { 10: 'TR' },
        railHitsAfterContact: 1,
        cuePocketed: false,
      },
      onlyTen,
      onlyTen
    );
    expect(right.nextState.phase).toBe('GAME_OVER');
    expect(right.nextState.winner).toBe(1);
  });

  it('supports 3-player Đánh Đền with custom score map, turn rotation, penalty, and final winner', () => {
    const denConfig = {
      playerCount: 3 as const,
      ballCount: 9 as const,
      scoreMap: { 3: 1, 6: 2, 9: 3 },
      foulPenalty: 1,
    };
    const rack = createNineBallRack(() => 0.3);
    let state = createInitialGameState('pvp', 'medium', 'P2', {
      variant: 'den',
      denConfig,
    });
    expect(state.playerCount).toBe(3);
    expect(state.players[3]).toBeDefined();

    // P1 hits 1 and pockets 3 (+1đ), keeps turn
    const r1 = resolveShot(
      state,
      { firstHitBallId: 1, pocketedBallIds: [3], railHitsAfterContact: 1, cuePocketed: false },
      rack,
      rack.map((b) => (b.id === 3 ? { ...b, pocketed: true } : b))
    );
    expect(r1.nextState.players[1].score).toBe(1);
    expect(r1.nextState.currentPlayer).toBe(1);

    // P1 misses and fouls -> -1đ, turn passes to P2
    state = r1.nextState;
    state.isBreakShot = false;
    const r2 = resolveShot(
      state,
      { firstHitBallId: null, pocketedBallIds: [], railHitsAfterContact: 0, cuePocketed: false },
      rack,
      rack
    );
    expect(r2.nextState.players[1].score).toBe(0);
    expect(r2.nextState.currentPlayer).toBe(2);

    // P2 pockets 6 (+2đ) and 9 (+3đ) when remaining scoring balls are cleared -> P2 wins!
    state = r2.nextState;
    const ballsBefore = [
      makeTestBall(0, 200, TABLE_CENTER_Y),
      makeTestBall(6, 500, TABLE_CENTER_Y),
      makeTestBall(9, 700, TABLE_CENTER_Y),
    ];
    const ballsAfter = ballsBefore.map((b) => (b.isCue ? b : { ...b, pocketed: true }));
    const r3 = resolveShot(
      state,
      { firstHitBallId: 6, pocketedBallIds: [6, 9], railHitsAfterContact: 1, cuePocketed: false },
      ballsBefore,
      ballsAfter
    );
    expect(r3.nextState.phase).toBe('GAME_OVER');
    expect(r3.nextState.winner).toBe(2);
    expect(r3.nextState.players[2].score).toBe(5);
  });

  it('deals unique secret cards and crowns first player clearing all cards in Đánh Lá Bài', () => {
    const dealt = dealSecretCards(3, 4, () => 0.27);
    const flat = [...dealt[1], ...dealt[2], ...dealt[3]];
    expect(flat).toHaveLength(12);
    expect(new Set(flat).size).toBe(12);

    const state = createInitialGameState('pvp', 'medium', 'P2', {
      variant: 'card',
      cardConfig: { playerCount: 3, cardsPerPlayer: 2 },
      dealtCards: { 1: [1, 2], 2: [3, 4], 3: [5, 6] },
    });
    const before = createRackBalls(() => 0.5);
    const after = before.map((b) => (b.id === 3 || b.id === 4 ? { ...b, pocketed: true } : b));
    const res = resolveShot(
      state,
      { firstHitBallId: 3, pocketedBallIds: [3, 4], railHitsAfterContact: 1, cuePocketed: false },
      before,
      after
    );
    expect(res.nextState.phase).toBe('GAME_OVER');
    expect(res.nextState.winner).toBe(2);
    expect(res.nextState.finalStandings?.[0].cardsLeft).toBe(0);
  });
});

describe('Pocket animation cleanup & realistic spin regression checks', () => {
  it('clears pocketAnim after completion and captures balls entering tight Rasson/Diamond mouths', () => {
    for (const model of ['rasson', 'diamond'] as TableModelId[]) {
      const pockets = getPockets(model);
      const cushions = getCushions(model);
      const tl = pockets.find((p) => p.id === 'TL')!;
      // Ball heading steadily straight into the tight top-left pocket mouth
      const target = makeTestBall(3, tl.pos.x + 28, tl.pos.y + 28, -220, -220);
      const ev = emptyEvents();

      for (let i = 0; i < 40; i++) {
        stepPhysics([target], pockets, cushions, 1 / 60, ev, undefined, model);
      }

      expect(target.pocketed).toBe(true);
      expect(ev.pocketedBallIds).toContain(3);
      expect(target.pocketAnim).toBeUndefined();
    }
  });

  it('prevents thin-cut follow shots from accelerating the cue ball faster than pre-contact speed', () => {
    const pockets = getPockets();
    const cushions = getCushions();
    const initialSpeed = 620;
    const cue = makeTestBall(0, 360, TABLE_CENTER_Y);
    // Offset vertically so cue clips the edge of object ball #1 (~60° thin cut)
    const target = makeTestBall(1, 480, TABLE_CENTER_Y + BALL_RADIUS * 1.65);
    const ev = emptyEvents();

    applyCueShot(cue, 0, initialSpeed, { x: 0, y: 1 }, 'classic', 'play');
    let maxPostContactSpeed = 0;

    for (let i = 0; i < 120; i++) {
      stepPhysics([cue, target], pockets, cushions, 1 / 60, ev);
      if (ev.firstHitBallId === 1) {
        const spd = Math.hypot(cue.vel.x, cue.vel.y);
        if (spd > maxPostContactSpeed) maxPostContactSpeed = spd;
      }
    }

    expect(ev.firstHitBallId).toBe(1);
    expect(maxPostContactSpeed).toBeLessThanOrEqual(initialSpeed + 1);
  });

  it('caps side-english cushion kick on shallow grazing rail contacts via Coulomb friction', () => {
    const pockets = getPockets();
    const cushions = getCushions();
    // Very shallow upward angle (~5.7°) scraping the top rail: compare full right english vs no spin
    const angle = (-5.7 * Math.PI) / 180;
    const speed = 700;
    const cueSpin = makeTestBall(0, 300, 92);
    const cueCenter = makeTestBall(0, 300, 92);
    const evSpin = emptyEvents();
    const evCenter = emptyEvents();

    applyCueShot(cueSpin, angle, speed, { x: 1, y: 0 }, 'carbon', 'play');
    applyCueShot(cueCenter, angle, speed, { x: 0, y: 0 }, 'carbon', 'play');

    for (let i = 0; i < 60; i++) {
      stepPhysics([cueSpin], pockets, cushions, 1 / 60, evSpin);
      stepPhysics([cueCenter], pockets, cushions, 1 / 60, evCenter);
      if (cueSpin.vel.y > 0 && cueCenter.vel.y > 0) break;
    }

    expect(cueSpin.vel.y).toBeGreaterThan(0);
    expect(cueCenter.vel.y).toBeGreaterThan(0);
    // Isolated sideways english kick on a shallow graze must stay bounded by Coulomb friction
    const isolatedKick = cueSpin.vel.x - cueCenter.vel.x;
    expect(Math.abs(isolatedKick)).toBeLessThan(65);
  });

  it('allows cheating the pocket softly at pocket speed while rejecting hard blasts on the same line', () => {
    const model: TableModelId = 'aplus';
    const pockets = getPockets(model);
    const cushions = getCushions(model);
    // Aim off-center onto the top-left knuckle area: drops when rolled softly, rattles out when blasted
    const runAtSpeed = (speed: number): boolean => {
      const start = { x: 200, y: 120 };
      const target = { x: 76, y: 60 };
      const ang = Math.atan2(target.y - start.y, target.x - start.x);
      const ball = makeTestBall(
        2,
        start.x,
        start.y,
        Math.cos(ang) * speed,
        Math.sin(ang) * speed
      );
      const ev = emptyEvents();
      for (let i = 0; i < 240; i++) {
        if (stepPhysics([ball], pockets, cushions, 1 / 60, ev, undefined, model)) break;
      }
      return ev.pocketedBallIds.includes(2);
    };

    expect(runAtSpeed(240)).toBe(true);
    expect(runAtSpeed(780)).toBe(false);
  });

  it('classifies center, cheat_left, cheat_right, tight_knuckle, and blocked pocket entries accurately', () => {
    const model: TableModelId = 'aplus';
    const pockets = getPockets(model);
    const cushions = getCushions(model);
    const tc = pockets.find((p) => p.id === 'TC')!;
    const origin = { x: tc.pos.x, y: 200 };

    const dirCenter = { x: 0, y: -1 };
    const centerInfo = evaluatePocketCheatEntry(origin, dirCenter, [], pockets, cushions, model);
    expect(centerInfo?.pocketId).toBe('TC');
    expect(centerInfo?.zone).toBe('center');

    // Aim left of TC mouth center (from shooter facing up/-Y, left is -X)
    const dirLeft = { x: -10, y: -140 };
    const leftInfo = evaluatePocketCheatEntry(origin, dirLeft, [], pockets, cushions, model);
    expect(leftInfo?.zone).toBe('cheat_left');

    // Aim right of TC mouth center (+X)
    const dirRight = { x: 10, y: -140 };
    const rightInfo = evaluatePocketCheatEntry(origin, dirRight, [], pockets, cushions, model);
    expect(rightInfo?.zone).toBe('cheat_right');

    // Aim close to the side pocket knuckle
    const dirKnuckle = { x: 17, y: -140 };
    const knuckleInfo = evaluatePocketCheatEntry(origin, dirKnuckle, [], pockets, cushions, model);
    expect(knuckleInfo?.zone).toBe('tight_knuckle');

    // Blocked by another ball in front of the pocket
    const blocker = makeTestBall(9, tc.pos.x, 120);
    const blockedInfo = evaluatePocketCheatEntry(
      origin,
      dirCenter,
      [blocker],
      pockets,
      cushions,
      model
    );
    expect(blockedInfo).toBeNull();
  });
});
