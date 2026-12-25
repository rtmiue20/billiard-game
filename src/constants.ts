import type { CueSkinId, CueType, GameVariant, TableModelId, TableThemeId } from './types';

export const CANVAS_WIDTH = 1200;
export const CANVAS_HEIGHT = 660;

export const RAIL_SIZE = 60;
export const FELT_LEFT = RAIL_SIZE;
export const FELT_RIGHT = CANVAS_WIDTH - RAIL_SIZE;
export const FELT_TOP = RAIL_SIZE;
export const FELT_BOTTOM = CANVAS_HEIGHT - RAIL_SIZE;
export const FELT_WIDTH = FELT_RIGHT - FELT_LEFT; // 1080
export const FELT_HEIGHT = FELT_BOTTOM - FELT_TOP; // 540

export const HEAD_STRING_X = FELT_LEFT + FELT_WIDTH * 0.25; // 330
export const FOOT_SPOT_X = FELT_LEFT + FELT_WIDTH * 0.75; // 870
export const TABLE_CENTER_X = (FELT_LEFT + FELT_RIGHT) * 0.5; // 600
export const TABLE_CENTER_Y = (FELT_TOP + FELT_BOTTOM) * 0.5; // 330

export const BALL_RADIUS = 15;
export const POCKET_CORNER_RADIUS = 28;
export const POCKET_SIDE_RADIUS = 26;

export const MAX_SHOT_SPEED = 1480;
export const MIN_SHOT_SPEED = 55;
export const MAX_PULL_DISTANCE = 190;
export const STRIKE_DURATION = 0.075;

export const SUBSTEPS = 12;
export const BALL_RESTITUTION = 0.95;
export const CUSHION_RESTITUTION = 0.78;
export const CUSHION_TANGENTIAL_DAMP = 0.97;

// Tuned tournament cloth friction for smooth, natural positional play ("điều bi")
export const ROLL_SPEED_THRESHOLD = 240;
export const SLIDE_DECEL = 245;
export const ROLL_DECEL = 82;
export const SLIDE_DRAG = 0.2;
export const ROLL_DRAG = 0.1;
export const STOP_SPEED = 3.5;

// 3D jump physics constants
export const GRAVITY_Z = 1850;
export const RAIL_HEIGHT_Z = 18;

export interface CueTypeSpec {
  id: CueType;
  name: string;
  shortName: string;
  desc: string;
  minSpeed: number;
  maxSpeed: number;
  powerExponent: number;
  maxSpinRadius: number;
  deflectionMult: number;
  lengthPx: number;
}

export const CUE_TYPE_SPECS: Record<CueType, CueTypeSpec> = {
  play: {
    id: 'play',
    name: 'Cơ Đánh',
    shortName: 'Đánh',
    desc: 'Lực đầm ổn định, điều bi & áp phê tối đa.',
    minSpeed: 55,
    maxSpeed: 1080,
    powerExponent: 1.42,
    maxSpinRadius: 1.0,
    deflectionMult: 1.0,
    lengthPx: 390,
  },
  break: {
    id: 'break',
    name: 'Cơ Phá',
    shortName: 'Phá',
    desc: 'Đầu Phenolic lực cực đại để phá rack/cụm bi.',
    minSpeed: 140,
    maxSpeed: 1480,
    powerExponent: 1.18,
    maxSpinRadius: 0.45,
    deflectionMult: 1.25,
    lengthPx: 396,
  },
  jump: {
    id: 'jump',
    name: 'Cơ Nhảy',
    shortName: 'Nhảy',
    desc: 'Cơ ngắn nâng góc 45° nhảy bi cái qua bi chắn.',
    minSpeed: 250,
    maxSpeed: 960,
    powerExponent: 1.22,
    maxSpinRadius: 0.35,
    deflectionMult: 1.15,
    lengthPx: 255,
  },
};

export const OUTER_CLAMP_LEFT = 35;
export const OUTER_CLAMP_RIGHT = CANVAS_WIDTH - 35;
export const OUTER_CLAMP_TOP = 35;
export const OUTER_CLAMP_BOTTOM = CANVAS_HEIGHT - 35;

export const TURN_TIME_SECONDS = 30;
export const WELCOME_COINS = 500;

