import {
  chooseAiCuePlacement,
  chooseAiShot,
  getAiPlayerName,
  type AiShotPlan,
} from './ai';
import { SoundManager } from './audio';
import {
  BALL_RADIUS,
  CANVAS_HEIGHT,
  CANVAS_WIDTH,
  FELT_BOTTOM,
  FELT_LEFT,
  FELT_RIGHT,
  FELT_TOP,
  FOOT_SPOT_X,
  HEAD_STRING_X,
  MAX_PULL_DISTANCE,
  STRIKE_DURATION,
  TABLE_CENTER_X,
  TABLE_CENTER_Y,
  TURN_TIME_SECONDS,
} from './constants';
import {
  clamp,
  closestPointOnSegment,
  dist,
  len,
  norm,
  normalizeAngle,
  rotateQuatByAngularVel,
  scale,
  sub,
} from './math';
import {
  applyCueShot,
  clampSpinForCueType,
  computeAimRay,
  computeCueShotSpeed,
  stepPhysics,
} from './physics';
import { PoolRenderer } from './renderer';
import {
  createInitialGameState,
  isLegalTargetBall,
  isPlayerOnEightBall,
  resolveShot,
  resolveTimeoutFoul,
} from './rules';
import {
  createRackForVariant,
  dealSecretCards,
  findSafeSpot,
  getCushions,
  getPockets,
  isValidCuePlacement,
} from './table';
import type {
  AIDifficulty,
  Ball,
  CardPoolConfig,
  CueSkinId,
  CueSpin,
  CueType,
  CushionSegment,
  DenConfig,
  FloatingTextFX,
  GameMode,
  GameState,
  GameVariant,
  ImpactSparkFX,
  PlayerId,
  Pocket,
  PocketFlashFX,
  ShotEvents,
  TableModelId,
  TableThemeId,
  Vec2,
} from './types';

const FIXED_PHYSICS_DT = 1 / 60;

export interface GameHooks {
  onStateChange?: (state: GameState, balls: Ball[]) => void;
  onPowerChange?: (power: number, isCharging: boolean) => void;
  onSpinChange?: (spin: CueSpin) => void;
  onCueTypeChange?: (cueType: CueType, snookered: boolean) => void;
  onTimerTick?: (timeLeft: number | null, currentPlayer: PlayerId) => void;
  onLocalMatchEnd?: (won: boolean, mode: GameMode, aiDifficulty: AIDifficulty) => void;
  onOnlineAim?: (
    aimAngle: number,
    power: number,
    spin: CueSpin,
    cuePos?: Vec2,
    cueType?: CueType
  ) => void;
  onOnlinePlaceCue?: (pos: Vec2) => void;
  onOnlineCallPocket?: (pocketId: string) => void;
  onOnlineShoot?: (
    aimAngle: number,
    power: number,
    spin: CueSpin,
    cuePos?: Vec2,
    cueType?: CueType
  ) => void;
  onOnlineSimDone?: () => void;
}

type AiStage = 'IDLE' | 'BALL_IN_HAND_WAIT' | 'THINKING' | 'AIMING_ROTATE' | 'CHARGING_PULL';

export class PoolGame {
  private renderer: PoolRenderer;
  private sound: SoundManager;
  private pockets: Pocket[];
  private cushions: CushionSegment[];
  private balls: Ball[] = [];
  private state: GameState;
  private hooks: GameHooks;

  private mode: GameMode = 'pvp';
  private variant: GameVariant = '8ball';
  private denConfig?: DenConfig;
  private cardConfig?: CardPoolConfig;
  private aiDifficulty: AIDifficulty = 'medium';
  private localSeat: 1 | 2 = 1;
  private callPocketRule = false;
  private inputLocked = false;
  private tableTheme: TableThemeId = 'emerald';
  private tableModel: TableModelId = 'aplus';
  private localCueSkin: CueSkinId = 'classic';
  private cueType: CueType = 'break';
  private shotCueTypeSnapshot: CueType = 'break';
  private localPlayerName = 'Người chơi 1';

  private rafId: number | null = null;
  private destroyed = false;
  private lastTimestamp = 0;
  private timeSec = 0;
  private physicsAccum = 0;

  private aimAngle = 0;
  private power = 0;
  private spin: CueSpin = { x: 0, y: 0 };
  private shotSpinSnapshot: CueSpin = { x: 0, y: 0 };
  private strikeTimer = 0;
  private strikeOffset = 0;
  private shotPowerSnapshot = 0;

  private isCanvasCharging = false;
  private isTouchAiming = false;
  private chargeStartPos: Vec2 = { x: 0, y: 0 };
  private chargeSource: 'canvas' | 'bar' | null = null;

  private isDraggingCueBall = false;
  private isTouchPlacingBall = false;
  private hoveringCueBall = false;
  private cueBallValid = true;
  private lastPointerPos: Vec2 | null = null;
  private shiftHeld = false;

  private activeShotEvents: ShotEvents = this.emptyShotEvents();
  private ballsBeforeShot: Ball[] = [];
  private turnDeadlineMs: number | null = null;
  private lastEmittedSecond: number | null = null;
  private lastAimSendAt = 0;
  private awaitingOnlineTurnState = false;

  // Visual FX queues
  private pocketFlashes: PocketFlashFX[] = [];
  private impactSparks: ImpactSparkFX[] = [];
  private floatingTexts: FloatingTextFX[] = [];

  // AI turn animation state
  private aiStage: AiStage = 'IDLE';
  private aiTimer = 0;
  private aiDuration = 0;
  private aiStartAngle = 0;
  private aiStartSpin: CueSpin = { x: 0, y: 0 };
  private aiPlan: AiShotPlan | null = null;

  constructor(private canvas: HTMLCanvasElement, hooks: GameHooks = {}) {
    this.hooks = hooks;
    this.sound = new SoundManager();
    this.renderer = new PoolRenderer(canvas);
    this.pockets = getPockets(this.tableModel);
    this.cushions = getCushions(this.tableModel);
    this.renderer.buildTableCache(this.pockets, this.cushions, this.tableTheme, this.tableModel);

    this.state = createInitialGameState(this.mode, this.aiDifficulty, 'Người chơi 2', {
      tableModel: this.tableModel,
    });
    this.balls = createRackForVariant(this.variant, {
      denBallCount: this.denConfig?.ballCount ?? 9,
    });

    this.bindEvents();
    this.emitState();
    this.emitPower();
    this.emitSpin();
  }

