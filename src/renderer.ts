import {
  BALL_RADIUS,
  CANVAS_HEIGHT,
  CANVAS_WIDTH,
  CUE_SKINS,
  CUE_TYPE_SPECS,
  FELT_BOTTOM,
  FELT_HEIGHT,
  FELT_LEFT,
  FELT_RIGHT,
  FELT_TOP,
  FELT_WIDTH,
  FOOT_SPOT_X,
  HEAD_STRING_X,
  MAX_PULL_DISTANCE,
  TABLE_CENTER_X,
  TABLE_CENTER_Y,
  TABLE_MODELS,
  TABLE_THEMES,
  type TableModelSpec,
} from './constants';
import { clamp, IDENTITY_QUAT, quatToBasis } from './math';
import { computeAimRay, computeJumpPreview, computeSquirtAngle } from './physics';
import { getLowestRemainingBallId, isLegalTargetBall, isPlayerOnEightBall } from './rules';
import type {
  Ball,
  CueSkinId,
  CueSpin,
  CueType,
  CushionSegment,
  FloatingTextFX,
  GameState,
  ImpactSparkFX,
  Pocket,
  PocketFlashFX,
  TableModelId,
  TableThemeId,
  Vec2,
  Vec3,
} from './types';

export interface RenderOptions {
  balls: Ball[];
  pockets: Pocket[];
  cushions: CushionSegment[];
  state: GameState;
  aimAngle: number;
  power: number;
  strikeOffset: number;
  spin: CueSpin;
  cueSkin: CueSkinId;
  cueType: CueType;
  cueBallValid: boolean;
  isDraggingCueBall: boolean;
  hoveringCueBall: boolean;
  pocketFlashes: PocketFlashFX[];
  impactSparks: ImpactSparkFX[];
  floatingTexts: FloatingTextFX[];
  timeSec: number;
}

export class PoolRenderer {
  private ctx: CanvasRenderingContext2D;
  private cachedPockets: Pocket[] = [];
  private cachedCushions: CushionSegment[] = [];
  private currentThemeId: TableThemeId = 'emerald';
  private currentTableModel: TableModelId = 'aplus';

  constructor(private canvas: HTMLCanvasElement) {
    const context = canvas.getContext('2d');
    if (!context) {
      throw new Error('Could not initialize 2D canvas context');
    }
    this.ctx = context;
    this.configureDpi();
  }

  public configureDpi(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.round(CANVAS_WIDTH * dpr);
    const targetH = Math.round(CANVAS_HEIGHT * dpr);
    if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
      this.canvas.width = targetW;
      this.canvas.height = targetH;
    }
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  public buildTableCache(
    pockets: Pocket[],
    cushions: CushionSegment[],
    themeId: TableThemeId = this.currentThemeId,
    tableModelId: TableModelId = this.currentTableModel
  ): void {
    this.cachedPockets = pockets;
    this.cachedCushions = cushions;
    this.currentThemeId = themeId;
    this.currentTableModel = tableModelId;
  }

  private drawTable(ctx: CanvasRenderingContext2D): void {
    const theme = TABLE_THEMES[this.currentThemeId] ?? TABLE_THEMES.emerald;
    const spec = TABLE_MODELS[this.currentTableModel] ?? TABLE_MODELS.aplus;
    const pockets = this.cachedPockets;
    const cushions = this.cachedCushions;

    // Outer wooden frame
    this.drawRoundedRect(ctx, 0, 0, CANVAS_WIDTH, CANVAS_HEIGHT, 24);
    const woodGrad = ctx.createLinearGradient(0, 0, 0, CANVAS_HEIGHT);
    woodGrad.addColorStop(0, theme.woodStops[0]);
    woodGrad.addColorStop(0.18, theme.woodStops[1]);
    woodGrad.addColorStop(0.5, theme.woodStops[2]);
    woodGrad.addColorStop(0.85, theme.woodStops[3]);
    woodGrad.addColorStop(1, theme.woodStops[4]);
    ctx.fillStyle = woodGrad;
    ctx.fill();

    // Subtle wood grain sheen stripes
    ctx.save();
    this.drawRoundedRect(ctx, 0, 0, CANVAS_WIDTH, CANVAS_HEIGHT, 24);
    ctx.clip();
    ctx.strokeStyle = 'rgba(255, 220, 170, 0.045)';
    ctx.lineWidth = 3;
    for (let y = 8; y < CANVAS_HEIGHT; y += 22) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.bezierCurveTo(
        CANVAS_WIDTH * 0.33,
        y + Math.sin(y * 0.07) * 5,
        CANVAS_WIDTH * 0.66,
        y - Math.cos(y * 0.05) * 5,
        CANVAS_WIDTH,
        y
      );
      ctx.stroke();
    }
    ctx.restore();

    // Inner bevel trim
    this.drawRoundedRect(ctx, 10, 10, CANVAS_WIDTH - 20, CANVAS_HEIGHT - 20, 18);
    ctx.strokeStyle = 'rgba(255, 224, 178, 0.14)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Dark recessed rail bed under felt
    this.drawRoundedRect(ctx, 32, 32, CANVAS_WIDTH - 64, CANVAS_HEIGHT - 64, 14);
    ctx.fillStyle = theme.railBed;
    ctx.fill();

    // Main felt surface with radial lighting
    ctx.save();
    ctx.beginPath();
    ctx.rect(FELT_LEFT - 26, FELT_TOP - 26, FELT_WIDTH + 52, FELT_HEIGHT + 52);
    ctx.clip();

    const feltGrad = ctx.createRadialGradient(
      TABLE_CENTER_X,
      TABLE_CENTER_Y,
      40,
      TABLE_CENTER_X,
      TABLE_CENTER_Y,
      FELT_WIDTH * 0.62
    );
    feltGrad.addColorStop(0, theme.feltInner);
    feltGrad.addColorStop(0.55, theme.feltMid);
    feltGrad.addColorStop(1, theme.feltOuter);
    ctx.fillStyle = feltGrad;
    ctx.fillRect(FELT_LEFT - 26, FELT_TOP - 26, FELT_WIDTH + 52, FELT_HEIGHT + 52);
    ctx.restore();