export const QUICK_CHAT_PHRASES = [
  '👏 Hay quá!',
  '😅 Suýt vào!',
  '🔥 Căng đấy!',
  '🤝 Chúc may mắn!',
];

export const BALL_COLORS: Record<number, string> = {
  0: '#f8f6f0',
  1: '#eab308',
  2: '#1d4ed8',
  3: '#dc2626',
  4: '#7e22ce',
  5: '#ea580c',
  6: '#15803d',
  7: '#881337',
  8: '#171717',
  9: '#eab308',
  10: '#1d4ed8',
  11: '#dc2626',
  12: '#7e22ce',
  13: '#ea580c',
  14: '#15803d',
  15: '#881337',
};

export interface CueSkinConfig {
  id: CueSkinId;
  name: string;
  price: number;
  desc: string;
  maxDeflectionDeg: number;
  spinEfficiency: number;
  deflectionLabel: string;
  shaftStops: [string, string, string];
  buttStops: [string, string, string];
  collarColor: string;
  wrapColor: string;
  tipColor: string;
  accentGlow?: string;
}

export const CUE_SKINS: Record<CueSkinId, CueSkinConfig> = {
  classic: {
    id: 'classic',
    name: 'Cơ Cổ Điển',
    price: 0,
    desc: 'Ngọn gỗ đặc truyền thống — độ bạt cao, cần trừ phê nhiều.',
    maxDeflectionDeg: 2.2,
    spinEfficiency: 0.9,
    deflectionLabel: 'Bạt nhiều (2.2°)',
    shaftStops: ['#f3d9a8', '#e8c488', '#ba8f52'],
    buttStops: ['#4c2c1b', '#24140d', '#120a06'],
    collarColor: '#d4af37',
    wrapColor: '#2d3748',
    tipColor: '#0284c7',
  },
  carbon: {
    id: 'carbon',
    name: 'Carbon Pro',
    price: 200,
    desc: 'Ngọn sợi Carbon LD rỗng đầu — giảm bạt mạnh, trừ phê rất ít.',
    maxDeflectionDeg: 0.6,
    spinEfficiency: 1.0,
    deflectionLabel: 'Bạt ít (0.6°)',
    shaftStops: ['#64748b', '#334155', '#0f172a'],
    buttStops: ['#1e293b', '#0f172a', '#020617'],
    collarColor: '#94a3b8',
    wrapColor: '#0ea5e9',
    tipColor: '#38bdf8',
  },
  royal: {
    id: 'royal',
    name: 'Hoàng Gia Vàng',
    price: 350,
    desc: 'Ngọn gỗ ghép trợ lực — độ bạt trung bình, cảm giác đầm tay.',
    maxDeflectionDeg: 1.25,
    spinEfficiency: 0.95,
    deflectionLabel: 'Bạt vừa (1.25°)',
    shaftStops: ['#fef08a', '#e8c563', '#a16207'],
    buttStops: ['#7c2d12', '#451a03', '#1c0a00'],
    collarColor: '#fde047',
    wrapColor: '#92400e',
    tipColor: '#eab308',
    accentGlow: '#facc15',
  },
  neon: {
    id: 'neon',
    name: 'Cyber Neon',
    price: 450,
    desc: 'Siêu ngọn Pro LD+ — gần như đi thẳng tuyệt đối khi đặt áp phê.',
    maxDeflectionDeg: 0.28,
    spinEfficiency: 1.05,
    deflectionLabel: 'Siêu ít bạt (0.28°)',
    shaftStops: ['#e0f2fe', '#7dd3fc', '#0284c7'],
    buttStops: ['#312e81', '#1e1b4b', '#090720'],
    collarColor: '#22d3ee',
    wrapColor: '#c026d3',
    tipColor: '#22d3ee',
    accentGlow: '#22d3ee',
  },
};

export interface TableThemeConfig {
  id: TableThemeId;
  name: string;
  price: number;
  desc: string;
  feltInner: string;
  feltMid: string;
  feltOuter: string;
  railBed: string;
  bankColor: string;
  bankHighlight: string;
  woodStops: [string, string, string, string, string];
}