  private emptyShotEvents(): ShotEvents {
    return {
      firstHitBallId: null,
      pocketedBallIds: [],
      railHitsAfterContact: 0,
      cuePocketed: false,
      eightPocketId: null,
    };
  }

  public start(): void {
    if (this.rafId !== null || this.destroyed) return;
    this.lastTimestamp = performance.now();
    const tick = (now: number) => {
      if (this.destroyed) return;
      const dt = Math.min((now - this.lastTimestamp) / 1000, 0.05);
      this.lastTimestamp = now;
      this.timeSec += dt;
      this.update(dt);
      this.draw();
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  public setTableTheme(themeId: TableThemeId): void {
    this.tableTheme = themeId;
    this.renderer.buildTableCache(this.pockets, this.cushions, themeId, this.tableModel);
  }

  public getTableModel(): TableModelId {
    return this.tableModel;
  }

  public setTableModel(modelId: TableModelId, force = false): void {
    if (!force && this.state.mode === 'online') return;
    this.tableModel = modelId;
    this.pockets = getPockets(modelId);
    this.cushions = getCushions(modelId);
    this.state.tableModel = modelId;
    this.renderer.buildTableCache(this.pockets, this.cushions, this.tableTheme, this.tableModel);

    // Gently nudge any active ball away from new narrower cushion/jaw geometry
    for (const ball of this.balls) {
      if (ball.pocketed) continue;
      for (const seg of this.cushions) {
        const closest = closestPointOnSegment(ball.pos, seg.a, seg.b);
        const diff = sub(ball.pos, closest);
        const d = len(diff);
        if (d < ball.radius) {
          const n =
            d > 1e-6
              ? scale(diff, 1 / d)
              : norm({ x: TABLE_CENTER_X - ball.pos.x, y: TABLE_CENTER_Y - ball.pos.y });
          const overlap = ball.radius - d + 0.5;
          ball.pos.x = clamp(
            ball.pos.x + n.x * overlap,
            FELT_LEFT + ball.radius,
            FELT_RIGHT - ball.radius
          );
          ball.pos.y = clamp(
            ball.pos.y + n.y * overlap,
            FELT_TOP + ball.radius,
            FELT_BOTTOM - ball.radius
          );
        }
      }
    }

    this.emitState();
  }

  public setLocalCueSkin(skinId: CueSkinId): void {
    this.localCueSkin = skinId;
    if (this.state.mode !== 'online') {
      this.state.players[1].cueSkin = skinId;
      this.state.players[2].cueSkin = skinId;
      if (this.state.players[3]) this.state.players[3].cueSkin = skinId;
      if (this.state.players[4]) this.state.players[4].cueSkin = skinId;
    } else {
      this.state.players[this.localSeat].cueSkin = skinId;
    }
  }

  public setInputLocked(locked: boolean): void {
    this.inputLocked = locked;
    if (locked && (this.isCanvasCharging || this.isTouchAiming || this.isDraggingCueBall || this.isTouchPlacingBall)) {
      this.isCanvasCharging = false;
      this.isTouchAiming = false;
      this.isDraggingCueBall = false;
      this.isTouchPlacingBall = false;
      if (this.state.phase === 'CHARGING') {
        this.state.phase = 'AIMING';
        this.power = 0;
        this.chargeSource = null;
        this.emitPower();
      }
    }
  }

  public startVariantGame(opts: {
    variant: GameVariant;
    mode: GameMode;
    aiDifficulty?: AIDifficulty;
    denConfig?: DenConfig;
    cardConfig?: CardPoolConfig;
    callPocket?: boolean;
  }): void {
    this.variant = opts.variant;
    this.mode = opts.mode;
    if (opts.aiDifficulty) {
      this.aiDifficulty = opts.aiDifficulty;
    }
    this.denConfig = opts.denConfig;
    this.cardConfig = opts.cardConfig;
    if (typeof opts.callPocket === 'boolean') {
      this.callPocketRule = opts.callPocket;
    } else if (opts.variant === '10ball') {
      this.callPocketRule = true;
    }
    this.resetGame();
  }

  public setLocalPlayerName(name: string): void {
    this.localPlayerName = name.trim() || 'Người chơi 1';
    if (this.state.mode === 'ai') {
      this.state.players[1].name = this.localPlayerName;
      this.emitState();
    }
  }

  public setCallPocketRule(enabled: boolean): void {
    if (this.state.mode === 'online') return; // Locked ON in online matches
    this.callPocketRule = enabled;
    this.state.callPocket8 = enabled;
    if (!enabled) {
      this.state.calledPocketId = null;
    }
    this.emitState();
  }

  public getCallPocketRule(): boolean {
    return this.callPocketRule;
  }

  public setGameMode(mode: GameMode, difficulty: AIDifficulty = this.aiDifficulty): void {
    this.mode = mode;
    this.aiDifficulty = difficulty;
    if (mode !== 'online') {
      this.awaitingOnlineTurnState = false;
      this.resetGame();
    }
  }

  public resetGame(): void {
    this.sound.unlock();
    if (this.mode === 'online') {
      this.mode = 'pvp';
    }
    this.awaitingOnlineTurnState = false;
    this.localSeat = 1;
    const isMulti = this.variant === 'den' || this.variant === 'card';
    const effectiveMode: GameMode = isMulti ? 'pvp' : this.mode;
    const p2Name =
      effectiveMode === 'ai' ? getAiPlayerName(this.aiDifficulty) : 'Người chơi 2';
    const p1Name = effectiveMode === 'ai' ? this.localPlayerName : 'Người chơi 1';

    const playerNames =
      this.variant === 'den'
        ? this.denConfig?.playerNames
        : this.variant === 'card'
          ? this.cardConfig?.playerNames
          : undefined;
    const dealtCards =
      this.variant === 'card'
        ? dealSecretCards(
            this.cardConfig?.playerCount ?? 3,
            this.cardConfig?.cardsPerPlayer ?? 4
          )
        : undefined;

    this.state = createInitialGameState(effectiveMode, this.aiDifficulty, p2Name, {
      variant: this.variant,
      playerNames,
      denConfig: this.variant === 'den' ? this.denConfig : undefined,
      cardConfig: this.variant === 'card' ? this.cardConfig : undefined,
      dealtCards,
      p1Name,
      callPocket8: this.variant === '10ball' ? true : this.callPocketRule,
      p1CueSkin: this.localCueSkin,
      p2CueSkin: this.localCueSkin,
      turnTimeLeft: null,
      tableModel: this.tableModel,
    });
    this.balls = createRackForVariant(this.variant, {
      denBallCount: this.denConfig?.ballCount ?? 9,
    });
    this.aimAngle = 0;
    this.power = 0;
    this.spin = { x: 0, y: 0 };
    this.cueType = 'break';
    this.strikeOffset = 0;
    this.strikeTimer = 0;
    this.physicsAccum = 0;
    this.turnDeadlineMs = null;
    this.lastEmittedSecond = null;
    this.isCanvasCharging = false;
    this.isTouchAiming = false;
    this.isDraggingCueBall = false;
    this.isTouchPlacingBall = false;
    this.chargeSource = null;
    this.cueBallValid = true;
    this.activeShotEvents = this.emptyShotEvents();
    this.pocketFlashes = [];
    this.impactSparks = [];
    this.floatingTexts = [];
    this.resetAiState();
    this.emitState();
    this.emitPower();
    this.emitSpin();
    this.emitCueType();
    this.hooks.onTimerTick?.(null, this.state.currentPlayer);
  }

  // ---- Online Match Integration ----

  public getLocalSeat(): 1 | 2 {
    return this.localSeat;
  }

  public startOnlineMatch(
    seat: 1 | 2,
    state: GameState,
    balls: Ball[],
    turnDeadline: number
  ): void {
    this.mode = 'online';
    this.localSeat = seat;
    this.awaitingOnlineTurnState = false;
    const matchModel: TableModelId = state.tableModel ?? 'aplus';
    this.pockets = getPockets(matchModel);
    this.cushions = getCushions(matchModel);
    this.state = { ...state, tableModel: matchModel };
    this.renderer.buildTableCache(this.pockets, this.cushions, this.tableTheme, matchModel);
    this.balls = balls;
    this.turnDeadlineMs = turnDeadline;
    this.lastEmittedSecond = null;
    this.aimAngle = 0;
    this.power = 0;
    this.spin = { x: 0, y: 0 };
    this.cueType = state.isBreakShot ? 'break' : 'play';
    this.strikeOffset = 0;
    this.strikeTimer = 0;
    this.physicsAccum = 0;
    this.isCanvasCharging = false;
    this.isTouchAiming = false;
    this.isDraggingCueBall = false;
    this.isTouchPlacingBall = false;
    this.chargeSource = null;
    this.pocketFlashes = [];
    this.impactSparks = [];
    this.floatingTexts = [];
    this.resetAiState();
    this.emitState();
    this.emitPower();
    this.emitSpin();
    this.emitCueType();
  }

  public applyOpponentAim(
    aimAngle: number,
    power: number,
    spin: CueSpin,
    cuePos?: Vec2,
    cueType?: CueType
  ): void {
    if (this.state.mode !== 'online') return;
    if (this.state.currentPlayer === this.localSeat) return;
    if (this.state.phase === 'SIMULATING' || this.state.phase === 'STRIKING') return;
    this.aimAngle = aimAngle;
    this.power = clamp(power, 0, 1);
    if (cueType) {
      this.cueType = cueType;
      this.emitCueType();
    }
    this.spin = clampSpinForCueType(spin, this.cueType);
    if (cuePos && (this.state.isBreakShot || this.state.phase === 'BALL_IN_HAND')) {
      const cue = this.getCueBall();
      if (cue) {
        cue.pos.x = cuePos.x;
        cue.pos.y = cuePos.y;
      }
    }
    this.emitPower();
    this.emitSpin();
  }

  public applyOnlineCuePlaced(pos: Vec2, state: GameState, turnDeadline: number): void {
    if (this.state.mode !== 'online') return;
    const cue = this.getCueBall();
    if (cue) {
      cue.pos.x = pos.x;
      cue.pos.y = pos.y;
    }
    this.state = state;
    this.turnDeadlineMs = turnDeadline;
    this.lastEmittedSecond = null;
    this.emitState();
  }

  public applyOnlinePocketCalled(pocketId: string): void {
    if (this.state.mode !== 'online') return;
    this.state.calledPocketId = pocketId;
    const pocket = this.pockets.find((p) => p.id === pocketId);
    if (pocket) {
      this.floatingTexts.push({
        pos: {
          x: clamp(pocket.pos.x, 120, CANVAS_WIDTH - 120),
          y: clamp(pocket.pos.y, 90, CANVAS_HEIGHT - 80),
        },
        text: 'Đã chọn lỗ!',
        color: '#facc15',
        progress: 0,
      });
    }
    this.emitState();
  }

  public applyOnlineShotStarted(
    _shooter: 1 | 2,
    aimAngle: number,
    power: number,
    spin: CueSpin,
    cuePos: Vec2,
    cueType: CueType = 'play'
  ): void {
    if (this.state.mode !== 'online') return;
    const cue = this.getCueBall();
    if (cue) {
      cue.pos.x = cuePos.x;
      cue.pos.y = cuePos.y;
    }
    this.aimAngle = aimAngle;
    this.cueType = cueType;
    this.shotCueTypeSnapshot = cueType;
    this.shotPowerSnapshot = power;
    this.shotSpinSnapshot = clampSpinForCueType(spin, cueType);
    this.power = power;
    this.spin = { ...this.shotSpinSnapshot };
    this.strikeTimer = STRIKE_DURATION;
    this.state.phase = 'STRIKING';
    this.state.foulText = null;
    this.awaitingOnlineTurnState = false;
    this.turnDeadlineMs = null;
    this.emitPower();
    this.emitSpin();
    this.emitCueType();
    this.emitState();
    this.hooks.onTimerTick?.(null, this.state.currentPlayer);
  }

  public applyOnlineTurnState(
    state: GameState,
    balls: Ball[],
    turnDeadline: number | null
  ): void {
    if (this.state.mode !== 'online') return;
    this.awaitingOnlineTurnState = false;
    this.state = state;
    this.balls = balls;
    this.turnDeadlineMs = turnDeadline;
    this.lastEmittedSecond = null;
    this.power = 0;
    this.spin = { x: 0, y: 0 };
    this.cueType = state.isBreakShot ? 'break' : 'play';
    this.strikeOffset = 0;
    this.physicsAccum = 0;
    this.cueBallValid = true;

    if (this.state.phase === 'GAME_OVER') {
      this.sound.playWin();
      this.floatingTexts.push({
        pos: { x: TABLE_CENTER_X, y: TABLE_CENTER_Y - 20 },
        text: `${this.state.players[this.state.winner!]?.name ?? 'Người chơi'} thắng!`,
        color: '#facc15',
        progress: 0,
      });
    } else if (this.state.foulText) {
      this.sound.playFoul();
    }

    this.emitPower();
    this.emitSpin();
    this.emitCueType();
    this.emitState();
  }

  // ---- Turn Guards ----

  private resetAiState(): void {
    this.aiStage = 'IDLE';
    this.aiTimer = 0;
    this.aiDuration = 0;
    this.aiPlan = null;
  }

  public isAiActiveTurn(): boolean {
    return (
      this.state.mode === 'ai' &&
      this.state.currentPlayer === 2 &&
      this.state.phase !== 'GAME_OVER'
    );
  }

  public isOpponentTurn(): boolean {
    if (this.isAiActiveTurn()) return true;
    if (this.state.mode === 'online') {
      return (
        this.state.currentPlayer !== this.localSeat ||
        this.awaitingOnlineTurnState ||
        this.state.phase === 'SIMULATING' ||
        this.state.phase === 'STRIKING'
      );
    }
    return false;
  }

  public setCueType(cueType: CueType): void {
    if (this.isOpponentTurn()) return;
    if (this.state.phase !== 'AIMING' && this.state.phase !== 'CHARGING') return;
    this.cueType = cueType;
    this.spin = clampSpinForCueType(this.spin, cueType);
    this.emitCueType();
    this.emitSpin();
    this.maybeSendOnlineAim(true);
  }

  public getCueType(): CueType {
    return this.cueType;
  }

  public isPlayerSnookered(): boolean {
    if (this.state.isBreakShot || this.state.phase === 'GAME_OVER') return false;
    const cue = this.getCueBall();
    if (!cue || cue.pocketed) return false;
    const legalBalls = this.balls.filter(
      (b) => !b.pocketed && !b.isCue && isLegalTargetBall(this.state, this.balls, b.id)
    );
    if (legalBalls.length === 0) return false;
    for (const tb of legalBalls) {
      const dir = norm(sub(tb.pos, cue.pos));
      const ray = computeAimRay(cue.pos, dir, this.balls, this.cushions);
      if (ray.hitBall && ray.hitBall.id === tb.id) {
        return false;
      }
    }
    return true;
  }

  public setSpin(nextSpin: CueSpin): void {
    if (this.isOpponentTurn()) return;
    if (this.state.phase !== 'AIMING' && this.state.phase !== 'CHARGING') return;
    this.spin = clampSpinForCueType(nextSpin, this.cueType);
    this.emitSpin();
    this.maybeSendOnlineAim();
  }

  public resetSpin(): void {
    if (this.isOpponentTurn()) return;
    this.spin = { x: 0, y: 0 };
    this.emitSpin();
    this.maybeSendOnlineAim();
  }

  public getActiveCueSkin(): CueSkinId {
    return this.state.players[this.state.currentPlayer]?.cueSkin ?? this.localCueSkin;
  }

  public getSpin(): CueSpin {
    return { ...this.spin };
  }

  public toggleMute(): boolean {
    return this.sound.toggleMute();
  }

  public isMuted(): boolean {
    return this.sound.isMuted();
  }

  public adjustAimAngle(deltaRad: number): void {
    if (this.isOpponentTurn()) return;
    if (this.state.phase !== 'AIMING' && this.state.phase !== 'CHARGING') return;
    this.aimAngle = normalizeAngle(this.aimAngle + deltaRad);
    this.maybeSendOnlineAim();
  }

  public beginBarCharge(initialPower: number): void {
    this.sound.unlock();
    if (this.isOpponentTurn()) return;
    if (this.state.phase !== 'AIMING') return;
    if (this.blockIfCallPocketMissing()) return;
    this.state.phase = 'CHARGING';
    this.chargeSource = 'bar';
    this.power = clamp(initialPower, 0, 1);
    this.emitPower();
    this.maybeSendOnlineAim(true);
  }

  public updateBarCharge(nextPower: number): void {
    if (this.isOpponentTurn()) return;
    if (this.state.phase !== 'CHARGING' || this.chargeSource !== 'bar') return;
    this.power = clamp(nextPower, 0, 1);
    this.emitPower();
    this.maybeSendOnlineAim();
  }

  public releaseBarCharge(): void {
    if (this.isOpponentTurn()) return;
    if (this.state.phase !== 'CHARGING' || this.chargeSource !== 'bar') return;
    this.chargeSource = null;
    this.tryFireShot();
  }

  public cancelCharge(): void {
    if (this.isOpponentTurn()) return;
    if (this.state.phase === 'CHARGING') {
      this.state.phase = 'AIMING';
      this.isCanvasCharging = false;
      this.chargeSource = null;
      this.power = 0;
      this.emitPower();
      this.maybeSendOnlineAim(true);
    }
  }

  public getState(): GameState {
    return this.state;
  }

  public getBalls(): Ball[] {
    return this.balls;
  }

  private getCueBall(): Ball | undefined {
    return this.balls.find((b) => b.isCue);
  }

  private blockIfCallPocketMissing(): boolean {
    if (
      this.state.callPocket8 &&
      isPlayerOnEightBall(this.state, this.balls) &&
      !this.state.calledPocketId
    ) {
      this.floatingTexts.push({
        pos: { x: TABLE_CENTER_X, y: TABLE_CENTER_Y - 24 },
        text: 'Click chọn lỗ cho Bi 8!',
        color: '#facc15',
        progress: 0,
      });
      return true;
    }
    return false;
  }

  private maybeSendOnlineAim(force = false): void {
    if (this.state.mode !== 'online') return;
    if (this.state.currentPlayer !== this.localSeat) return;
    const now = performance.now();
    if (!force && now - this.lastAimSendAt < 45) return;
    this.lastAimSendAt = now;
    const cue = this.getCueBall();
    this.hooks.onOnlineAim?.(
      this.aimAngle,
      this.power,
      this.spin,
      cue ? { x: cue.pos.x, y: cue.pos.y } : undefined,
      this.cueType
    );
  }

  private clientToTable(clientX: number, clientY: number): Vec2 {
    const rect = this.canvas.getBoundingClientRect();
    const scaleX = CANVAS_WIDTH / rect.width;
    const scaleY = CANVAS_HEIGHT / rect.height;
    return {
      x: (clientX - rect.left) * scaleX,
      y: (clientY - rect.top) * scaleY,
    };
  }

  private clampCueToBounds(pos: Vec2, kitchenOnly: boolean): Vec2 {
    const minX = FELT_LEFT + BALL_RADIUS;
    const maxX = kitchenOnly ? HEAD_STRING_X - BALL_RADIUS : FELT_RIGHT - BALL_RADIUS;
    const minY = FELT_TOP + BALL_RADIUS;
    const maxY = FELT_BOTTOM - BALL_RADIUS;
    return {
      x: clamp(pos.x, minX, maxX),
      y: clamp(pos.y, minY, maxY),
    };
  }

  private bindEvents(): void {
    this.canvas.addEventListener('pointerdown', this.handlePointerDown);
    window.addEventListener('pointermove', this.handlePointerMove);
    window.addEventListener('pointerup', this.handlePointerUp);
    this.canvas.addEventListener('contextmenu', this.handleContextMenu);
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('resize', this.handleResize);
  }

  public destroy(): void {
    this.destroyed = true;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.canvas.removeEventListener('pointerdown', this.handlePointerDown);
    window.removeEventListener('pointermove', this.handlePointerMove);
    window.removeEventListener('pointerup', this.handlePointerUp);
    this.canvas.removeEventListener('contextmenu', this.handleContextMenu);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('resize', this.handleResize);
  }

  private handleResize = (): void => {
    this.renderer.configureDpi();
  };

  private handleContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
    this.cancelCharge();
  };

  private handleKeyDown = (e: KeyboardEvent): void => {
    if (this.inputLocked) return;
    if (
      document.activeElement &&
      ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)
    ) {
      return;
    }
    if (e.key === 'Shift') {
      this.shiftHeld = true;
    } else if (e.key === 'Escape') {
      this.cancelCharge();
    } else if (e.key === 'ArrowLeft') {
      this.adjustAimAngle(-0.008);
    } else if (e.key === 'ArrowRight') {
      this.adjustAimAngle(0.008);
    } else if (e.key === '1') {
      this.setCueType('play');
    } else if (e.key === '2') {
      this.setCueType('break');
    } else if (e.key === '3') {
      this.setCueType('jump');
    }
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    if (e.key === 'Shift') {
      this.shiftHeld = false;
    }
  };