    this.drawCushionBanks(ctx, cushions, theme.bankColor, theme.bankHighlight, spec);

    // Inner rail drop shadows onto felt
    const shadowTop = ctx.createLinearGradient(0, FELT_TOP, 0, FELT_TOP + 22);
    shadowTop.addColorStop(0, 'rgba(0, 0, 0, 0.42)');
    shadowTop.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = shadowTop;
    ctx.fillRect(FELT_LEFT, FELT_TOP, FELT_WIDTH, 22);

    const shadowBottom = ctx.createLinearGradient(0, FELT_BOTTOM - 22, 0, FELT_BOTTOM);
    shadowBottom.addColorStop(0, 'rgba(0, 0, 0, 0)');
    shadowBottom.addColorStop(1, 'rgba(0, 0, 0, 0.38)');
    ctx.fillStyle = shadowBottom;
    ctx.fillRect(FELT_LEFT, FELT_BOTTOM - 22, FELT_WIDTH, 22);

    const shadowLeft = ctx.createLinearGradient(FELT_LEFT, 0, FELT_LEFT + 20, 0);
    shadowLeft.addColorStop(0, 'rgba(0, 0, 0, 0.38)');
    shadowLeft.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = shadowLeft;
    ctx.fillRect(FELT_LEFT, FELT_TOP, 20, FELT_HEIGHT);

    const shadowRight = ctx.createLinearGradient(FELT_RIGHT - 20, 0, FELT_RIGHT, 0);
    shadowRight.addColorStop(0, 'rgba(0, 0, 0, 0)');
    shadowRight.addColorStop(1, 'rgba(0, 0, 0, 0.38)');
    ctx.fillStyle = shadowRight;
    ctx.fillRect(FELT_RIGHT - 20, FELT_TOP, 20, FELT_HEIGHT);

    // Head string & spots
    ctx.save();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([7, 7]);
    ctx.beginPath();
    ctx.moveTo(HEAD_STRING_X, FELT_TOP + 2);
    ctx.lineTo(HEAD_STRING_X, FELT_BOTTOM - 2);
    ctx.stroke();
    ctx.setLineDash([]);

    for (const sx of [HEAD_STRING_X, FOOT_SPOT_X]) {
      ctx.beginPath();
      ctx.arc(sx, TABLE_CENTER_Y, 4, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
      ctx.fill();
    }
    ctx.restore();

    this.drawBrandSignature(ctx, spec);
    this.drawRailDiamonds(ctx);
    this.drawPockets(ctx, pockets, spec);
  }

  private drawBrandSignature(
    ctx: CanvasRenderingContext2D,
    spec: TableModelSpec
  ): void {
    // Subtle tournament brand watermark on center felt
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(255, 255, 255, 0.065)';
    ctx.font = '800 32px "Be Vietnam Pro", "Segoe UI", system-ui, sans-serif';
    ctx.fillText(spec.badgeText, TABLE_CENTER_X, TABLE_CENTER_Y - 12);
    ctx.font = '700 11px "JetBrains Mono", monospace';
    ctx.fillStyle = 'rgba(255, 255, 255, 0.055)';
    ctx.fillText(`${spec.pocketInches} • ${spec.origin.toUpperCase()}`, TABLE_CENTER_X, TABLE_CENTER_Y + 14);
    ctx.restore();

    // Metallic brand nameplate between bottom rail diamonds 5 & 6 (x = 802.5)
    const plateW = 102;
    const plateH = 16;
    const plateX = 802.5 - plateW * 0.5;
    const plateY = CANVAS_HEIGHT - 23 - plateH * 0.5;
    ctx.save();
    this.drawRoundedRect(ctx, plateX, plateY, plateW, plateH, 4);
    const plateGrad = ctx.createLinearGradient(0, plateY, 0, plateY + plateH);
    plateGrad.addColorStop(0, '#1e242b');
    plateGrad.addColorStop(0.5, '#0f1318');
    plateGrad.addColorStop(1, '#1a2026');
    ctx.fillStyle = plateGrad;
    ctx.fill();
    ctx.strokeStyle = spec.plateAccent;
    ctx.lineWidth = 1.1;
    ctx.stroke();

    ctx.fillStyle = spec.plateAccent;
    ctx.font = '800 8.5px "JetBrains Mono", "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${spec.badgeText} ${spec.pocketInches}`, 802.5, CANVAS_HEIGHT - 22.5);
    ctx.restore();
  }

  private drawCushionBanks(
    ctx: CanvasRenderingContext2D,
    cushions: CushionSegment[],
    bankColor: string,
    bankHighlight: string,
    spec: TableModelSpec
  ): void {
    const cj = spec.cornerJaw;
    const sj = spec.sideJaw;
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

    const drawPoly = (pts: Vec2[]) => {
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
      ctx.closePath();
      ctx.fillStyle = bankColor;
      ctx.fill();
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.55)';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    };

    drawPoly([
      { x: cornerBackLeftX, y: backTop },
      { x: TABLE_CENTER_X - sideHalf, y: backTop },
      { x: TABLE_CENTER_X - sj, y: FELT_TOP },
      { x: FELT_LEFT + cj, y: FELT_TOP },
    ]);
    drawPoly([
      { x: TABLE_CENTER_X + sideHalf, y: backTop },
      { x: cornerBackRightX, y: backTop },
      { x: FELT_RIGHT - cj, y: FELT_TOP },
      { x: TABLE_CENTER_X + sj, y: FELT_TOP },
    ]);
    drawPoly([
      { x: FELT_LEFT + cj, y: FELT_BOTTOM },
      { x: TABLE_CENTER_X - sj, y: FELT_BOTTOM },
      { x: TABLE_CENTER_X - sideHalf, y: backBottom },
      { x: cornerBackLeftX, y: backBottom },
    ]);
    drawPoly([
      { x: TABLE_CENTER_X + sj, y: FELT_BOTTOM },
      { x: FELT_RIGHT - cj, y: FELT_BOTTOM },
      { x: cornerBackRightX, y: backBottom },
      { x: TABLE_CENTER_X + sideHalf, y: backBottom },
    ]);
    drawPoly([
      { x: backLeft, y: cornerBackTopY },
      { x: FELT_LEFT, y: FELT_TOP + cj },
      { x: FELT_LEFT, y: FELT_BOTTOM - cj },
      { x: backLeft, y: cornerBackBottomY },
    ]);
    drawPoly([
      { x: FELT_RIGHT, y: FELT_TOP + cj },
      { x: backRight, y: cornerBackTopY },
      { x: backRight, y: cornerBackBottomY },
      { x: FELT_RIGHT, y: FELT_BOTTOM - cj },
    ]);

    ctx.strokeStyle = bankHighlight;
    ctx.lineWidth = 1.6;
    ctx.lineCap = 'round';
    for (const seg of cushions) {
      if (seg.isJaw) continue;
      ctx.beginPath();
      ctx.moveTo(seg.a.x, seg.a.y);
      ctx.lineTo(seg.b.x, seg.b.y);
      ctx.stroke();
    }
  }