export const TABLE_THEMES: Record<TableThemeId, TableThemeConfig> = {
  emerald: {
    id: 'emerald',
    name: 'Xanh Lục Cổ Điển',
    price: 0,
    desc: 'Màu nỉ truyền thống dịu mắt cho câu lạc bộ.',
    feltInner: '#10895c',
    feltMid: '#0b6e4a',
    feltOuter: '#064e34',
    railBed: '#073b29',
    bankColor: '#095a3d',
    bankHighlight: '#16a36b',
    woodStops: ['#5a341b', '#3f2210', '#522e17', '#3b1f0e', '#2a1509'],
  },
  tournament_blue: {
    id: 'tournament_blue',
    name: 'Xanh Dương Giải Đấu',
    price: 250,
    desc: 'Chuẩn màu giải đấu quốc tế WPA.',
    feltInner: '#1d75c2',
    feltMid: '#15599a',
    feltOuter: '#0d3b69',
    railBed: '#0b2d52',
    bankColor: '#114880',
    bankHighlight: '#38bdf8',
    woodStops: ['#3b3330', '#24201f', '#312b29', '#1f1b1a', '#141110'],
  },
  royal_purple: {
    id: 'royal_purple',
    name: 'Tím Hoàng Gia',
    price: 350,
    desc: 'Không gian huyền bí, nổi bật mọi màu bi.',
    feltInner: '#6d3596',
    feltMid: '#522473',
    feltOuter: '#35144d',
    railBed: '#280f3a',
    bankColor: '#431c60',
    bankHighlight: '#c084fc',
    woodStops: ['#472c3f', '#2e1a28', '#3c2435', '#261421', '#180c15'],
  },
  crimson_club: {
    id: 'crimson_club',
    name: 'Đỏ Đô VIP',
    price: 400,
    desc: 'Phong cách lounge cao cấp cổ điển.',
    feltInner: '#9e2636',
    feltMid: '#7d1b28',
    feltOuter: '#52101a',
    railBed: '#3b0b12',
    bankColor: '#661521',
    bankHighlight: '#fb7185',
    woodStops: ['#4a2e1b', '#301c0f', '#422817', '#29170c', '#1a0e07'],
  },
};

export interface TableModelSpec {
  id: TableModelId;
  name: string;
  shortName: string;
  badgeText: string;
  origin: string;
  pocketInches: string;
  pocketInchesNum: number;
  difficultyLabel: string;
  difficultyTier: 'easy' | 'medium' | 'hard' | 'pro';
  desc: string;
  cornerRadius: number;
  sideRadius: number;
  cornerInset: number;
  sideInset: number;
  cornerJaw: number;
  sideJaw: number;
  cornerBackShift: number;
  sideBackHalf: number;
  cushionRestitution: number;
  clothFrictionMult: number;
  clothSpeedLabel: string;
  pocketPlateStops: [string, string, string, string];
  plateAccent: string;
}

export const TABLE_MODEL_ORDER: TableModelId[] = [
  'aplus',
  'rasson',
  'alexx',
  'diamond',
  'brunswick',
];