  private handlePointerDown = (e: PointerEvent): void => {
    this.sound.unlock();
    if (this.inputLocked || this.isOpponentTurn()) return;

    if (e.button === 2) {
      this.cancelCharge();
      return;
    }
    if (e.button !== 0 && e.pointerType !== 'touch') return;

    const pt = this.clientToTable(e.clientX, e.clientY);
    const cueBall = this.getCueBall();
    if (!cueBall || cueBall.pocketed) return;

    // Ball-in-hand placement (touch drags smoothly & confirms on release; mouse clicks to place)
    if (this.state.phase === 'BALL_IN_HAND') {
      const clamped = this.clampCueToBounds(pt, this.state.kitchenOnly);
      cueBall.pos.x = clamped.x;
      cueBall.pos.y = clamped.y;
      const valid = isValidCuePlacement(
        cueBall.pos,
        this.balls,
        this.pockets,
        this.state.kitchenOnly
      );
      this.cueBallValid = valid;
      if (e.pointerType === 'touch') {
        this.isTouchPlacingBall = true;
        this.maybeSendOnlineAim();
        this.canvas.setPointerCapture(e.pointerId);
        return;
      }
      if (valid) {
        if (this.state.mode === 'online') {
          this.hooks.onOnlinePlaceCue?.({ x: cueBall.pos.x, y: cueBall.pos.y });
          return;
        }
        this.state.phase = 'AIMING';
        this.state.foulText = null;
        this.state.statusText = `Lượt của ${this.state.players[this.state.currentPlayer]?.name ?? 'Người chơi'}`;
        this.cueBallValid = true;
        this.emitState();
      }
      return;
    }

    if (this.state.phase !== 'AIMING') return;

    // Call-Pocket selection when on the 8-ball
    if (this.state.callPocket8 && isPlayerOnEightBall(this.state, this.balls)) {
      for (const pocket of this.pockets) {
        if (dist(pt, pocket.pos) <= pocket.radius + 22) {
          this.state.calledPocketId = pocket.id;
          this.floatingTexts.push({
            pos: {
              x: clamp(pocket.pos.x, 120, CANVAS_WIDTH - 120),
              y: clamp(pocket.pos.y, 90, CANVAS_HEIGHT - 80),
            },
            text: 'Đã chọn lỗ!',
            color: '#facc15',
            progress: 0,
          });
          if (this.state.mode === 'online') {
            this.hooks.onOnlineCallPocket?.(pocket.id);
          }
          this.emitState();
          return;
        }
      }
    }

    // Opening break kitchen drag
    if (this.state.isBreakShot && dist(pt, cueBall.pos) <= cueBall.radius + 14) {
      this.isDraggingCueBall = true;
      this.cueBallValid = isValidCuePlacement(
        cueBall.pos,
        this.balls,
        this.pockets,
        true
      );
      this.canvas.setPointerCapture(e.pointerId);
      return;
    }

    // Touch aiming rotates cue without charging
    if (e.pointerType === 'touch') {
      this.isTouchAiming = true;
      const dx = pt.x - cueBall.pos.x;
      const dy = pt.y - cueBall.pos.y;
      if (Math.hypot(dx, dy) > 8) {
        this.aimAngle = Math.atan2(dy, dx);
        this.maybeSendOnlineAim();
      }
      this.canvas.setPointerCapture(e.pointerId);
      return;
    }

    if (this.blockIfCallPocketMissing()) return;

    const dx = pt.x - cueBall.pos.x;
    const dy = pt.y - cueBall.pos.y;
    if (Math.hypot(dx, dy) > 8) {
      this.aimAngle = Math.atan2(dy, dx);
    }

    this.state.phase = 'CHARGING';
    this.isCanvasCharging = true;
    this.chargeSource = 'canvas';
    this.chargeStartPos = pt;
    this.power = 0;
    this.emitPower();
    this.maybeSendOnlineAim(true);
    this.canvas.setPointerCapture(e.pointerId);
  };