  private drawRailDiamonds(ctx: CanvasRenderingContext2D): void {
    const drawDiamond = (x: number, y: number) => {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = '#e5c17d';
      ctx.fillRect(-3.6, -3.6, 7.2, 7.2);
      ctx.strokeStyle = '#73531f';
      ctx.lineWidth = 0.8;
      ctx.strokeRect(-3.6, -3.6, 7.2, 7.2);
      ctx.restore();
    };

    const topY = 23;
    const bottomY = CANVAS_HEIGHT - 23;
    for (let i = 1; i <= 7; i++) {
      if (i === 4) continue;
      const x = FELT_LEFT + (FELT_WIDTH / 8) * i;
      drawDiamond(x, topY);
      drawDiamond(x, bottomY);
    }

    const leftX = 23;
    const rightX = CANVAS_WIDTH - 23;
    for (let i = 1; i <= 3; i++) {
      const y = FELT_TOP + (FELT_HEIGHT / 4) * i;
      drawDiamond(leftX, y);
      drawDiamond(rightX, y);
    }
  }

  private drawPockets(
    ctx: CanvasRenderingContext2D,
    pockets: Pocket[],
    spec: TableModelSpec
  ): void {
    const stops = spec.pocketPlateStops;
    for (const pocket of pockets) {
      const brassGrad = ctx.createRadialGradient(
        pocket.pos.x,
        pocket.pos.y,
        pocket.radius * 0.72,
        pocket.pos.x,
        pocket.pos.y,
        pocket.radius + 9
      );
      brassGrad.addColorStop(0, stops[0]);
      brassGrad.addColorStop(0.55, stops[1]);
      brassGrad.addColorStop(0.85, stops[2]);
      brassGrad.addColorStop(1, stops[3]);

      ctx.beginPath();
      ctx.arc(pocket.pos.x, pocket.pos.y, pocket.radius + 7, 0, Math.PI * 2);
      ctx.fillStyle = brassGrad;
      ctx.fill();

      const holeGrad = ctx.createRadialGradient(
        pocket.pos.x,
        pocket.pos.y,
        4,
        pocket.pos.x,
        pocket.pos.y,
        pocket.radius
      );
      holeGrad.addColorStop(0, '#020202');
      holeGrad.addColorStop(0.75, '#0b0b0b');
      holeGrad.addColorStop(1, '#1c1c1c');

      ctx.beginPath();
      ctx.arc(pocket.pos.x, pocket.pos.y, pocket.radius, 0, Math.PI * 2);
      ctx.fillStyle = holeGrad;
      ctx.fill();
    }
  }

