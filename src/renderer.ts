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
import {
  computeAimRay,
  computeJumpPreview,
  computeSquirtAngle,
  evaluatePocketCheatEntry,
} from './physics';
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
  private tableCacheCanvas: HTMLCanvasElement | null = null;
  private tableCacheKey = '';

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
      this.tableCacheKey = '';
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
    this.tableCacheKey = '';
  }

  private shadeHex(hex: string, factor: number): string {
    const clean = hex.replace('#', '');
    if (clean.length !== 6) return hex;
    const num = parseInt(clean, 16);
    const r = (num >> 16) & 255;
    const g = (num >> 8) & 255;
    const b = num & 255;
    const blend = (c: number) =>
      factor >= 0
        ? Math.round(c + (255 - c) * clamp(factor, 0, 1))
        : Math.round(c * (1 + clamp(factor, -1, 0)));
    return `rgb(${blend(r)}, ${blend(g)}, ${blend(b)})`;
  }

  private ensureTableCache(dpr: number): HTMLCanvasElement {
    const key = `${this.currentThemeId}:${this.currentTableModel}:${dpr}`;
    if (this.tableCacheCanvas && this.tableCacheKey === key) {
      return this.tableCacheCanvas;
    }
    if (!this.tableCacheCanvas) {
      this.tableCacheCanvas = document.createElement('canvas');
    }
    const targetW = Math.round(CANVAS_WIDTH * dpr);
    const targetH = Math.round(CANVAS_HEIGHT * dpr);
    if (this.tableCacheCanvas.width !== targetW || this.tableCacheCanvas.height !== targetH) {
      this.tableCacheCanvas.width = targetW;
      this.tableCacheCanvas.height = targetH;
    }
    const cacheCtx = this.tableCacheCanvas.getContext('2d');
    if (cacheCtx) {
      cacheCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      cacheCtx.clearRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
      this.drawTable(cacheCtx);
    }
    this.tableCacheKey = key;
    return this.tableCacheCanvas;
  }

  private drawTable(ctx: CanvasRenderingContext2D): void {
    const theme = TABLE_THEMES[this.currentThemeId] ?? TABLE_THEMES.emerald;
    const spec = TABLE_MODELS[this.currentTableModel] ?? TABLE_MODELS.aplus;
    const pockets = this.cachedPockets;
    const cushions = this.cachedCushions;

    // 1. Mitered crowned wooden rails
    this.drawWoodFrame(ctx, theme);

    // 2. Worsted felt surface, lighting, lines & watermark
    this.drawFeltSurface(ctx, theme, spec);

    // 3. Recessed 3D pocket wells (drawn BEFORE cushions so angled jaws overlap naturally)
    this.drawPocketWells(ctx, pockets);

    // 4. Sculpted K66 cloth-wrapped cushion banks + polygon drop shadows + rubber jaw facings
    this.drawCushionBanks(ctx, cushions, theme, spec);

    // 5. Outer sculpted metallic pocket castings & molded dark leather/rubber liner collars
    this.drawPocketCastings(ctx, pockets, spec);

    // 6. Beveled inlaid rail diamonds & metallic brand nameplate
    this.drawRailDiamonds(ctx);
    this.drawBrandNameplate(ctx, spec);
  }

  private drawWoodFrame(
    ctx: CanvasRenderingContext2D,
    theme: (typeof TABLE_THEMES)[TableThemeId]
  ): void {
    const outerR = 24;
    const railW = FELT_LEFT - 20; // 40px outer wood rail width

    ctx.save();
    this.drawRoundedRect(ctx, 0, 0, CANVAS_WIDTH, CANVAS_HEIGHT, outerR);
    ctx.clip();

    // Base fill
    ctx.fillStyle = theme.woodStops[2];
    ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);

    // 4 separate 45°-mitered rail trapezoids with perpendicular 3D crowned bevel gradients
    const drawRailSegment = (
      pts: Vec2[],
      gradStart: Vec2,
      gradEnd: Vec2,
      horizontalGrain: boolean,
      seed: number,
      highlightSide: number
    ) => {
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
      ctx.closePath();
      ctx.clip();

      const g = ctx.createLinearGradient(gradStart.x, gradStart.y, gradEnd.x, gradEnd.y);
      const darkOuter = this.shadeHex(theme.woodStops[4], -0.35);
      const midDark = this.shadeHex(theme.woodStops[3], -0.1);
      const crown = this.shadeHex(theme.woodStops[0], highlightSide > 0 ? 0.14 : 0.04);
      const midTone = theme.woodStops[2];
      const innerLip = this.shadeHex(theme.woodStops[4], -0.42);
      g.addColorStop(0, darkOuter);
      g.addColorStop(0.16, midDark);
      g.addColorStop(0.42, crown);
      g.addColorStop(0.68, midTone);
      g.addColorStop(0.9, this.shadeHex(theme.woodStops[3], -0.22));
      g.addColorStop(1, innerLip);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);

      // Lengthwise organic wood grain streaks
      ctx.lineWidth = 1.6;
      if (horizontalGrain) {
        for (let y = 3; y < railW; y += 5) {
          const isTop = gradStart.y < gradEnd.y;
          const gy = isTop ? y : CANVAS_HEIGHT - y;
          const alpha = 0.045 + 0.03 * Math.abs(Math.sin(y * 0.43 + seed));
          ctx.strokeStyle =
            y % 10 === 0
              ? `rgba(255, 224, 182, ${alpha.toFixed(3)})`
              : `rgba(12, 6, 3, ${(alpha * 1.35).toFixed(3)})`;
          ctx.beginPath();
          ctx.moveTo(0, gy);
          ctx.bezierCurveTo(
            CANVAS_WIDTH * 0.28,
            gy + Math.sin(y * 0.31 + seed) * 2.2,
            CANVAS_WIDTH * 0.72,
            gy - Math.cos(y * 0.27 + seed) * 2.2,
            CANVAS_WIDTH,
            gy
          );
          ctx.stroke();
        }
      } else {
        for (let x = 3; x < railW; x += 5) {
          const isLeft = gradStart.x < gradEnd.x;
          const gx = isLeft ? x : CANVAS_WIDTH - x;
          const alpha = 0.045 + 0.03 * Math.abs(Math.sin(x * 0.41 + seed));
          ctx.strokeStyle =
            x % 10 === 0
              ? `rgba(255, 224, 182, ${alpha.toFixed(3)})`
              : `rgba(12, 6, 3, ${(alpha * 1.35).toFixed(3)})`;
          ctx.beginPath();
          ctx.moveTo(gx, 0);
          ctx.bezierCurveTo(
            gx + Math.sin(x * 0.29 + seed) * 2.0,
            CANVAS_HEIGHT * 0.33,
            gx - Math.cos(x * 0.23 + seed) * 2.0,
            CANVAS_HEIGHT * 0.67,
            gx,
            CANVAS_HEIGHT
          );
          ctx.stroke();
        }
      }

      // Subtle glossy top-rail sheen line running lengthwise
      ctx.strokeStyle =
        highlightSide > 0 ? 'rgba(255, 236, 200, 0.14)' : 'rgba(255, 224, 178, 0.06)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      if (horizontalGrain) {
        const sy = gradStart.y < gradEnd.y ? 14 : CANVAS_HEIGHT - 14;
        ctx.moveTo(14, sy);
        ctx.lineTo(CANVAS_WIDTH - 14, sy);
      } else {
        const sx = gradStart.x < gradEnd.x ? 14 : CANVAS_WIDTH - 14;
        ctx.moveTo(sx, 14);
        ctx.lineTo(sx, CANVAS_HEIGHT - 14);
      }
      ctx.stroke();

      ctx.restore();
    };

    // Top rail (lit strongest by overhead lamp)
    drawRailSegment(
      [
        { x: 0, y: 0 },
        { x: CANVAS_WIDTH, y: 0 },
        { x: CANVAS_WIDTH - railW, y: railW },
        { x: railW, y: railW },
      ],
      { x: 0, y: 0 },
      { x: 0, y: railW },
      true,
      0.7,
      1
    );
    // Bottom rail
    drawRailSegment(
      [
        { x: railW, y: CANVAS_HEIGHT - railW },
        { x: CANVAS_WIDTH - railW, y: CANVAS_HEIGHT - railW },
        { x: CANVAS_WIDTH, y: CANVAS_HEIGHT },
        { x: 0, y: CANVAS_HEIGHT },
      ],
      { x: 0, y: CANVAS_HEIGHT },
      { x: 0, y: CANVAS_HEIGHT - railW },
      true,
      2.1,
      0
    );
    // Left rail
    drawRailSegment(
      [
        { x: 0, y: 0 },
        { x: railW, y: railW },
        { x: railW, y: CANVAS_HEIGHT - railW },
        { x: 0, y: CANVAS_HEIGHT },
      ],
      { x: 0, y: 0 },
      { x: railW, y: 0 },
      false,
      3.5,
      1
    );
    // Right rail
    drawRailSegment(
      [
        { x: CANVAS_WIDTH - railW, y: railW },
        { x: CANVAS_WIDTH, y: 0 },
        { x: CANVAS_WIDTH, y: CANVAS_HEIGHT },
        { x: CANVAS_WIDTH - railW, y: CANVAS_HEIGHT - railW },
      ],
      { x: CANVAS_WIDTH, y: 0 },
      { x: CANVAS_WIDTH - railW, y: 0 },
      false,
      4.9,
      0
    );

    // Subtle miter seam lines (covered at corners by castings, visible where exposed)
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.35)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, 0); ctx.lineTo(railW, railW);
    ctx.moveTo(CANVAS_WIDTH, 0); ctx.lineTo(CANVAS_WIDTH - railW, railW);
    ctx.moveTo(0, CANVAS_HEIGHT); ctx.lineTo(railW, CANVAS_HEIGHT - railW);
    ctx.moveTo(CANVAS_WIDTH, CANVAS_HEIGHT); ctx.lineTo(CANVAS_WIDTH - railW, CANVAS_HEIGHT - railW);
    ctx.stroke();

    // Recessed inner bevel lip separating wood rail from cushion cloth (38..40px)
    ctx.strokeStyle = 'rgba(255, 226, 184, 0.14)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(railW - 2.2, railW - 2.2, CANVAS_WIDTH - (railW - 2.2) * 2, CANVAS_HEIGHT - (railW - 2.2) * 2);

    ctx.strokeStyle = 'rgba(0, 0, 0, 0.72)';
    ctx.lineWidth = 2.5;
    ctx.strokeRect(railW - 0.5, railW - 0.5, CANVAS_WIDTH - (railW - 0.5) * 2, CANVAS_HEIGHT - (railW - 0.5) * 2);

    // Outer table rim bevel highlight
    this.drawRoundedRect(ctx, 1.5, 1.5, CANVAS_WIDTH - 3, CANVAS_HEIGHT - 3, outerR - 1);
    ctx.strokeStyle = 'rgba(255, 228, 188, 0.18)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.restore();
  }

  private drawFeltSurface(
    ctx: CanvasRenderingContext2D,
    theme: (typeof TABLE_THEMES)[TableThemeId],
    spec: TableModelSpec
  ): void {
    const bedX = FELT_LEFT - 20; // 40
    const bedY = FELT_TOP - 20; // 40
    const bedW = FELT_WIDTH + 40; // 1120
    const bedH = FELT_HEIGHT + 40; // 580

    ctx.save();
    ctx.beginPath();
    ctx.rect(bedX, bedY, bedW, bedH);
    ctx.clip();

    // Primary overhead-lit radial felt gradient
    const feltGrad = ctx.createRadialGradient(
      TABLE_CENTER_X,
      TABLE_CENTER_Y - 12,
      36,
      TABLE_CENTER_X,
      TABLE_CENTER_Y,
      FELT_WIDTH * 0.62
    );
    feltGrad.addColorStop(0, theme.feltInner);
    feltGrad.addColorStop(0.52, theme.feltMid);
    feltGrad.addColorStop(1, theme.feltOuter);
    ctx.fillStyle = feltGrad;
    ctx.fillRect(bedX, bedY, bedW, bedH);

    // Soft elongated tournament overhead lamp pool
    ctx.save();
    ctx.translate(TABLE_CENTER_X, TABLE_CENTER_Y);
    ctx.scale(1.65, 0.72);
    const lampGrad = ctx.createRadialGradient(0, 0, 20, 0, 0, 310);
    lampGrad.addColorStop(0, 'rgba(255, 252, 235, 0.085)');
    lampGrad.addColorStop(0.55, 'rgba(255, 252, 235, 0.025)');
    lampGrad.addColorStop(1, 'rgba(255, 252, 235, 0)');
    ctx.fillStyle = lampGrad;
    ctx.beginPath();
    ctx.arc(0, 0, 310, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Subtle deterministic worsted cloth weave texture (~0.02 alpha)
    ctx.fillStyle = 'rgba(255, 255, 255, 0.018)';
    for (let y = bedY; y < bedY + bedH; y += 3) {
      ctx.fillRect(bedX, y, bedW, 1);
    }
    ctx.fillStyle = 'rgba(0, 0, 0, 0.02)';
    for (let x = bedX; x < bedX + bedW; x += 4) {
      ctx.fillRect(x, bedY, 1, bedH);
    }

    // Head string & tournament spots
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
    ctx.lineWidth = 1.4;
    ctx.setLineDash([7, 7]);
    ctx.beginPath();
    ctx.moveTo(HEAD_STRING_X, FELT_TOP + 2);
    ctx.lineTo(HEAD_STRING_X, FELT_BOTTOM - 2);
    ctx.stroke();
    ctx.setLineDash([]);

    // Head spot
    ctx.beginPath();
    ctx.arc(HEAD_STRING_X, TABLE_CENTER_Y, 3.6, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.34)';
    ctx.fill();

    // Tournament foot spot sticker (subtle dark ring + white center dot)
    ctx.beginPath();
    ctx.arc(FOOT_SPOT_X, TABLE_CENTER_Y, 6.2, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(10, 14, 12, 0.65)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
    ctx.lineWidth = 0.8;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(FOOT_SPOT_X, TABLE_CENTER_Y, 2.2, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
    ctx.fill();

    // Subtle tournament brand watermark on center felt
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
    ctx.font = '800 32px "Be Vietnam Pro", "Segoe UI", system-ui, sans-serif';
    ctx.fillText(spec.badgeText, TABLE_CENTER_X, TABLE_CENTER_Y - 12);
    ctx.font = '700 11px "JetBrains Mono", monospace';
    ctx.fillStyle = 'rgba(255, 255, 255, 0.05)';
    ctx.fillText(`${spec.pocketInches} • ${spec.origin.toUpperCase()}`, TABLE_CENTER_X, TABLE_CENTER_Y + 14);

    ctx.restore();
  }

  private drawPocketWells(ctx: CanvasRenderingContext2D, pockets: Pocket[]): void {
    for (const pocket of pockets) {
      const { x, y } = pocket.pos;
      const r = pocket.radius;

      // Subtle slate-shelf drop-off shadow curving from felt into pocket mouth
      const shelfGrad = ctx.createRadialGradient(x, y, r * 0.88, x, y, r + 10);
      shelfGrad.addColorStop(0, 'rgba(0, 0, 0, 0.62)');
      shelfGrad.addColorStop(0.55, 'rgba(0, 0, 0, 0.22)');
      shelfGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.beginPath();
      ctx.arc(x, y, r + 10, 0, Math.PI * 2);
      ctx.fillStyle = shelfGrad;
      ctx.fill();

      // Subtle curved pocket shelf lip arc on the felt-facing throat for reading cheat margin
      const angleToCenter = Math.atan2(TABLE_CENTER_Y - y, TABLE_CENTER_X - x);
      const halfSpan = pocket.id === 'TC' || pocket.id === 'BC' ? Math.PI * 0.36 : Math.PI * 0.28;
      ctx.beginPath();
      ctx.arc(x, y, r + 4.8, angleToCenter - halfSpan, angleToCenter + halfSpan);
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.26)';
      ctx.lineWidth = 2.0;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x, y, r + 6.4, angleToCenter - halfSpan * 0.9, angleToCenter + halfSpan * 0.9);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
      ctx.lineWidth = 1.0;
      ctx.stroke();

      // Deep 3D recessed leather/gully pocket well
      ctx.save();
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.clip();

      const gullyGrad = ctx.createRadialGradient(x, y, r * 0.1, x, y, r);
      gullyGrad.addColorStop(0, '#010102');
      gullyGrad.addColorStop(0.58, '#050608');
      gullyGrad.addColorStop(0.84, '#13161b');
      gullyGrad.addColorStop(1, '#262a31');
      ctx.fillStyle = gullyGrad;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);

      // Subtle overhead sheen on inner back gully wall
      const dirToOuterX = x === TABLE_CENTER_X ? 0 : x < TABLE_CENTER_X ? -1 : 1;
      const dirToOuterY = y < TABLE_CENTER_Y ? -1 : 1;
      const rimGrad = ctx.createRadialGradient(
        x - dirToOuterX * r * 0.35,
        y - dirToOuterY * r * 0.35,
        r * 0.2,
        x,
        y,
        r * 1.05
      );
      rimGrad.addColorStop(0, 'rgba(0, 0, 0, 0.45)');
      rimGrad.addColorStop(0.75, 'rgba(255, 255, 255, 0)');
      rimGrad.addColorStop(1, 'rgba(255, 255, 255, 0.12)');
      ctx.fillStyle = rimGrad;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);

      // Crisp inner slate bevel shadow at lip
      ctx.beginPath();
      ctx.arc(x, y, r - 0.5, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.8)';
      ctx.lineWidth = 3;
      ctx.stroke();

      ctx.restore();
    }
  }

  private drawCushionBanks(
    ctx: CanvasRenderingContext2D,
    cushions: CushionSegment[],
    theme: (typeof TABLE_THEMES)[TableThemeId],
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

    const banks: {
      pts: Vec2[];
      shadowPts: Vec2[];
      gradStart: Vec2; // outer back edge touching wood rail
      gradEnd: Vec2; // inner nose edge touching felt
      shadowGradStart: Vec2;
      shadowGradEnd: Vec2;
      isTopOrLeft: boolean;
    }[] = [
      // Top-left bank
      {
        pts: [
          { x: cornerBackLeftX, y: backTop },
          { x: TABLE_CENTER_X - sideHalf, y: backTop },
          { x: TABLE_CENTER_X - sj, y: FELT_TOP },
          { x: FELT_LEFT + cj, y: FELT_TOP },
        ],
        shadowPts: [
          { x: FELT_LEFT + cj, y: FELT_TOP },
          { x: TABLE_CENTER_X - sj, y: FELT_TOP },
          { x: TABLE_CENTER_X - sj + 4, y: FELT_TOP + 18 },
          { x: FELT_LEFT + cj - 4, y: FELT_TOP + 18 },
        ],
        gradStart: { x: 0, y: backTop },
        gradEnd: { x: 0, y: FELT_TOP },
        shadowGradStart: { x: 0, y: FELT_TOP },
        shadowGradEnd: { x: 0, y: FELT_TOP + 18 },
        isTopOrLeft: true,
      },
      // Top-right bank
      {
        pts: [
          { x: TABLE_CENTER_X + sideHalf, y: backTop },
          { x: cornerBackRightX, y: backTop },
          { x: FELT_RIGHT - cj, y: FELT_TOP },
          { x: TABLE_CENTER_X + sj, y: FELT_TOP },
        ],
        shadowPts: [
          { x: TABLE_CENTER_X + sj, y: FELT_TOP },
          { x: FELT_RIGHT - cj, y: FELT_TOP },
          { x: FELT_RIGHT - cj + 4, y: FELT_TOP + 18 },
          { x: TABLE_CENTER_X + sj - 4, y: FELT_TOP + 18 },
        ],
        gradStart: { x: 0, y: backTop },
        gradEnd: { x: 0, y: FELT_TOP },
        shadowGradStart: { x: 0, y: FELT_TOP },
        shadowGradEnd: { x: 0, y: FELT_TOP + 18 },
        isTopOrLeft: true,
      },
      // Bottom-left bank
      {
        pts: [
          { x: FELT_LEFT + cj, y: FELT_BOTTOM },
          { x: TABLE_CENTER_X - sj, y: FELT_BOTTOM },
          { x: TABLE_CENTER_X - sideHalf, y: backBottom },
          { x: cornerBackLeftX, y: backBottom },
        ],
        shadowPts: [
          { x: FELT_LEFT + cj, y: FELT_BOTTOM },
          { x: TABLE_CENTER_X - sj, y: FELT_BOTTOM },
          { x: TABLE_CENTER_X - sj + 4, y: FELT_BOTTOM - 16 },
          { x: FELT_LEFT + cj - 4, y: FELT_BOTTOM - 16 },
        ],
        gradStart: { x: 0, y: backBottom },
        gradEnd: { x: 0, y: FELT_BOTTOM },
        shadowGradStart: { x: 0, y: FELT_BOTTOM },
        shadowGradEnd: { x: 0, y: FELT_BOTTOM - 16 },
        isTopOrLeft: false,
      },
      // Bottom-right bank
      {
        pts: [
          { x: TABLE_CENTER_X + sj, y: FELT_BOTTOM },
          { x: FELT_RIGHT - cj, y: FELT_BOTTOM },
          { x: cornerBackRightX, y: backBottom },
          { x: TABLE_CENTER_X + sideHalf, y: backBottom },
        ],
        shadowPts: [
          { x: TABLE_CENTER_X + sj, y: FELT_BOTTOM },
          { x: FELT_RIGHT - cj, y: FELT_BOTTOM },
          { x: FELT_RIGHT - cj + 4, y: FELT_BOTTOM - 16 },
          { x: TABLE_CENTER_X + sj - 4, y: FELT_BOTTOM - 16 },
        ],
        gradStart: { x: 0, y: backBottom },
        gradEnd: { x: 0, y: FELT_BOTTOM },
        shadowGradStart: { x: 0, y: FELT_BOTTOM },
        shadowGradEnd: { x: 0, y: FELT_BOTTOM - 16 },
        isTopOrLeft: false,
      },
      // Left bank
      {
        pts: [
          { x: backLeft, y: cornerBackTopY },
          { x: FELT_LEFT, y: FELT_TOP + cj },
          { x: FELT_LEFT, y: FELT_BOTTOM - cj },
          { x: backLeft, y: cornerBackBottomY },
        ],
        shadowPts: [
          { x: FELT_LEFT, y: FELT_TOP + cj },
          { x: FELT_LEFT, y: FELT_BOTTOM - cj },
          { x: FELT_LEFT + 17, y: FELT_BOTTOM - cj + 4 },
          { x: FELT_LEFT + 17, y: FELT_TOP + cj - 4 },
        ],
        gradStart: { x: backLeft, y: 0 },
        gradEnd: { x: FELT_LEFT, y: 0 },
        shadowGradStart: { x: FELT_LEFT, y: 0 },
        shadowGradEnd: { x: FELT_LEFT + 17, y: 0 },
        isTopOrLeft: true,
      },
      // Right bank
      {
        pts: [
          { x: FELT_RIGHT, y: FELT_TOP + cj },
          { x: backRight, y: cornerBackTopY },
          { x: backRight, y: cornerBackBottomY },
          { x: FELT_RIGHT, y: FELT_BOTTOM - cj },
        ],
        shadowPts: [
          { x: FELT_RIGHT, y: FELT_TOP + cj },
          { x: FELT_RIGHT, y: FELT_BOTTOM - cj },
          { x: FELT_RIGHT - 17, y: FELT_BOTTOM - cj + 4 },
          { x: FELT_RIGHT - 17, y: FELT_TOP + cj - 4 },
        ],
        gradStart: { x: backRight, y: 0 },
        gradEnd: { x: FELT_RIGHT, y: 0 },
        shadowGradStart: { x: FELT_RIGHT, y: 0 },
        shadowGradEnd: { x: FELT_RIGHT - 17, y: 0 },
        isTopOrLeft: false,
      },
    ];

    // 1. Polygon-accurate soft drop shadows cast from each cushion bank onto the felt
    //    (stops cleanly at pocket openings instead of spanning across pocket mouths)
    for (const bank of banks) {
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(bank.shadowPts[0].x, bank.shadowPts[0].y);
      for (let i = 1; i < bank.shadowPts.length; i++) {
        ctx.lineTo(bank.shadowPts[i].x, bank.shadowPts[i].y);
      }
      ctx.closePath();
      const sg = ctx.createLinearGradient(
        bank.shadowGradStart.x,
        bank.shadowGradStart.y,
        bank.shadowGradEnd.x,
        bank.shadowGradEnd.y
      );
      sg.addColorStop(0, bank.isTopOrLeft ? 'rgba(0, 0, 0, 0.44)' : 'rgba(0, 0, 0, 0.36)');
      sg.addColorStop(0.42, 'rgba(0, 0, 0, 0.16)');
      sg.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = sg;
      ctx.fill();
      ctx.restore();
    }

    // 2. 3D K66 cushion bank profile shading (wood seam -> crown -> nose ridge -> sloped underside)
    const seamColor = this.shadeHex(theme.bankColor, -0.55);
    const backSlope = this.shadeHex(theme.bankColor, -0.14);
    const crownLit = this.shadeHex(theme.bankHighlight, 0.14);
    const midCloth = theme.bankColor;
    const noseEdge = this.shadeHex(theme.bankHighlight, 0.28);
    const noseUnderside = this.shadeHex(theme.bankColor, -0.45);

    const traceRoundedKnucklePoly = (pts: Vec2[]) => {
      ctx.beginPath();
      for (let i = 0; i < pts.length; i++) {
        const prev = pts[(i + pts.length - 1) % pts.length];
        const curr = pts[i];
        const next = pts[(i + 1) % pts.length];
        const isKnuckleCorner =
          curr.y === FELT_TOP ||
          curr.y === FELT_BOTTOM ||
          curr.x === FELT_LEFT ||
          curr.x === FELT_RIGHT;
        if (!isKnuckleCorner) {
          if (i === 0) ctx.moveTo(curr.x, curr.y);
          else ctx.lineTo(curr.x, curr.y);
          continue;
        }
        const d1 = Math.hypot(prev.x - curr.x, prev.y - curr.y) || 1;
        const d2 = Math.hypot(next.x - curr.x, next.y - curr.y) || 1;
        const f1 = Math.min(4.5, d1 * 0.35);
        const f2 = Math.min(4.5, d2 * 0.35);
        const p1x = curr.x + ((prev.x - curr.x) / d1) * f1;
        const p1y = curr.y + ((prev.y - curr.y) / d1) * f1;
        const p2x = curr.x + ((next.x - curr.x) / d2) * f2;
        const p2y = curr.y + ((next.y - curr.y) / d2) * f2;
        if (i === 0) ctx.moveTo(p1x, p1y);
        else ctx.lineTo(p1x, p1y);
        ctx.quadraticCurveTo(curr.x, curr.y, p2x, p2y);
      }
      ctx.closePath();
    };

    for (const bank of banks) {
      ctx.save();
      traceRoundedKnucklePoly(bank.pts);

      const bg = ctx.createLinearGradient(
        bank.gradStart.x,
        bank.gradStart.y,
        bank.gradEnd.x,
        bank.gradEnd.y
      );
      bg.addColorStop(0, seamColor);
      bg.addColorStop(0.14, backSlope);
      bg.addColorStop(0.46, bank.isTopOrLeft ? crownLit : this.shadeHex(theme.bankHighlight, 0.04));
      bg.addColorStop(0.76, midCloth);
      bg.addColorStop(0.89, noseEdge);
      bg.addColorStop(1, noseUnderside);
      ctx.fillStyle = bg;
      ctx.fill();

      // Subtle dark outline separating cushion from pocket well
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.5)';
      ctx.lineWidth = 1.0;
      ctx.stroke();

      // Crisp wood-rail apron contact shadow along outer cushion seam
      ctx.clip();
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.52)';
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      if (bank.gradStart.y === backTop || bank.gradStart.y === backBottom) {
        ctx.moveTo(FELT_LEFT - railDepth, bank.gradStart.y);
        ctx.lineTo(FELT_RIGHT + railDepth, bank.gradStart.y);
      } else {
        ctx.moveTo(bank.gradStart.x, FELT_TOP - railDepth);
        ctx.lineTo(bank.gradStart.x, FELT_BOTTOM + railDepth);
      }
      ctx.stroke();
      ctx.restore();
    }

    // 3. Crisp cushion nose specular highlight along straight playing edges
    ctx.save();
    ctx.lineCap = 'round';
    for (const seg of cushions) {
      if (seg.isJaw) continue;
      // Compute inward unit offset so highlight sits right atop the nose bevel ridge
      const isHorizontal = Math.abs(seg.a.y - seg.b.y) < 1;
      let ox = 0;
      let oy = 0;
      if (isHorizontal) oy = seg.a.y < TABLE_CENTER_Y ? -1.8 : 1.8;
      else ox = seg.a.x < TABLE_CENTER_X ? -1.8 : 1.8;

      ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(seg.a.x + ox, seg.a.y + oy);
      ctx.lineTo(seg.b.x + ox, seg.b.y + oy);
      ctx.stroke();

      ctx.strokeStyle = theme.bankHighlight;
      ctx.globalAlpha = 0.58;
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(seg.a.x, seg.a.y);
      ctx.lineTo(seg.b.x, seg.b.y);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    // 4. Vulcanized dark rubber/neoprene pocket jaw facings + subtle cloth bevel at jaw corners
    for (const seg of cushions) {
      if (!seg.isJaw) continue;
      const dx = seg.b.x - seg.a.x;
      const dy = seg.b.y - seg.a.y;
      const len = Math.hypot(dx, dy) || 1;
      // Unit normal pointing toward the nearest pocket well (facing the jaw cheek)
      let nx = -dy / len;
      let ny = dx / len;
      const midX = (seg.a.x + seg.b.x) * 0.5;
      const midY = (seg.a.y + seg.b.y) * 0.5;
      let nearest = this.cachedPockets[0];
      let bestDist = Infinity;
      for (const p of this.cachedPockets) {
        const d = Math.hypot(p.pos.x - midX, p.pos.y - midY);
        if (d < bestDist) {
          bestDist = d;
          nearest = p;
        }
      }
      if (nearest && (nearest.pos.x - midX) * nx + (nearest.pos.y - midY) * ny < 0) {
        nx = -nx;
        ny = -ny;
      }

      // Soft cushioned neoprene facing pad along the jaw cheek facing the pocket mouth
      ctx.strokeStyle = '#15181d';
      ctx.lineWidth = 3.8;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(seg.a.x + nx * 1.1, seg.a.y + ny * 1.1);
      ctx.lineTo(seg.b.x + nx * 1.1, seg.b.y + ny * 1.1);
      ctx.stroke();

      // Inner cushioned sheen edge along neoprene facing
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.24)';
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.moveTo(seg.a.x + nx * 2.4, seg.a.y + ny * 2.4);
      ctx.lineTo(seg.b.x + nx * 2.4, seg.b.y + ny * 2.4);
      ctx.stroke();

      // Soft rounded cloth-over-rubber knuckle highlight at jaw point entry
      ctx.beginPath();
      ctx.arc(seg.a.x, seg.a.y, 2.7, 0, Math.PI * 2);
      ctx.fillStyle = this.shadeHex(theme.bankHighlight, 0.22);
      ctx.fill();
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.35)';
      ctx.lineWidth = 0.7;
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawPocketCastings(
    ctx: CanvasRenderingContext2D,
    pockets: Pocket[],
    spec: TableModelSpec
  ): void {
    const outerR = 24;
    const railInner = FELT_LEFT - 20; // 40px wood rail inner boundary
    const stops = spec.pocketPlateStops;

    const findPocket = (id: Pocket['id']) => pockets.find((p) => p.id === id);

    const drawCornerCasting = (pocket: Pocket, sx: number, sy: number) => {
      const ci = spec.cornerInset;
      const cr = pocket.radius;
      const jawBack = FELT_LEFT + spec.cornerJaw - spec.cornerBackShift;
      const wingLen = jawBack + 24;

      ctx.save();
      // Clip to outer table rounded rect so corner metal wraps flush with table edge
      this.drawRoundedRect(ctx, 0, 0, CANVAS_WIDTH, CANVAS_HEIGHT, outerR);
      ctx.clip();

      // Mirror into top-left corner coordinate frame
      if (sx < 0) {
        ctx.translate(CANVAS_WIDTH, 0);
        ctx.scale(-1, 1);
      }
      if (sy < 0) {
        ctx.translate(0, CANVAS_HEIGHT);
        ctx.scale(1, -1);
      }

      // CRITICAL: Restrict casting & rubber liner strictly to the outer wooden rail frame
      // (x <= 40 || y <= 40) so nothing ever overlaps onto the felt or cushion cloth!
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(wingLen + 20, 0);
      ctx.lineTo(wingLen + 20, railInner);
      ctx.lineTo(railInner, railInner);
      ctx.lineTo(railInner, wingLen + 20);
      ctx.lineTo(0, wingLen + 20);
      ctx.closePath();
      ctx.clip();

      // Outer brushed metallic corner casting plate with tapered wood-rail wings
      const metalGrad = ctx.createLinearGradient(0, 0, wingLen * 0.85, wingLen * 0.85);
      metalGrad.addColorStop(0, stops[2]);
      metalGrad.addColorStop(0.28, stops[1]);
      metalGrad.addColorStop(0.56, stops[2]);
      metalGrad.addColorStop(0.84, stops[3]);
      metalGrad.addColorStop(1, stops[0]);

      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(wingLen, 0);
      ctx.quadraticCurveTo(wingLen - 4, railInner * 0.68, wingLen - 16, railInner);
      ctx.lineTo(railInner, railInner);
      ctx.lineTo(railInner, wingLen - 16);
      ctx.quadraticCurveTo(railInner * 0.68, wingLen - 4, 0, wingLen);
      ctx.closePath();
      ctx.fillStyle = metalGrad;
      ctx.fill();

      // Subtle dark wood-joint seam along outer casting border
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.65)';
      ctx.lineWidth = 1.6;
      ctx.stroke();

      // Curved specular highlight along casting shoulder
      ctx.beginPath();
      ctx.arc(ci, ci, cr + 13.5, Math.PI * 0.92, Math.PI * 1.58, false);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.24)';
      ctx.lineWidth = 2.2;
      ctx.stroke();

      // Tiny flush metallic rivets on the rail wings
      const rivets: Vec2[] = [
        { x: wingLen - 16, y: 12 },
        { x: wingLen - 19, y: 29 },
        { x: 12, y: wingLen - 16 },
        { x: 29, y: wingLen - 19 },
      ];
      for (const rv of rivets) {
        ctx.beginPath();
        ctx.arc(rv.x, rv.y, 1.8, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
        ctx.fill();
        ctx.beginPath();
        ctx.arc(rv.x - 0.3, rv.y - 0.3, 1.0, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
        ctx.fill();
      }

      // Punch out the pocket hole interior so the deep gully well shows cleanly
      ctx.beginPath();
      ctx.arc(ci, ci, cr + 1.5, 0, Math.PI * 2);
      ctx.fillStyle = '#08090c';
      ctx.fill();

      // Thick molded dark leather/rubber pocket liner collar along the outer arc ONLY
      ctx.beginPath();
      ctx.arc(ci, ci, cr + 4.8, 0.5 * Math.PI, 2.0 * Math.PI, false);
      ctx.strokeStyle = '#1b1d22';
      ctx.lineWidth = 7.4;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(ci, ci, cr + 7.2, 0.65 * Math.PI, 1.85 * Math.PI, false);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      // Clean dark seam between casting metal & rubber liner
      ctx.beginPath();
      ctx.arc(ci, ci, cr + 8.5, 0.55 * Math.PI, 1.95 * Math.PI, false);
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.68)';
      ctx.lineWidth = 1.1;
      ctx.stroke();

      // Redraw the recessed pocket well interior cleanly inside the liner opening
      ctx.beginPath();
      ctx.arc(ci, ci, cr, 0, Math.PI * 2);
      ctx.clip();
      const holeGrad = ctx.createRadialGradient(ci, ci, cr * 0.12, ci, ci, cr);
      holeGrad.addColorStop(0, '#010102');
      holeGrad.addColorStop(0.62, '#060709');
      holeGrad.addColorStop(0.88, '#14171c');
      holeGrad.addColorStop(1, '#2a2e36');
      ctx.fillStyle = holeGrad;
      ctx.fillRect(ci - cr, ci - cr, cr * 2, cr * 2);

      ctx.restore();
    };

    const drawSideCasting = (pocket: Pocket, isBottom: boolean) => {
      const si = spec.sideInset;
      const sr = pocket.radius;
      const plateHalf = spec.sideBackHalf + 26;

      ctx.save();
      // Clip to outer table rounded rect
      this.drawRoundedRect(ctx, 0, 0, CANVAS_WIDTH, CANVAS_HEIGHT, outerR);
      ctx.clip();

      // Mirror into top-center coordinate frame centered at (TABLE_CENTER_X, 0)
      if (isBottom) {
        ctx.translate(TABLE_CENTER_X, CANVAS_HEIGHT);
        ctx.scale(1, -1);
      } else {
        ctx.translate(TABLE_CENTER_X, 0);
      }

      // CRITICAL: Restrict side casting & rubber liner strictly to outer wood rail (y <= 40)
      ctx.beginPath();
      ctx.rect(-plateHalf - 10, 0, (plateHalf + 10) * 2, railInner);
      ctx.clip();

      // Flush sculpted metallic side-pocket plate with tapered wings
      const metalGrad = ctx.createLinearGradient(-plateHalf, 0, plateHalf, railInner);
      metalGrad.addColorStop(0, stops[3]);
      metalGrad.addColorStop(0.28, stops[2]);
      metalGrad.addColorStop(0.5, stops[1]);
      metalGrad.addColorStop(0.72, stops[2]);
      metalGrad.addColorStop(1, stops[3]);

      ctx.beginPath();
      ctx.moveTo(-plateHalf, 0);
      ctx.lineTo(plateHalf, 0);
      ctx.quadraticCurveTo(plateHalf - 4, railInner * 0.65, plateHalf - 12, railInner);
      ctx.lineTo(-(plateHalf - 12), railInner);
      ctx.quadraticCurveTo(-(plateHalf - 4), railInner * 0.65, -plateHalf, 0);
      ctx.closePath();
      ctx.fillStyle = metalGrad;
      ctx.fill();

      ctx.strokeStyle = 'rgba(0, 0, 0, 0.65)';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      // Top brushed specular sheen along curved shoulder
      ctx.beginPath();
      ctx.arc(0, si, sr + 12.5, Math.PI * 1.15, Math.PI * 1.85, false);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.24)';
      ctx.lineWidth = 2;
      ctx.stroke();

      // Tiny flush rivets on left & right wings
      for (const rx of [-(plateHalf - 13), plateHalf - 13]) {
        for (const ry of [12, 29]) {
          ctx.beginPath();
          ctx.arc(rx, ry, 1.6, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
          ctx.fill();
          ctx.beginPath();
          ctx.arc(rx - 0.3, ry - 0.3, 0.9, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
          ctx.fill();
        }
      }

      // Molded dark rubber/leather pocket liner collar ONLY on outer rail-side arc
      ctx.beginPath();
      ctx.arc(0, si, sr + 4.4, Math.PI * 0.92, Math.PI * 2.08, false);
      ctx.strokeStyle = '#1b1d22';
      ctx.lineWidth = 7.0;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(0, si, sr + 6.8, Math.PI * 1.06, Math.PI * 1.94, false);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
      ctx.lineWidth = 1.1;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(0, si, sr + 8.0, Math.PI * 0.98, Math.PI * 2.02, false);
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.68)';
      ctx.lineWidth = 1.0;
      ctx.stroke();

      // Clean dark recessed pocket well interior inside the liner
      ctx.beginPath();
      ctx.arc(0, si, sr, 0, Math.PI * 2);
      ctx.clip();
      const holeGrad = ctx.createRadialGradient(0, si, sr * 0.12, 0, si, sr);
      holeGrad.addColorStop(0, '#010102');
      holeGrad.addColorStop(0.62, '#060709');
      holeGrad.addColorStop(0.88, '#14171c');
      holeGrad.addColorStop(1, '#2a2e36');
      ctx.fillStyle = holeGrad;
      ctx.fillRect(-sr, si - sr, sr * 2, sr * 2);

      ctx.restore();
    };

    const tl = findPocket('TL');
    const tr = findPocket('TR');
    const bl = findPocket('BL');
    const br = findPocket('BR');
    const tc = findPocket('TC');
    const bc = findPocket('BC');

    if (tl) drawCornerCasting(tl, 1, 1);
    if (tr) drawCornerCasting(tr, -1, 1);
    if (bl) drawCornerCasting(bl, 1, -1);
    if (br) drawCornerCasting(br, -1, -1);
    if (tc) drawSideCasting(tc, false);
    if (bc) drawSideCasting(bc, true);
  }

  private drawRailDiamonds(ctx: CanvasRenderingContext2D): void {
    const drawDiamond = (x: number, y: number) => {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(Math.PI / 4);

      // Dark recessed wood inlay groove
      ctx.fillStyle = 'rgba(0, 0, 0, 0.58)';
      ctx.fillRect(-4.6, -4.6, 9.2, 9.2);

      // Base pearl/brass diamond body
      ctx.fillStyle = '#e7c98a';
      ctx.fillRect(-3.6, -3.6, 7.2, 7.2);

      // Two-tone beveled facets
      ctx.beginPath();
      ctx.moveTo(-3.6, -3.6);
      ctx.lineTo(3.6, -3.6);
      ctx.lineTo(-3.6, 3.6);
      ctx.closePath();
      ctx.fillStyle = '#f8e7be';
      ctx.fill();

      ctx.beginPath();
      ctx.moveTo(3.6, -3.6);
      ctx.lineTo(3.6, 3.6);
      ctx.lineTo(-3.6, 3.6);
      ctx.closePath();
      ctx.fillStyle = '#b48a3e';
      ctx.fill();

      // Subtle central glint
      ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
      ctx.fillRect(-1.4, -1.4, 2.0, 2.0);

      ctx.restore();
    };

    const topY = 20;
    const bottomY = CANVAS_HEIGHT - 20;
    for (let i = 1; i <= 7; i++) {
      if (i === 4) continue;
      const x = FELT_LEFT + (FELT_WIDTH / 8) * i;
      drawDiamond(x, topY);
      drawDiamond(x, bottomY);
    }

    const leftX = 20;
    const rightX = CANVAS_WIDTH - 20;
    for (let i = 1; i <= 3; i++) {
      const y = FELT_TOP + (FELT_HEIGHT / 4) * i;
      drawDiamond(leftX, y);
      drawDiamond(rightX, y);
    }
  }

  private drawBrandNameplate(ctx: CanvasRenderingContext2D, spec: TableModelSpec): void {
    // Metallic brand nameplate centered on bottom rail between diamonds 5 & 6 (x = 802.5)
    const plateW = 104;
    const plateH = 16;
    const plateX = 802.5 - plateW * 0.5;
    const plateY = CANVAS_HEIGHT - 20 - plateH * 0.5;
    ctx.save();

    // Recessed bezel shadow
    this.drawRoundedRect(ctx, plateX - 1, plateY - 1, plateW + 2, plateH + 2, 4.5);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
    ctx.fill();

    this.drawRoundedRect(ctx, plateX, plateY, plateW, plateH, 3.8);
    const plateGrad = ctx.createLinearGradient(0, plateY, 0, plateY + plateH);
    plateGrad.addColorStop(0, '#2a313a');
    plateGrad.addColorStop(0.5, '#0e1217');
    plateGrad.addColorStop(1, '#20262e');
    ctx.fillStyle = plateGrad;
    ctx.fill();
    ctx.strokeStyle = spec.plateAccent;
    ctx.lineWidth = 1.05;
    ctx.stroke();

    // Corner mounting screw dots
    for (const sx of [plateX + 4.5, plateX + plateW - 4.5]) {
      ctx.beginPath();
      ctx.arc(sx, plateY + plateH * 0.5, 1.3, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
      ctx.fill();
    }

    ctx.fillStyle = spec.plateAccent;
    ctx.font = '800 8.2px "JetBrains Mono", "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${spec.badgeText} ${spec.pocketInches}`, 802.5, CANVAS_HEIGHT - 19.5);
    ctx.restore();
  }

  public render(opts: RenderOptions): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.round(CANVAS_WIDTH * dpr);
    const targetH = Math.round(CANVAS_HEIGHT * dpr);
    if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
      this.canvas.width = targetW;
      this.canvas.height = targetH;
      this.tableCacheKey = '';
    }
    const ctx = this.ctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
    this.cachedPockets = opts.pockets;
    this.cachedCushions = opts.cushions;
    this.currentTableModel = opts.state.tableModel ?? this.currentTableModel;

    const cachedTable = this.ensureTableCache(dpr);
    ctx.drawImage(cachedTable, 0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);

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
      const sqColor = squirtDeg > 0.9 ? '#fbbf24' : '#38bdf8';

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

      // Subtle "ăn gian lỗ" usable mouth span & entry target dot when aiming a legal ball into a pocket
      if (isLegal) {
        const cheat = evaluatePocketCheatEntry(
          ray.hitBall.pos,
          ray.targetDir,
          opts.balls,
          opts.pockets,
          opts.cushions,
          opts.state.tableModel ?? 'aplus',
          ray.hitBall.id
        );
        if (cheat) {
          const mouthDx = cheat.jawRight.x - cheat.jawLeft.x;
          const mouthDy = cheat.jawRight.y - cheat.jawLeft.y;
          const mouthLen = Math.hypot(mouthDx, mouthDy) || 1;
          const ux = mouthDx / mouthLen;
          const uy = mouthDy / mouthLen;
          const inset = Math.min(BALL_RADIUS * 0.45, mouthLen * 0.28);
          const sAx = cheat.jawLeft.x + ux * inset;
          const sAy = cheat.jawLeft.y + uy * inset;
          const sBx = cheat.jawRight.x - ux * inset;
          const sBy = cheat.jawRight.y - uy * inset;
          const midX = (cheat.jawLeft.x + cheat.jawRight.x) * 0.5;
          const midY = (cheat.jawLeft.y + cheat.jawRight.y) * 0.5;

          const zoneColor =
            cheat.zone === 'center'
              ? '#4ade80'
              : cheat.zone === 'tight_knuckle'
                ? '#fbbf24'
                : '#38bdf8';

          // Usable mouth span guide
          ctx.beginPath();
          ctx.moveTo(sAx, sAy);
          ctx.lineTo(sBx, sBy);
          ctx.strokeStyle = 'rgba(224, 242, 254, 0.58)';
          ctx.lineWidth = 1.5;
          ctx.setLineDash([4, 3]);
          ctx.stroke();
          ctx.setLineDash([]);

          // Tiny knuckle boundary ticks & center notch
          for (const [tx, ty] of [
            [sAx, sAy],
            [sBx, sBy],
          ]) {
            ctx.beginPath();
            ctx.arc(tx, ty, 2.2, 0, Math.PI * 2);
            ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
            ctx.fill();
          }
          ctx.beginPath();
          ctx.arc(midX, midY, 1.8, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(74, 222, 128, 0.78)';
          ctx.fill();

          // Glowing entry target dot
          ctx.save();
          ctx.shadowColor = zoneColor;
          ctx.shadowBlur = 8;
          ctx.beginPath();
          ctx.arc(cheat.entryPoint.x, cheat.entryPoint.y, 4.2, 0, Math.PI * 2);
          ctx.fillStyle = zoneColor;
          ctx.fill();
          ctx.strokeStyle = '#0f172a';
          ctx.lineWidth = 1.2;
          ctx.stroke();
          ctx.restore();

          // Compact inward-offset micro-tag for cheated / tight-knuckle entries
          if (cheat.zone !== 'center') {
            const pocket = opts.pockets.find((p) => p.id === cheat.pocketId);
            if (pocket) {
              const label =
                cheat.zone === 'cheat_left'
                  ? 'Ăn lỗ trái'
                  : cheat.zone === 'cheat_right'
                    ? 'Ăn lỗ phải'
                    : 'Cạ mỏm • Đánh nhẹ';
              const ang = Math.atan2(
                TABLE_CENTER_Y - pocket.pos.y,
                TABLE_CENTER_X - pocket.pos.x
              );
              const tagDist = pocket.radius + 26;
              ctx.font = '700 10px "Be Vietnam Pro", "Segoe UI", system-ui, sans-serif';
              const tw = ctx.measureText(label).width + 12;
              const th = 18;
              const tx = clamp(
                pocket.pos.x + Math.cos(ang) * tagDist,
                FELT_LEFT + tw * 0.5 + 4,
                FELT_RIGHT - tw * 0.5 - 4
              );
              const ty = clamp(
                pocket.pos.y + Math.sin(ang) * tagDist,
                FELT_TOP + th * 0.5 + 4,
                FELT_BOTTOM - th * 0.5 - 4
              );
              this.drawRoundedRect(ctx, tx - tw * 0.5, ty - th * 0.5, tw, th, 9);
              ctx.fillStyle = 'rgba(8, 16, 14, 0.84)';
              ctx.fill();
              ctx.strokeStyle = zoneColor;
              ctx.lineWidth = 1.1;
              ctx.stroke();
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              ctx.fillStyle = zoneColor;
              ctx.fillText(label, tx, ty + 0.5);
            }
          }
        }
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