  private handlePointerMove = (e: PointerEvent): void => {
    if (this.inputLocked || this.isOpponentTurn()) return;

    const pt = this.clientToTable(e.clientX, e.clientY);
    const cueBall = this.getCueBall();
    if (!cueBall || cueBall.pocketed) return;

    if (this.state.phase === 'BALL_IN_HAND' || this.isDraggingCueBall) {
      const kitchenOnly = this.isDraggingCueBall ? true : this.state.kitchenOnly;
      const clamped = this.clampCueToBounds(pt, kitchenOnly);
      cueBall.pos.x = clamped.x;
      cueBall.pos.y = clamped.y;
      this.cueBallValid = isValidCuePlacement(
        cueBall.pos,
        this.balls,
        this.pockets,
        kitchenOnly
      );
      this.maybeSendOnlineAim();
      return;
    }

    if (this.isTouchAiming && this.state.phase === 'AIMING') {
      const dx = pt.x - cueBall.pos.x;
      const dy = pt.y - cueBall.pos.y;
      if (Math.hypot(dx, dy) > 6) {
        this.aimAngle = Math.atan2(dy, dx);
        this.maybeSendOnlineAim();
      }
      return;
    }

    if (this.state.phase === 'CHARGING' && this.isCanvasCharging) {
      const pullVec = {
        x: pt.x - this.chargeStartPos.x,
        y: pt.y - this.chargeStartPos.y,
      };
      const backDir = {
        x: -Math.cos(this.aimAngle),
        y: -Math.sin(this.aimAngle),
      };
      const projectedPull = pullVec.x * backDir.x + pullVec.y * backDir.y;
      const rawPower = projectedPull >= 0 ? projectedPull / MAX_PULL_DISTANCE : 0;
      this.power = clamp(rawPower, 0, 1);
      this.emitPower();
      this.maybeSendOnlineAim();
      return;
    }

    if (this.state.phase === 'AIMING') {
      const overCanvas =
        pt.x >= 0 && pt.x <= CANVAS_WIDTH && pt.y >= 0 && pt.y <= CANVAS_HEIGHT;
      if (!overCanvas) {
        this.hoveringCueBall = false;
        this.lastPointerPos = null;
        return;
      }

      this.hoveringCueBall =
        this.state.isBreakShot && dist(pt, cueBall.pos) <= cueBall.radius + 14;

      const targetAngle = Math.atan2(pt.y - cueBall.pos.y, pt.x - cueBall.pos.x);
      if (this.shiftHeld && this.lastPointerPos) {
        const prevAngle = Math.atan2(
          this.lastPointerPos.y - cueBall.pos.y,
          this.lastPointerPos.x - cueBall.pos.x
        );
        const delta = normalizeAngle(targetAngle - prevAngle);
        this.aimAngle = normalizeAngle(this.aimAngle + delta * 0.2);
      } else {
        this.aimAngle = targetAngle;
      }
      this.lastPointerPos = pt;
      this.maybeSendOnlineAim();
    }
  };