  public render(opts: RenderOptions): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.round(CANVAS_WIDTH * dpr);
    const targetH = Math.round(CANVAS_HEIGHT * dpr);
    if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
      this.canvas.width = targetW;
      this.canvas.height = targetH;
    }
    const ctx = this.ctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
    this.cachedPockets = opts.pockets;
    this.cachedCushions = opts.cushions;
    this.currentTableModel = opts.state.tableModel ?? this.currentTableModel;
    this.drawTable(ctx);

    const cueBall = opts.balls.find((b) => b.isCue);

    // 8-ball target pocket rings & Call-Pocket bullseye indicator
    const isOnEight =
      isPlayerOnEightBall(opts.state, opts.balls) &&
      (opts.state.phase === 'AIMING' || opts.state.phase === 'CHARGING');

    if (isOnEight) {
      const pulse = 0.5 + 0.5 * Math.sin(opts.timeSec * 4.5);
      ctx.save();
      for (const pocket of opts.pockets) {
        const isCalled = opts.state.calledPocketId === pocket.id;
        ctx.beginPath();
        ctx.arc(
          pocket.pos.x,
          pocket.pos.y,
          pocket.radius + (isCalled ? 6 : 4 + pulse * 5),
          0,
          Math.PI * 2
        );
        if (isCalled) {
          ctx.strokeStyle = '#facc15';
          ctx.lineWidth = 4;
          ctx.stroke();

          ctx.beginPath();
          ctx.arc(pocket.pos.x, pocket.pos.y, pocket.radius + 14 + pulse * 4, 0, Math.PI * 2);
          ctx.strokeStyle = `rgba(250, 204, 21, ${0.4 + pulse * 0.45})`;
          ctx.lineWidth = 2;
          ctx.stroke();

          // Small "CHỌN" badge inside the called pocket
          ctx.font = '800 10px "Segoe UI", system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = '#fde047';
          ctx.fillText('ĐÃ CHỌN', pocket.pos.x, pocket.pos.y);
        } else {
          ctx.strokeStyle = opts.state.callPocket8
            ? `rgba(255, 255, 255, ${0.28 + pulse * 0.35})`
            : `rgba(250, 204, 21, ${0.28 + pulse * 0.42})`;
          ctx.lineWidth = 2.5;
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    // Kitchen highlight when dragging cue ball on break
    if (opts.state.isBreakShot && opts.isDraggingCueBall) {
      ctx.save();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
      ctx.fillRect(FELT_LEFT, FELT_TOP, HEAD_STRING_X - FELT_LEFT, FELT_HEIGHT);
      ctx.strokeStyle = 'rgba(134, 239, 172, 0.5)';
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 6]);
      ctx.beginPath();
      ctx.moveTo(HEAD_STRING_X, FELT_TOP);
      ctx.lineTo(HEAD_STRING_X, FELT_BOTTOM);
      ctx.stroke();
      ctx.restore();
    }

    // Pocket drop ripple flashes
    for (const flash of opts.pocketFlashes) {
      const ease = 1 - Math.pow(1 - flash.progress, 2);
      ctx.save();
      ctx.beginPath();
      ctx.arc(flash.pos.x, flash.pos.y, 20 + ease * 28, 0, Math.PI * 2);
      ctx.strokeStyle = flash.color;
      ctx.globalAlpha = (1 - flash.progress) * 0.85;
      ctx.lineWidth = 4 * (1 - flash.progress * 0.6);
      ctx.stroke();
      ctx.restore();
    }

    // Pocketed ball shrinking animations
    for (const ball of opts.balls) {
      if (ball.pocketed && ball.pocketAnim && ball.pocketAnim.progress < 1) {
        const t = ball.pocketAnim.progress;
        const ease = 1 - Math.pow(1 - t, 2);
        const x =
          ball.pocketAnim.startPos.x +
          (ball.pocketAnim.pocketPos.x - ball.pocketAnim.startPos.x) * ease;
        const y =
          ball.pocketAnim.startPos.y +
          (ball.pocketAnim.pocketPos.y - ball.pocketAnim.startPos.y) * ease;
        const r = ball.radius * (1 - ease * 0.45);
        ctx.save();
        ctx.globalAlpha = 1 - ease * 0.9;
        this.drawBall(ctx, ball, x, y, r);
        ctx.restore();
      }
    }

    // Aiming guides underneath cue stick
    const showAim =
      cueBall &&
      !cueBall.pocketed &&
      !opts.isDraggingCueBall &&
      (opts.state.phase === 'AIMING' || opts.state.phase === 'CHARGING');

    if (showAim && cueBall) {
      this.drawAimGuide(ctx, cueBall, opts);
    }

    // Active ball ground shadows (offset & soften when airborne during jump shots)
    for (const ball of opts.balls) {
      if (ball.pocketed) continue;
      const z = ball.z ?? 0;
      const shadowAlpha = 0.34 * clamp(1 - z / 130, 0.18, 1);
      ctx.beginPath();
      ctx.ellipse(
        ball.pos.x + 3.5 + z * 0.45,
        ball.pos.y + 4.5 + z * 0.55,
        ball.radius * (1.02 + z * 0.003),
        ball.radius * (0.94 + z * 0.003),
        0,
        0,
        Math.PI * 2
      );
      ctx.fillStyle = `rgba(0, 0, 0, ${shadowAlpha.toFixed(3)})`;
      ctx.fill();
    }

    // Active balls (grounded first, airborne rendered on top with 3D lift scale)
    const activeBalls = opts.balls
      .filter((b) => !b.pocketed)
      .sort((a, b) => (a.z ?? 0) - (b.z ?? 0));
    const lowestTargetId =
      (opts.state.variant === '9ball' ||
        opts.state.variant === '10ball' ||
        opts.state.variant === 'den') &&
      (opts.state.phase === 'AIMING' || opts.state.phase === 'CHARGING')
        ? getLowestRemainingBallId(opts.balls)
        : null;
    const denScoreMap =
      opts.state.variant === 'den' ? opts.state.denConfig?.scoreMap : undefined;

    for (const ball of activeBalls) {
      const z = ball.z ?? 0;
      const liftX = ball.pos.x - z * 0.08;
      const liftY = ball.pos.y - z * 0.36;
      const liftR = ball.radius * (1 + z / 210);

      // Subtle golden halo on scoring balls in Đánh Đền mode
      const scorePts = denScoreMap ? denScoreMap[ball.id] ?? 0 : 0;
      if (scorePts > 0 && !ball.isCue) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(liftX, liftY, liftR + 3.5, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(250, 204, 21, 0.72)';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.restore();
      }

      // Pulsing target ring on lowest-numbered ball in 9-Ball / 10-Ball / Đánh Đền
      if (lowestTargetId !== null && ball.id === lowestTargetId && !ball.isCue) {
        const pulse = 0.5 + 0.5 * Math.sin(opts.timeSec * 5.2);
        ctx.save();
        ctx.beginPath();
        ctx.arc(liftX, liftY, liftR + 5 + pulse * 3, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(56, 189, 248, ${0.42 + pulse * 0.45})`;
        ctx.lineWidth = 2.2;
        ctx.setLineDash([5, 4]);
        ctx.stroke();
        ctx.restore();
      }

      this.drawBall(ctx, ball, liftX, liftY, liftR);

      // Crisp "+Nđ" pill floating just above each scoring ball in Đánh Đền mode
      if (scorePts > 0 && !ball.isCue) {
        ctx.save();
        const tag = `+${scorePts}đ`;
        ctx.font = '800 9.5px "JetBrains Mono", "Segoe UI", sans-serif';
        const tw = Math.max(22, ctx.measureText(tag).width + 7);
        const th = 13;
        const tx = liftX - tw * 0.5;
        const ty = liftY - liftR - 15;
        this.drawRoundedRect(ctx, tx, ty, tw, th, 6.5);
        ctx.fillStyle = 'rgba(18, 15, 6, 0.9)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(250, 204, 21, 0.85)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = '#fde047';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(tag, liftX, ty + th * 0.5 + 0.5);
        ctx.restore();
      }
    }

    // High-speed collision spark rings
    for (const spark of opts.impactSparks) {
      const ease = 1 - Math.pow(1 - spark.progress, 2);
      const r = 4 + ease * (16 + spark.strength * 14);
      ctx.save();
      ctx.beginPath();
      ctx.arc(spark.pos.x, spark.pos.y, r, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(255, 252, 235, ${(1 - spark.progress) * 0.85})`;
      ctx.lineWidth = Math.max(1, 3.2 * (1 - spark.progress));
      ctx.stroke();
      ctx.restore();
    }

    // Ball-in-hand / kitchen drag indicator ring
    if (
      cueBall &&
      !cueBall.pocketed &&
      (opts.state.phase === 'BALL_IN_HAND' || opts.isDraggingCueBall)
    ) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(cueBall.pos.x, cueBall.pos.y, cueBall.radius + 7, 0, Math.PI * 2);
      ctx.strokeStyle = opts.cueBallValid ? '#4ade80' : '#f87171';
      ctx.lineWidth = 3;
      ctx.setLineDash([5, 4]);
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(cueBall.pos.x, cueBall.pos.y, cueBall.radius + 11, 0, Math.PI * 2);
      ctx.strokeStyle = opts.cueBallValid
        ? 'rgba(74, 222, 128, 0.25)'
        : 'rgba(248, 113, 113, 0.35)';
      ctx.lineWidth = 2;
      ctx.setLineDash([]);
      ctx.stroke();
      ctx.restore();
    } else if (
      cueBall &&
      !cueBall.pocketed &&
      opts.state.isBreakShot &&
      opts.state.phase === 'AIMING' &&
      opts.hoveringCueBall &&
      !opts.state.isAiTurn
    ) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(cueBall.pos.x, cueBall.pos.y, cueBall.radius + 6, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(250, 204, 21, 0.75)';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();
    }

    // Cue stick
    const showCue =
      cueBall &&
      !cueBall.pocketed &&
      !opts.isDraggingCueBall &&
      (opts.state.phase === 'AIMING' ||
        opts.state.phase === 'CHARGING' ||
        opts.state.phase === 'STRIKING');

    if (showCue && cueBall) {
      this.drawCueStick(
        ctx,
        cueBall.pos,
        opts.aimAngle,
        opts.power,
        opts.strikeOffset,
        opts.spin,
        opts.cueSkin,
        opts.cueType,
        opts.state.phase === 'CHARGING'
      );
    }

    // Floating table callout badges (rounded dark-glass pills with colored border)
    for (const ft of opts.floatingTexts) {
      const y = ft.pos.y - ft.progress * 32;
      const alpha = 1 - Math.pow(ft.progress, 1.5);
      ctx.save();
      ctx.globalAlpha = Math.max(0, alpha);
      ctx.font = '800 14px "Be Vietnam Pro", "Segoe UI", system-ui, sans-serif';
      const metrics = ctx.measureText(ft.text);
      const padX = 12;
      const pillW = Math.max(54, metrics.width + padX * 2);
      const pillH = 28;
      const px = ft.pos.x - pillW * 0.5;
      const py = y - pillH * 0.5;

      this.drawRoundedRect(ctx, px, py, pillW, pillH, 14);
      ctx.fillStyle = 'rgba(8, 16, 14, 0.88)';
      ctx.fill();
      ctx.lineWidth = 1.8;
      ctx.strokeStyle = ft.color;
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = ft.color;
      ctx.fillText(ft.text, ft.pos.x, y + 0.5);
      ctx.restore();
    }
  }

  private drawAimGuide(
    ctx: CanvasRenderingContext2D,
    cueBall: Ball,
    opts: RenderOptions
  ): void {
    const dir = { x: Math.cos(opts.aimAngle), y: Math.sin(opts.aimAngle) };

    // Jump Cue 3D Parabolic Arc + Landing Target Ring Preview
    if (opts.cueType === 'jump') {
      const previewPower = opts.power > 0.03 ? opts.power : 0.55;
      const jump = computeJumpPreview(
        cueBall.pos,
        dir,
        previewPower,
        opts.balls,
        opts.cushions
      );
      const ok = jump.clearsObstacle && !jump.landsOffTable;
      const arcColor = ok ? '#38bdf8' : '#f87171';

      ctx.save();
      // Airborne parabolic arc drawn in screen-lifted coordinates
      const midX = (cueBall.pos.x + jump.landingPos.x) * 0.5;
      const midY = (cueBall.pos.y + jump.landingPos.y) * 0.5 - (42 + previewPower * 38);
      ctx.beginPath();
      ctx.moveTo(cueBall.pos.x, cueBall.pos.y);
      ctx.quadraticCurveTo(midX, midY, jump.landingPos.x, jump.landingPos.y);
      ctx.strokeStyle = arcColor;
      ctx.lineWidth = 2.6;
      ctx.setLineDash([7, 5]);
      ctx.stroke();
      ctx.setLineDash([]);

      // Ground projection shadow under arc
      ctx.beginPath();
      ctx.moveTo(cueBall.pos.x, cueBall.pos.y);
      ctx.lineTo(jump.landingPos.x, jump.landingPos.y);
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.25)';
      ctx.lineWidth = 1.6;
      ctx.stroke();

      // ◎ Landing Target Ring
      const lx = jump.landingPos.x;
      const ly = jump.landingPos.y;
      ctx.beginPath();
      ctx.arc(lx, ly, BALL_RADIUS, 0, Math.PI * 2);
      ctx.strokeStyle = arcColor;
      ctx.lineWidth = 2.4;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(lx, ly, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = arcColor;
      ctx.fill();

      // Label above landing ring
      ctx.font = '700 11px "Segoe UI", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = ok ? '#bae6fd' : '#fecaca';
      ctx.fillText(
        jump.landsOffTable ? 'VĂNG BÀN!' : ok ? 'Điểm đáp' : 'Vướng bi!',
        lx,
        ly - BALL_RADIUS - 7
      );

      // Post-landing target ghost ball preview
      if (ok && jump.postLandingGhost.hitBall && jump.postLandingGhost.targetDir) {
        const gp = jump.postLandingGhost.ghostPos;
        const hb = jump.postLandingGhost.hitBall;
        const td = jump.postLandingGhost.targetDir;
        ctx.beginPath();
        ctx.moveTo(lx, ly);
        ctx.lineTo(gp.x, gp.y);
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
        ctx.lineWidth = 1.6;
        ctx.setLineDash([5, 5]);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.beginPath();
        ctx.arc(gp.x, gp.y, BALL_RADIUS, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)';
        ctx.lineWidth = 1.6;
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(hb.pos.x, hb.pos.y);
        ctx.lineTo(hb.pos.x + td.x * 78, hb.pos.y + td.y * 78);
        ctx.strokeStyle = 'rgba(253, 224, 71, 0.85)';
        ctx.lineWidth = 2.2;
        ctx.stroke();
      }
      ctx.restore();
      return;
    }

    const ray = computeAimRay(cueBall.pos, dir, opts.balls, opts.cushions, opts.spin);

    const isLegal = ray.hitBall
      ? isLegalTargetBall(opts.state, opts.balls, ray.hitBall.id)
      : true;

    const mainColor = isLegal
      ? 'rgba(255, 255, 255, 0.78)'
      : 'rgba(248, 113, 113, 0.85)';

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(cueBall.pos.x, cueBall.pos.y);
    ctx.lineTo(ray.ghostPos.x, ray.ghostPos.y);
    ctx.strokeStyle = mainColor;
    ctx.lineWidth = 2;
    ctx.setLineDash([7, 6]);
    ctx.stroke();
    ctx.setLineDash([]);

    // Short departure squirt ("độ bạt") vector showing initial deviation off the cue tip
    if (Math.abs(opts.spin.x) > 0.05) {
      const previewPower = opts.power > 0.03 ? opts.power : 0.65;
      const squirtRad = computeSquirtAngle(
        opts.spin.x,
        previewPower,
        opts.cueSkin,
        opts.cueType
      );
      const squirtDeg = Math.abs((squirtRad * 180) / Math.PI);
      const launchAngle = opts.aimAngle + squirtRad;
      const arrowLen = 78;
      const ex = cueBall.pos.x + Math.cos(launchAngle) * arrowLen;
      const ey = cueBall.pos.y + Math.sin(launchAngle) * arrowLen;
      const sqColor = squirtDeg > 1.5 ? '#fbbf24' : '#38bdf8';

      ctx.beginPath();
      ctx.moveTo(cueBall.pos.x, cueBall.pos.y);
      ctx.lineTo(ex, ey);
      ctx.strokeStyle = sqColor;
      ctx.globalAlpha = 0.9;
      ctx.lineWidth = 2.6;
      ctx.stroke();

      // Arrowhead at end of departure vector
      const headLen = 9;
      ctx.beginPath();
      ctx.moveTo(ex, ey);
      ctx.lineTo(
        ex - Math.cos(launchAngle - 0.45) * headLen,
        ey - Math.sin(launchAngle - 0.45) * headLen
      );
      ctx.moveTo(ex, ey);
      ctx.lineTo(
        ex - Math.cos(launchAngle + 0.45) * headLen,
        ey - Math.sin(launchAngle + 0.45) * headLen
      );
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    ctx.beginPath();
    ctx.arc(ray.ghostPos.x, ray.ghostPos.y, BALL_RADIUS, 0, Math.PI * 2);
    ctx.strokeStyle = isLegal
      ? 'rgba(255, 255, 255, 0.75)'
      : 'rgba(248, 113, 113, 0.9)';
    ctx.lineWidth = 1.8;
    ctx.stroke();

    if (!isLegal && ray.hitBall) {
      ctx.beginPath();
      const s = 6;
      ctx.moveTo(ray.ghostPos.x - s, ray.ghostPos.y - s);
      ctx.lineTo(ray.ghostPos.x + s, ray.ghostPos.y + s);
      ctx.moveTo(ray.ghostPos.x + s, ray.ghostPos.y - s);
      ctx.lineTo(ray.ghostPos.x - s, ray.ghostPos.y + s);
      ctx.strokeStyle = 'rgba(248, 113, 113, 0.92)';
      ctx.lineWidth = 2.2;
      ctx.stroke();
    }

    if (ray.hitBall && ray.targetDir) {
      const targetLen = isLegal ? 96 : 48;
      ctx.beginPath();
      ctx.moveTo(ray.hitBall.pos.x, ray.hitBall.pos.y);
      ctx.lineTo(
        ray.hitBall.pos.x + ray.targetDir.x * targetLen,
        ray.hitBall.pos.y + ray.targetDir.y * targetLen
      );
      ctx.strokeStyle = isLegal
        ? 'rgba(253, 224, 71, 0.88)'
        : 'rgba(248, 113, 113, 0.65)';
      ctx.lineWidth = 2.4;
      ctx.stroke();

      if (ray.cueDeflectDir) {
        const deflectLen = 46;
        ctx.beginPath();
        ctx.moveTo(ray.ghostPos.x, ray.ghostPos.y);
        ctx.lineTo(
          ray.ghostPos.x + ray.cueDeflectDir.x * deflectLen,
          ray.ghostPos.y + ray.cueDeflectDir.y * deflectLen
        );
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.38)';
        ctx.lineWidth = 1.6;
        ctx.setLineDash([4, 4]);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    const hasSpin = Math.abs(opts.spin.x) > 0.04 || Math.abs(opts.spin.y) > 0.04;
    if (hasSpin && ray.cueCurvePoints.length > 1) {
      ctx.beginPath();
      ctx.moveTo(ray.cueCurvePoints[0].x, ray.cueCurvePoints[0].y);
      for (let i = 1; i < ray.cueCurvePoints.length; i++) {
        ctx.lineTo(ray.cueCurvePoints[i].x, ray.cueCurvePoints[i].y);
      }
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.92)';
      ctx.lineWidth = 2.4;
      ctx.setLineDash([6, 4]);
      ctx.stroke();
      ctx.setLineDash([]);

      const tip = ray.cueCurvePoints[ray.cueCurvePoints.length - 1];
      ctx.beginPath();
      ctx.arc(tip.x, tip.y, 4, 0, Math.PI * 2);
      ctx.fillStyle = '#38bdf8';
      ctx.fill();
    }

    ctx.restore();
  }

  private drawSphericalCap(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    r: number,
    pole: Vec3,
    h: number,
    color: string
  ): void {
    const s = Math.sqrt(Math.max(0, 1 - h * h));
    const az = pole.z;
    if (az <= -s) return;

    const sinT = Math.hypot(pole.x, pole.y);
    ctx.save();
    ctx.translate(cx, cy);
    if (sinT > 1e-5) {
      ctx.rotate(Math.atan2(-pole.y, pole.x));
    }

    ctx.fillStyle = color;
    if (az >= s) {
      ctx.beginPath();
      ctx.ellipse(h * sinT * r, 0, Math.max(0.5, s * az * r), s * r, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      return;
    }

    // Cap straddles the sphere silhouette limb: trace front ellipse arc then outer rim arc
    const c0 = clamp((h * az) / (s * Math.max(1e-6, sinT)), -1, 1);
    const t0 = Math.acos(c0);
    const xT = clamp(h / Math.max(1e-6, sinT), -1, 1);
    const alphaRim = Math.acos(xT);

    ctx.beginPath();
    const steps = 24;
    const tStart = t0;
    const tEnd = Math.PI * 2 - t0;
    for (let i = 0; i <= steps; i++) {
      const t = tStart + ((tEnd - tStart) * i) / steps;
      const px = (h * sinT + s * az * Math.cos(t)) * r;
      const py = -(s * Math.sin(t)) * r;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.arc(0, 0, r + 0.6, alphaRim, -alphaRim, true);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  private drawBall(
    ctx: CanvasRenderingContext2D,
    ball: Ball,
    x: number,
    y: number,
    r: number
  ): void {
    const { ex, ey, ez } = quatToBasis(ball.quat ?? IDENTITY_QUAT);
    const neg = (v: Vec3): Vec3 => ({ x: -v.x, y: -v.y, z: -v.z });

    ctx.save();

    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.clip();

    if (ball.isCue) {
      // Aramith Pro-Cup 6-dot "measle" cue ball so roll & side English pop visibly
      ctx.fillStyle = '#f8f6f0';
      ctx.fillRect(x - r, y - r, r * 2, r * 2);

      const poles = [ex, neg(ex), ey, neg(ey), ez, neg(ez)];
      const dotR = r * 0.145;
      for (const p of poles) {
        if (p.z <= 0.06) continue;
        const sx = x + p.x * r;
        const sy = y - p.y * r;
        const radR = Math.max(0.8, dotR * p.z);
        const phi = Math.atan2(-p.y, p.x);
        const alpha = p.z < 0.25 ? (p.z - 0.06) / 0.19 : 1;
        ctx.save();
        ctx.globalAlpha = clamp(alpha, 0, 1);
        ctx.beginPath();
        ctx.ellipse(sx, sy, radR, dotR, phi, 0, Math.PI * 2);
        ctx.fillStyle = '#dc2626';
        ctx.fill();
        ctx.restore();
      }
    } else if (ball.isStripe) {
      // Colored equatorial band + two analytical 3D tumbling white polar caps
      ctx.fillStyle = ball.color;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
      this.drawSphericalCap(ctx, x, y, r, ey, 0.54, '#faf8f2');
      this.drawSphericalCap(ctx, x, y, r, neg(ey), 0.54, '#faf8f2');
    } else {
      ctx.fillStyle = ball.color;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }

    // Dual opposite 3D tangent-plane number discs (at +ez and -ez)
    if (!ball.isCue) {
      const faces = [
        { p: ez, u: ex, v: ey },
        { p: neg(ez), u: neg(ex), v: ey },
      ];
      const badgeR = r * 0.45;
      for (const face of faces) {
        if (face.p.z <= 0.12) continue;
        const alpha = face.p.z < 0.25 ? (face.p.z - 0.12) / 0.13 : 1;
        ctx.save();
        ctx.globalAlpha = clamp(alpha, 0, 1);
        ctx.transform(
          face.u.x,
          -face.u.y,
          -face.v.x,
          face.v.y,
          x + face.p.x * r,
          y - face.p.y * r
        );
        ctx.beginPath();
        ctx.arc(0, 0, badgeR, 0, Math.PI * 2);
        ctx.fillStyle = '#faf8f2';
        ctx.fill();
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.18)';
        ctx.lineWidth = 0.7;
        ctx.stroke();

        ctx.fillStyle = '#111827';
        ctx.font = `bold ${Math.max(8, Math.round(r * 0.62))}px "Segoe UI", system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(ball.id), 0, 0.5);

        // Classic underline beneath 6 & 9 so rolled balls remain unambiguous
        if (ball.id === 6 || ball.id === 9) {
          ctx.fillRect(-r * 0.18, r * 0.23, r * 0.36, Math.max(1, r * 0.065));
        }
        ctx.restore();
      }
    }

    // Fixed overhead sphere shading & glossy ceiling-lamp specular highlight
    const sphereGrad = ctx.createRadialGradient(
      x - r * 0.34,
      y - r * 0.34,
      r * 0.08,
      x,
      y,
      r * 1.05
    );
    sphereGrad.addColorStop(0, 'rgba(255, 255, 255, 0.48)');
    sphereGrad.addColorStop(0.28, 'rgba(255, 255, 255, 0.06)');
    sphereGrad.addColorStop(0.7, 'rgba(0, 0, 0, 0.05)');
    sphereGrad.addColorStop(1, 'rgba(0, 0, 0, 0.46)');
    ctx.fillStyle = sphereGrad;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);

    ctx.beginPath();
    ctx.ellipse(
      x - r * 0.35,
      y - r * 0.35,
      r * 0.22,
      r * 0.14,
      -Math.PI / 4,
      0,
      Math.PI * 2
    );
    ctx.fillStyle = 'rgba(255, 255, 255, 0.68)';
    ctx.fill();

    ctx.restore();

    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.28)';
    ctx.lineWidth = 0.8;
    ctx.stroke();
  }

  private drawCueStick(
    ctx: CanvasRenderingContext2D,
    cuePos: Vec2,
    aimAngle: number,
    power: number,
    strikeOffset: number,
    spin: CueSpin,
    skinId: CueSkinId,
    cueType: CueType,
    isCharging: boolean
  ): void {
    const skin = CUE_SKINS[skinId] ?? CUE_SKINS.classic;
    const typeSpec = CUE_TYPE_SPECS[cueType] ?? CUE_TYPE_SPECS.play;
    const pull = power * (MAX_PULL_DISTANCE * 0.72);
    const tipDist = BALL_RADIUS + 10 + pull - strikeOffset;
    const cueLength = typeSpec.lengthPx;

    const lateralOffset = -spin.x * (BALL_RADIUS * 0.42);

    ctx.save();
    ctx.translate(cuePos.x, cuePos.y);
    ctx.rotate(aimAngle + Math.PI);
    ctx.translate(0, lateralOffset);

    // Cue drop shadow on felt (elevated further when holding Jump Cue at 45°)
    ctx.save();
    ctx.translate(0, cueType === 'jump' ? 12 : 6);
    ctx.beginPath();
    ctx.moveTo(tipDist, -2.5);
    ctx.lineTo(tipDist + cueLength, -6.5);
    ctx.lineTo(tipDist + cueLength, 6.5);
    ctx.lineTo(tipDist, 2.5);
    ctx.closePath();
    ctx.fillStyle = cueType === 'jump' ? 'rgba(0, 0, 0, 0.2)' : 'rgba(0, 0, 0, 0.26)';
    ctx.fill();
    ctx.restore();

    if (skin.accentGlow && cueType === 'play') {
      ctx.save();
      ctx.shadowColor = skin.accentGlow;
      ctx.shadowBlur = 10;
      ctx.strokeStyle = skin.accentGlow;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(tipDist + 14, 0);
      ctx.lineTo(tipDist + cueLength - 12, 0);
      ctx.stroke();
      ctx.restore();
    }

    const shaftLen = Math.round(cueLength * 0.49);
    const gradShaft = ctx.createLinearGradient(0, -5, 0, 5);
    if (cueType === 'break') {
      gradShaft.addColorStop(0, '#fed7aa');
      gradShaft.addColorStop(0.5, '#d97706');
      gradShaft.addColorStop(1, '#78350f');
    } else if (cueType === 'jump') {
      gradShaft.addColorStop(0, '#e0f2fe');
      gradShaft.addColorStop(0.5, '#64748b');
      gradShaft.addColorStop(1, '#334155');
    } else {
      gradShaft.addColorStop(0, skin.shaftStops[0]);
      gradShaft.addColorStop(0.5, skin.shaftStops[1]);
      gradShaft.addColorStop(1, skin.shaftStops[2]);
    }

    ctx.beginPath();
    ctx.moveTo(tipDist + 10, -2.8);
    ctx.lineTo(tipDist + shaftLen, -5);
    ctx.lineTo(tipDist + shaftLen, 5);
    ctx.lineTo(tipDist + 10, 2.8);
    ctx.closePath();
    ctx.fillStyle = gradShaft;
    ctx.fill();

    const buttGrad = ctx.createLinearGradient(0, -7, 0, 7);
    if (cueType === 'break') {
      buttGrad.addColorStop(0, '#7f1d1d');
      buttGrad.addColorStop(0.5, '#3b0a0a');
      buttGrad.addColorStop(1, '#120303');
    } else if (cueType === 'jump') {
      buttGrad.addColorStop(0, '#0f766e');
      buttGrad.addColorStop(0.5, '#115e59');
      buttGrad.addColorStop(1, '#042f2e');
    } else {
      buttGrad.addColorStop(0, skin.buttStops[0]);
      buttGrad.addColorStop(0.4, skin.buttStops[1]);
      buttGrad.addColorStop(1, skin.buttStops[2]);
    }
    ctx.beginPath();
    ctx.moveTo(tipDist + shaftLen, -5);
    ctx.lineTo(tipDist + cueLength, -7.2);
    ctx.lineTo(tipDist + cueLength, 7.2);
    ctx.lineTo(tipDist + shaftLen, 5);
    ctx.closePath();
    ctx.fillStyle = buttGrad;
    ctx.fill();

    ctx.fillStyle = cueType === 'break' ? '#f59e0b' : cueType === 'jump' ? '#2dd4bf' : skin.collarColor;
    ctx.fillRect(tipDist + shaftLen - 4, -5.2, 8, 10.4);

    if (cueType !== 'jump') {
      ctx.fillStyle = cueType === 'break' ? '#1c1917' : skin.wrapColor;
      ctx.fillRect(tipDist + shaftLen + 52, -5.7, 74, 11.4);
    }

    ctx.fillStyle = '#111827';
    ctx.beginPath();
    ctx.roundRect(tipDist + cueLength - 4, -6.8, 8, 13.6, 3);
    ctx.fill();

    ctx.fillStyle = cueType === 'break' ? '#292524' : '#f8fafc';
    ctx.fillRect(tipDist + 4, -2.7, 7, 5.4);

    ctx.fillStyle =
      cueType === 'break'
        ? '#f59e0b'
        : cueType === 'jump'
          ? '#10b981'
          : isCharging
            ? '#38bdf8'
            : skin.tipColor;
    ctx.beginPath();
    ctx.roundRect(tipDist, -2.6, 5, 5.2, [2, 0, 0, 2]);
    ctx.fill();

    ctx.restore();
  }

  private drawRoundedRect(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    r: number
  ): void {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }
}