export const TABLE_MODELS: Record<TableModelId, TableModelSpec> = {
  aplus: {
    id: 'aplus',
    name: 'APlus Premier',
    shortName: 'APlus',
    badgeText: 'APLUS',
    origin: 'Việt Nam',
    pocketInches: '4.4"',
    pocketInchesNum: 4.4,
    difficultyLabel: 'Chuẩn giải VN',
    difficultyTier: 'medium',
    desc: 'Chuẩn giải đấu quốc gia Việt Nam — lỗ cân bằng, băng đầm, nỉ ổn định.',
    cornerRadius: 27.8,
    sideRadius: 25.8,
    cornerInset: 56.0,
    sideInset: 48.0,
    cornerJaw: 35.5,
    sideJaw: 29.5,
    cornerBackShift: 22.0,
    sideBackHalf: 23.5,
    cushionRestitution: 0.78,
    clothFrictionMult: 1.0,
    clothSpeedLabel: 'Cân bằng',
    pocketPlateStops: ['#111111', '#3d3326', '#bfa065', '#4f3b1e'],
    plateAccent: '#d4af37',
  },
  rasson: {
    id: 'rasson',
    name: 'Rasson MR-Sung',
    shortName: 'Rasson',
    badgeText: 'RASSON',
    origin: 'Matchroom',
    pocketInches: '4.15"',
    pocketInchesNum: 4.15,
    difficultyLabel: 'Lỗ nhỏ • Gắt',
    difficultyTier: 'hard',
    desc: 'Bàn vô địch thế giới Matchroom — má lỗ cắt sắc, hốc sâu, băng Artemis nảy chuẩn, nỉ Simonis nhanh.',
    cornerRadius: 25.4,
    sideRadius: 24.2,
    cornerInset: 54.0,
    sideInset: 46.0,
    cornerJaw: 32.0,
    sideJaw: 26.0,
    cornerBackShift: 21.5,
    sideBackHalf: 21.0,
    cushionRestitution: 0.81,
    clothFrictionMult: 0.9,
    clothSpeedLabel: 'Nhanh (Simonis)',
    pocketPlateStops: ['#0d1117', '#334155', '#cbd5e1', '#475569'],
    plateAccent: '#94a3b8',
  },
  alexx: {
    id: 'alexx',
    name: 'Alexx 9019',
    shortName: 'Alexx',
    badgeText: 'ALEXX',
    origin: 'CLB Phổ thông',
    pocketInches: '4.8"',
    pocketInchesNum: 4.8,
    difficultyLabel: 'Lỗ rộng • Dễ vào',
    difficultyTier: 'easy',
    desc: 'Bàn phổ biến tại CLB Việt Nam — miệng lỗ rộng dễ vào bi, băng mềm và nỉ êm bám.',
    cornerRadius: 30.8,
    sideRadius: 28.8,
    cornerInset: 56.5,
    sideInset: 45.5,
    cornerJaw: 40.5,
    sideJaw: 34.0,
    cornerBackShift: 23.5,
    sideBackHalf: 27.0,
    cushionRestitution: 0.75,
    clothFrictionMult: 1.08,
    clothSpeedLabel: 'Êm bám (CLB)',
    pocketPlateStops: ['#120e0a', '#4a3219', '#d4a359', '#614119'],
    plateAccent: '#f59e0b',
  },
  diamond: {
    id: 'diamond',
    name: 'Diamond Pro-Am',
    shortName: 'Diamond',
    badgeText: 'DIAMOND',
    origin: 'US Open',
    pocketInches: '4.0"',
    pocketInchesNum: 4.0,
    difficultyLabel: 'Siêu gắt • US Open',
    difficultyTier: 'pro',
    desc: 'Chuẩn US Open khắc nghiệt nhất — lỗ 4.0" siêu hẹp, hốc sâu dễ rung má, nỉ siêu nhanh.',
    cornerRadius: 24.0,
    sideRadius: 22.8,
    cornerInset: 52.5,
    sideInset: 44.5,
    cornerJaw: 30.5,
    sideJaw: 24.5,
    cornerBackShift: 21.0,
    sideBackHalf: 19.5,
    cushionRestitution: 0.8,
    clothFrictionMult: 0.88,
    clothSpeedLabel: 'Siêu nhanh',
    pocketPlateStops: ['#09090b', '#27272a', '#71717a', '#18181b'],
    plateAccent: '#a1a1aa',
  },
  brunswick: {
    id: 'brunswick',
    name: 'Brunswick Gold Crown',
    shortName: 'Brunswick',
    badgeText: 'BRUNSWICK',
    origin: 'Cổ điển Mỹ',
    pocketInches: '4.55"',
    pocketInchesNum: 4.55,
    difficultyLabel: 'Cổ điển • Băng nảy',
    difficultyTier: 'medium',
    desc: 'Huyền thoại Gold Crown VI — lỗ thoáng nhẹ, băng Superspeed nảy khỏe, nỉ Tournament mượt.',
    cornerRadius: 29.0,
    sideRadius: 27.0,
    cornerInset: 56.0,
    sideInset: 47.0,
    cornerJaw: 37.5,
    sideJaw: 31.0,
    cornerBackShift: 22.5,
    sideBackHalf: 25.0,
    cushionRestitution: 0.83,
    clothFrictionMult: 0.95,
    clothSpeedLabel: 'Mượt (Tournament)',
    pocketPlateStops: ['#141008', '#523b16', '#f2cf7e', '#6e4e18'],
    plateAccent: '#fbbf24',
  },
};

export interface VariantInfo {
  id: GameVariant;
  name: string;
  shortName: string;
  badge: string;
  icon: string;
  desc: string;
  accent: string;
  supportsAi: boolean;
  supportsOnline: boolean;
}