  private handlePointerUp = (): void => {
    if (this.isTouchPlacingBall) {
      this.isTouchPlacingBall = false;
      const cueBall = this.getCueBall();
      if (
        cueBall &&
        this.state.phase === 'BALL_IN_HAND' &&
        isValidCuePlacement(cueBall.pos, this.balls, this.pockets, this.state.kitchenOnly)
      ) {
        if (this.state.mode === 'online') {
          this.hooks.onOnlinePlaceCue?.({ x: cueBall.pos.x, y: cueBall.pos.y });
          return;
        }
        this.state.phase = 'AIMING';
        this.state.foulText = null;
        this.state.statusText = `Lượt của ${this.state.players[this.state.currentPlayer]?.name ?? 'Người chơi'}`;
        this.cueBallValid = true;
        this.emitState();
      }
      return;
    }

    if (this.isTouchAiming) {
      this.isTouchAiming = false;
      return;
    }

    if (this.isDraggingCueBall) {
      const cueBall = this.getCueBall();
      if (cueBall && !isValidCuePlacement(cueBall.pos, this.balls, this.pockets, true)) {
        const safe = findSafeSpot(cueBall.pos, this.balls, this.pockets, true);
        cueBall.pos.x = safe.x;
        cueBall.pos.y = safe.y;
      }
      this.isDraggingCueBall = false;
      this.cueBallValid = true;
      this.maybeSendOnlineAim(true);
      return;
    }

    if (this.state.phase === 'CHARGING' && this.chargeSource === 'canvas') {
      this.isCanvasCharging = false;
      this.chargeSource = null;
      this.tryFireShot();
    }
  };

  private tryFireShot(): void {
    if (this.power <= 0.03) {
      this.power = 0;
      this.state.phase = 'AIMING';
      this.emitPower();
      this.maybeSendOnlineAim(true);
      return;
    }

    if (this.state.mode === 'online' && this.state.currentPlayer === this.localSeat) {
      if (this.blockIfCallPocketMissing()) {
        this.power = 0;
        this.state.phase = 'AIMING';
        this.emitPower();
        return;
      }
      const cue = this.getCueBall();
      this.state.phase = 'AIMING';
      this.awaitingOnlineTurnState = true;
      this.hooks.onOnlineShoot?.(
        this.aimAngle,
        this.power,
        this.spin,
        cue ? { x: cue.pos.x, y: cue.pos.y } : undefined,
        this.cueType
      );
      this.power = 0;
      this.emitPower();
      return;
    }

    this.shotPowerSnapshot = this.power;
    this.shotSpinSnapshot = { ...this.spin };
    this.shotCueTypeSnapshot = this.cueType;
    this.strikeTimer = STRIKE_DURATION;
    this.state.phase = 'STRIKING';
    this.state.foulText = null;
    this.emitState();
  }

  private executeShotImpulse(): void {
    const cueBall = this.getCueBall();
    if (!cueBall || cueBall.pocketed) return;

    // Ensure no previously pocketed ball keeps a stale drop animation into the new shot
    for (const ball of this.balls) {
      if (ball.pocketed && ball.pocketAnim) {
        ball.pocketAnim = undefined;
      }
    }

    const shooterSkin =
      this.state.players[this.state.currentPlayer]?.cueSkin ?? this.localCueSkin;
    const activeType = this.shotCueTypeSnapshot;
    const speed = computeCueShotSpeed(this.shotPowerSnapshot, activeType);
    applyCueShot(cueBall, this.aimAngle, speed, this.shotSpinSnapshot, shooterSkin, activeType);

    this.ballsBeforeShot = this.balls.map((b) => ({
      ...b,
      pos: { ...b.pos },
      vel: { ...b.vel },
    }));
    this.activeShotEvents = this.emptyShotEvents();
    this.physicsAccum = 0;

    if (activeType === 'break') {
      this.sound.playBreakStrike(this.shotPowerSnapshot);
    } else {
      this.sound.playCueStrike(this.shotPowerSnapshot);
    }
    this.power = 0;
    this.spin = { x: 0, y: 0 };
    this.strikeOffset = 0;
    this.state.phase = 'SIMULATING';
    this.emitPower();
    this.emitSpin();
    this.emitState();
  }