export const VARIANT_ORDER: GameVariant[] = [
  '8ball',
  '9ball',
  '10ball',
  'den',
  'card',
];

export const VARIANT_INFO: Record<GameVariant, VariantInfo> = {
  '8ball': {
    id: '8ball',
    name: '8-Ball Pool',
    shortName: '8-Bi',
    badge: '2P • AI • Online ELO',
    icon: '🎱',
    desc: 'Kinh điển Bi Trơn (1–7) vs Bi Sọc (9–15), chốt bi số 8 để chiến thắng.',
    accent: '#10b981',
    supportsAi: true,
    supportsOnline: true,
  },
  '9ball': {
    id: '9ball',
    name: '9-Ball Pro',
    shortName: '9-Bi',
    badge: 'Thứ tự 1 → 9',
    icon: '🟡',
    desc: 'Bắt buộc chạm bi số nhỏ nhất trước. Đưa bi số 9 vào lỗ hợp lệ để thắng ngay!',
    accent: '#eab308',
    supportsAi: true,
    supportsOnline: false,
  },
  '10ball': {
    id: '10ball',
    name: '10-Ball Call-Shot',
    shortName: '10-Bi',
    badge: 'Chỉ lỗ bi 10',
    icon: '🔵',
    desc: 'Chuẩn thi đấu quốc tế: đánh đúng thứ tự 1 → 10 và chỉ lỗ khi chốt bi số 10.',
    accent: '#38bdf8',
    supportsAi: true,
    supportsOnline: false,
  },
  den: {
    id: 'den',
    name: 'Đánh Đền (3 Người)',
    shortName: 'Đánh Đền',
    badge: 'Tự nhập bộ bi điểm',
    icon: '🔥',
    desc: '2–4 người luân phiên theo thứ tự số bi. Tự do nhập điểm cho từng bi (VD: 3→1đ, 6→2đ, 9→3đ).',
    accent: '#f97316',
    supportsAi: false,
    supportsOnline: false,
  },
  card: {
    id: 'card',
    name: 'Đánh Lá Bài',
    shortName: 'Lá Bài',
    badge: 'Bài bí mật • 2–4P',
    icon: '🃏',
    desc: 'Chia bài bí mật (A–15) cho mỗi người. Ai dọn sạch toàn bộ bi tương ứng trên tay trước sẽ thắng!',
    accent: '#c084fc',
    supportsAi: false,
    supportsOnline: false,
  },
};

export const DEFAULT_DEN_SCORE_MAP: Record<number, number> = {
  3: 1,
  6: 2,
  9: 3,
};

export const DEN_PRESETS: {
  id: string;
  label: string;
  ballCount: 9 | 10 | 15;
  scoreMap: Record<number, number>;
}[] = [
  {
    id: '369',
    label: '3-6-9 chuẩn quán',
    ballCount: 9,
    scoreMap: { 3: 1, 6: 2, 9: 3 },
  },
  {
    id: '5810',
    label: '5-8-10 (10 bi)',
    ballCount: 10,
    scoreMap: { 5: 1, 8: 2, 10: 3 },
  },
  {
    id: 'all1',
    label: 'Mỗi bi 1đ (9 bi)',
    ballCount: 9,
    scoreMap: { 1: 1, 2: 1, 3: 1, 4: 1, 5: 1, 6: 1, 7: 1, 8: 1, 9: 2 },
  },
];

export const CARD_LABELS: Record<
  number,
  { rank: string; suit: string; red: boolean }
> = {
  1: { rank: 'A', suit: '♠', red: false },
  2: { rank: '2', suit: '♥', red: true },
  3: { rank: '3', suit: '♣', red: false },
  4: { rank: '4', suit: '♦', red: true },
  5: { rank: '5', suit: '♠', red: false },
  6: { rank: '6', suit: '♥', red: true },
  7: { rank: '7', suit: '♣', red: false },
  8: { rank: '8', suit: '♦', red: true },
  9: { rank: '9', suit: '♠', red: false },
  10: { rank: '10', suit: '♦', red: true },
  11: { rank: 'J', suit: '♣', red: false },
  12: { rank: 'Q', suit: '♥', red: true },
  13: { rank: 'K', suit: '♠', red: false },
  14: { rank: 'JK', suit: '★', red: true },
  15: { rank: 'A+', suit: '★', red: true },
};