  private updateFx(dt: number): void {
    for (const f of this.pocketFlashes) {
      f.progress += dt * 1.9;
    }
    this.pocketFlashes = this.pocketFlashes.filter((f) => f.progress < 1);

    for (const s of this.impactSparks) {
      s.progress += dt * 4.0;
    }
    this.impactSparks = this.impactSparks.filter((s) => s.progress < 1);

    for (const t of this.floatingTexts) {
      t.progress += dt * 0.85;
    }
    this.floatingTexts = this.floatingTexts.filter((t) => t.progress < 1);

    // Finish pocket drop animations even after SIMULATING exits to AIMING
    if (this.state.phase !== 'SIMULATING') {
      for (const ball of this.balls) {
        if (!ball.pocketed || !ball.pocketAnim) continue;
        ball.pocketAnim.progress = Math.min(1, ball.pocketAnim.progress + dt * 4.8);
        ball.quat = rotateQuatByAngularVel(
          ball.quat ?? [1, 0, 0, 0],
          Math.sin(ball.rollAngle) * 7,
          Math.cos(ball.rollAngle) * 7,
          0,
          dt
        );
        if (ball.pocketAnim.progress >= 1) {
          ball.pocketAnim = undefined;
        }
      }
    }
  }

  private spawnPocketFx(ball: Ball): void {
    const nearest = this.pockets.reduce((best, p) =>
      dist(ball.pos, p.pos) < dist(ball.pos, best.pos) ? p : best
    );
    const fxColor = ball.isCue ? '#f87171' : ball.isEight ? '#facc15' : '#4ade80';
    this.pocketFlashes.push({
      pos: { x: nearest.pos.x, y: nearest.pos.y },
      color: fxColor,
      progress: 0,
    });
    const label = ball.isCue ? 'LỖI!' : ball.isEight ? 'Bi số 8!' : `+ Bi #${ball.id}`;
    this.floatingTexts.push({
      pos: {
        x: clamp(nearest.pos.x, 120, CANVAS_WIDTH - 120),
        y: clamp(nearest.pos.y, 90, CANVAS_HEIGHT - 80),
      },
      text: label,
      color: fxColor,
      progress: 0,
    });
  }

  private updateTurnTimer(): void {
    if (
      this.turnDeadlineMs === null ||
      this.state.phase === 'GAME_OVER' ||
      this.state.phase === 'SIMULATING' ||
      this.state.phase === 'STRIKING'
    ) {
      return;
    }

    const leftSec = Math.max(0, Math.ceil((this.turnDeadlineMs - Date.now()) / 1000));
    if (leftSec !== this.lastEmittedSecond) {
      this.lastEmittedSecond = leftSec;
      this.state.turnTimeLeft = leftSec;
      this.hooks.onTimerTick?.(leftSec, this.state.currentPlayer);
    }

    if (this.state.mode !== 'online' && leftSec <= 0) {
      this.state = resolveTimeoutFoul(this.state);
      this.turnDeadlineMs = Date.now() + TURN_TIME_SECONDS * 1000;
      this.sound.playFoul();
      this.emitState();
    }
  }

  private updateAi(dt: number): void {
    if (!this.isAiActiveTurn()) {
      this.resetAiState();
      return;
    }

    const cueBall = this.getCueBall();
    if (!cueBall) return;

    if (this.state.phase === 'BALL_IN_HAND') {
      if (this.aiStage !== 'BALL_IN_HAND_WAIT') {
        this.aiStage = 'BALL_IN_HAND_WAIT';
        this.aiTimer = 0.55;
      }
      this.aiTimer -= dt;
      if (this.aiTimer <= 0) {
        const spot = chooseAiCuePlacement(
          this.state,
          this.balls,
          this.pockets,
          this.cushions
        );
        cueBall.pos.x = spot.x;
        cueBall.pos.y = spot.y;
        this.cueBallValid = true;
        this.state.phase = 'AIMING';
        this.state.statusText = `${this.state.players[2].name} đang ngắm...`;
        this.aiStage = 'IDLE';
        this.emitState();
      }
      return;
    }

    if (this.state.phase === 'AIMING' && this.aiStage === 'IDLE') {
      this.aiStage = 'THINKING';
      this.aiTimer = 0.42;
      this.state.statusText = `${this.state.players[2].name} đang tính đường bi...`;
      this.emitState();
      return;
    }

    if (this.aiStage === 'THINKING') {
      this.aiTimer -= dt;
      if (this.aiTimer <= 0) {
        this.aiPlan = chooseAiShot(
          this.state,
          this.balls,
          this.pockets,
          this.cushions,
          this.state.aiDifficulty
        );
        this.cueType = this.aiPlan.cueType;
        this.emitCueType();
        if (this.state.callPocket8 && this.aiPlan.calledPocketId) {
          this.state.calledPocketId = this.aiPlan.calledPocketId;
          this.emitState();
        }
        this.aiStartAngle = this.aimAngle;
        this.aiStartSpin = { ...this.spin };
        this.aiDuration = 0.52;
        this.aiTimer = this.aiDuration;
        this.aiStage = 'AIMING_ROTATE';
      }
      return;
    }

    if (this.aiStage === 'AIMING_ROTATE' && this.aiPlan) {
      this.aiTimer -= dt;
      const t = clamp(1 - this.aiTimer / this.aiDuration, 0, 1);
      const ease = 1 - Math.pow(1 - t, 3);
      const delta = normalizeAngle(this.aiPlan.aimAngle - this.aiStartAngle);
      this.aimAngle = normalizeAngle(this.aiStartAngle + delta * ease);
      this.spin = {
        x: this.aiStartSpin.x + (this.aiPlan.spin.x - this.aiStartSpin.x) * ease,
        y: this.aiStartSpin.y + (this.aiPlan.spin.y - this.aiStartSpin.y) * ease,
      };
      this.emitSpin();

      if (this.aiTimer <= 0) {
        this.state.phase = 'CHARGING';
        this.aiDuration = 0.36;
        this.aiTimer = this.aiDuration;
        this.aiStage = 'CHARGING_PULL';
      }
      return;
    }

    if (this.aiStage === 'CHARGING_PULL' && this.aiPlan) {
      this.aiTimer -= dt;
      const t = clamp(1 - this.aiTimer / this.aiDuration, 0, 1);
      this.power = this.aiPlan.power * (1 - Math.pow(1 - t, 2));
      this.emitPower();
      if (this.aiTimer <= 0) {
        this.power = this.aiPlan.power;
        this.resetAiState();
        this.tryFireShot();
      }
    }
  }

  private update(dt: number): void {
    this.updateFx(dt);
    this.updateTurnTimer();

    if (this.state.phase === 'STRIKING') {
      this.strikeTimer -= dt;
      const progress = clamp(1 - this.strikeTimer / STRIKE_DURATION, 0, 1);
      const maxPull = this.shotPowerSnapshot * (MAX_PULL_DISTANCE * 0.72);
      this.strikeOffset = progress * (maxPull + 12);

      if (this.strikeTimer <= 0) {
        this.executeShotImpulse();
      }
      return;
    }

    if (this.state.phase === 'SIMULATING') {
      // Fixed 1/60s timestep accumulator for deterministic parity with multiplayer server
      this.physicsAccum += dt;
      let stopped = false;

      while (this.physicsAccum >= FIXED_PHYSICS_DT) {
        this.physicsAccum -= FIXED_PHYSICS_DT;
        stopped = stepPhysics(
          this.balls,
          this.pockets,
          this.cushions,
          FIXED_PHYSICS_DT,
          this.activeShotEvents,
          {
            onBallHit: (speed) => this.sound.playBallCollision(speed),
            onHardBallHit: (pos, speed) => {
              this.impactSparks.push({
                pos: { x: pos.x, y: pos.y },
                strength: clamp((speed - 450) / 800, 0.25, 1),
                progress: 0,
              });
            },
            onCushionHit: (speed) => this.sound.playCushionHit(speed),
            onPocket: (ball) => {
              this.sound.playPocket();
              this.spawnPocketFx(ball);
            },
            onJumpLand: (impactVz) => this.sound.playJumpLand(impactVz),
          },
          this.state.tableModel
        );
        if (stopped) {
          this.physicsAccum = 0;
          break;
        }
      }

      if (stopped) {
        if (this.state.mode === 'online') {
          this.awaitingOnlineTurnState = true;
          this.hooks.onOnlineSimDone?.();
        } else {
          this.finishShot();
        }
      }
      return;
    }

    this.updateAi(dt);
  }

  private finishShot(): void {
    const resolution = resolveShot(
      this.state,
      this.activeShotEvents,
      this.ballsBeforeShot,
      this.balls
    );

    if (resolution.spotEightBall) {
      const eight = this.balls.find((b) => b.isEight);
      if (eight) {
        const spot = findSafeSpot(
          { x: FOOT_SPOT_X, y: TABLE_CENTER_Y },
          this.balls,
          this.pockets,
          false
        );
        eight.pocketed = false;
        eight.pocketAnim = undefined;
        eight.pos.x = spot.x;
        eight.pos.y = spot.y;
        eight.vel.x = 0;
        eight.vel.y = 0;
      }
    }

    if (resolution.spotBallIds && resolution.spotBallIds.length > 0) {
      for (const ballId of resolution.spotBallIds) {
        const target = this.balls.find((b) => b.id === ballId);
        if (!target) continue;
        const spot = findSafeSpot(
          { x: FOOT_SPOT_X, y: TABLE_CENTER_Y },
          this.balls,
          this.pockets,
          false
        );
        target.pocketed = false;
        target.pocketAnim = undefined;
        target.pos.x = spot.x;
        target.pos.y = spot.y;
        target.vel.x = 0;
        target.vel.y = 0;
      }
    }

    if (resolution.respawnCueBall) {
      const cue = this.getCueBall();
      if (cue) {
        const spot = findSafeSpot(
          { x: HEAD_STRING_X - 50, y: TABLE_CENTER_Y },
          this.balls,
          this.pockets,
          false
        );
        cue.pocketed = false;
        cue.pocketAnim = undefined;
        cue.pos.x = spot.x;
        cue.pos.y = spot.y;
        cue.vel.x = 0;
        cue.vel.y = 0;
      }
    }

    for (const ball of this.balls) {
      if (ball.pocketed && ball.pocketAnim && ball.pocketAnim.progress >= 1) {
        ball.pocketAnim = undefined;
      }
    }

    this.state = resolution.nextState;
    this.cueType = this.state.isBreakShot ? 'break' : 'play';
    this.resetAiState();

    if (this.state.lastScoreDelta) {
      const isNegative = this.state.lastScoreDelta.startsWith('-');
      this.floatingTexts.push({
        pos: { x: TABLE_CENTER_X, y: TABLE_CENTER_Y - 12 },
        text: this.state.lastScoreDelta,
        color: isNegative ? '#f87171' : '#facc15',
        progress: 0,
      });
    }

    if (this.state.phase === 'GAME_OVER') {
      this.sound.playWin();
      this.floatingTexts.push({
        pos: { x: TABLE_CENTER_X, y: TABLE_CENTER_Y - 20 },
        text: `${this.state.players[this.state.winner!]?.name ?? 'Người thắng'} thắng!`,
        color: '#facc15',
        progress: 0,
      });
      this.hooks.onLocalMatchEnd?.(
        this.state.winner === 1,
        this.state.mode,
        this.state.aiDifficulty
      );
    } else if (this.state.foulText) {
      this.sound.playFoul();
    }

    this.cueBallValid = true;
    this.emitCueType();
    this.emitState();
  }

  private draw(): void {
    const activeSkin =
      this.state.players[this.state.currentPlayer]?.cueSkin ?? this.localCueSkin;

    this.renderer.render({
      balls: this.balls,
      pockets: this.pockets,
      cushions: this.cushions,
      state: this.state,
      aimAngle: this.aimAngle,
      power: this.power,
      strikeOffset: this.strikeOffset,
      spin: this.spin,
      cueSkin: activeSkin,
      cueType: this.cueType,
      cueBallValid: this.cueBallValid,
      isDraggingCueBall: this.isDraggingCueBall,
      hoveringCueBall: this.hoveringCueBall,
      pocketFlashes: this.pocketFlashes,
      impactSparks: this.impactSparks,
      floatingTexts: this.floatingTexts,
      timeSec: this.timeSec,
    });
  }

  private emitCueType(): void {
    this.hooks.onCueTypeChange?.(this.cueType, this.isPlayerSnookered());
  }

  private emitState(): void {
    this.hooks.onStateChange?.(this.state, this.balls);
  }

  private emitPower(): void {
    this.hooks.onPowerChange?.(this.power, this.state.phase === 'CHARGING');
  }

  private emitSpin(): void {
    this.hooks.onSpinChange?.({ ...this.spin });
  }
}
