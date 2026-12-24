export interface Vec2 {
  x: number;
  y: number;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** Unit quaternion [w, x, y, z] in right-handed coords (+X right, +Y up, +Z toward viewer). */
export type Quat = [number, number, number, number];

export interface PocketAnim {
  pocketPos: Vec2;
  startPos: Vec2;
  progress: number;
}

export interface CueSpin {
  /** -1 = Left English (áp phê trái), +1 = Right English (áp phê phải) */
  x: number;
  /** +1 = Top-spin / Follow (cule), -1 = Back-spin / Draw (trô) */
  y: number;
}

export interface BallSpinState {
  follow: number;
  side: number;
  followDir: Vec2;
  activeFollow: number;
  hasHitBall: boolean;
}

export type CueType = 'play' | 'break' | 'jump';

export interface Ball {
  id: number;
  pos: Vec2;
  vel: Vec2;
  z?: number;
  vz?: number;
  radius: number;
  color: string;
  isCue: boolean;
  isStripe: boolean;
  isEight: boolean;
  pocketed: boolean;
  rollPhase: number;
  rollAngle: number;
  quat?: Quat;
  pocketAnim?: PocketAnim;
  spinState?: BallSpinState;
}

export interface Pocket {
  id: string;
  pos: Vec2;
  radius: number;
}

export interface CushionSegment {
  id: string;
  a: Vec2;
  b: Vec2;
  isJaw?: boolean;
}

export type BallGroup = 'solids' | 'stripes';

export type GameMode = 'pvp' | 'ai' | 'online';

export type GameVariant = '8ball' | '9ball' | '10ball' | 'den' | 'card';

export type PlayerId = 1 | 2 | 3 | 4;

export interface DenConfig {
  playerCount: 2 | 3 | 4;
  ballCount: 9 | 10 | 15;
  scoreMap: Record<number, number>;
  foulPenalty: number;
  playerNames?: string[];
}

export interface CardPoolConfig {
  playerCount: 2 | 3 | 4;
  cardsPerPlayer: number;
  playerNames?: string[];
}

export interface PlayerStanding {
  id: PlayerId;
  name: string;
  score?: number;
  cardsLeft?: number;
  cards?: number[];
}

export type AIDifficulty = 'easy' | 'medium' | 'hard';

export type CueSkinId = 'classic' | 'carbon' | 'royal' | 'neon';

export type TableThemeId =
  | 'emerald'
  | 'tournament_blue'
  | 'royal_purple'
  | 'crimson_club';

export type TableModelId =
  | 'aplus'
  | 'rasson'
  | 'alexx'
  | 'diamond'
  | 'brunswick';

export type GamePhase =
  | 'AIMING'
  | 'CHARGING'
  | 'STRIKING'
  | 'SIMULATING'
  | 'BALL_IN_HAND'
  | 'GAME_OVER';

export interface PlayerState {
  id: PlayerId;
  name: string;
  group: BallGroup | null;
  elo?: number;
  cueSkin?: CueSkinId;
  score?: number;
  cards?: number[];
}

export interface ShotEvents {
  firstHitBallId: number | null;
  pocketedBallIds: number[];
  railHitsAfterContact: number;
  cuePocketed: boolean;
  eightPocketId?: string | null;
  pocketedByPocket?: Record<number, string>;
  jumpedOffTable?: boolean;
}

export interface GameState {
  mode: GameMode;
  variant: GameVariant;
  playerCount: number;
  aiDifficulty: AIDifficulty;
  tableModel: TableModelId;
  isAiTurn: boolean;
  callPocket8: boolean;
  calledPocketId: string | null;
  turnTimeLeft: number | null;
  currentPlayer: PlayerId;
  players: {
    1: PlayerState;
    2: PlayerState;
    3?: PlayerState;
    4?: PlayerState;
  };
  denConfig?: DenConfig;
  cardConfig?: CardPoolConfig;
  lastScoreDelta?: string | null;
  finalStandings?: PlayerStanding[];
  tableOpen: boolean;
  isBreakShot: boolean;
  kitchenOnly: boolean;
  phase: GamePhase;
  statusText: string;
  foulText: string | null;
  winner: PlayerId | null;
  winReason: string;
}

export interface PhysicsCallbacks {
  onBallHit?: (impactSpeed: number) => void;
  onHardBallHit?: (pos: Vec2, impactSpeed: number) => void;
  onCushionHit?: (impactSpeed: number) => void;
  onPocket?: (ball: Ball) => void;
  onJumpLand?: (impactVz: number) => void;
}

export interface AimRayResult {
  ghostPos: Vec2;
  hitBall: Ball | null;
  targetDir: Vec2 | null;
  cueDeflectDir: Vec2 | null;
  hitRailNormal: Vec2 | null;
  distance: number;
  cueCurvePoints: Vec2[];
}

export interface PocketFlashFX {
  pos: Vec2;
  color: string;
  progress: number;
}

export interface ImpactSparkFX {
  pos: Vec2;
  strength: number;
  progress: number;
}

export interface FloatingTextFX {
  pos: Vec2;
  text: string;
  color: string;
  progress: number;
}

export interface PlayerProfile {
  id: string;
  name: string;
  elo: number;
  coins: number;
  wins: number;
  losses: number;
  aiWins: number;
  unlockedCues: CueSkinId[];
  unlockedTables: TableThemeId[];
  equippedCue: CueSkinId;
  equippedTable: TableThemeId;
  equippedTableModel: TableModelId;
}

export interface LeaderboardEntry {
  id: string;
  name: string;
  elo: number;
  wins: number;
  losses: number;
  streak: number;
}

export interface MatchHistoryEntry {
  id: string;
  p1Name: string;
  p2Name: string;
  winnerName: string;
  p1EloDelta: number;
  p2EloDelta: number;
  reason: string;
  timestamp: number;
}

export interface EloResultPayload {
  p1Elo: number;
  p2Elo: number;
  p1Delta: number;
  p2Delta: number;
}

export type ClientWsMessage =
  | { type: 'hello'; playerId: string; name: string; cueSkin: CueSkinId; tableModel?: TableModelId }
  | { type: 'quick_match' }
  | { type: 'cancel_queue' }
  | { type: 'create_room'; tableModel?: TableModelId }
  | { type: 'join_room'; roomCode: string }
  | { type: 'leave_room' }
  | {
      type: 'aim_update';
      aimAngle: number;
      power: number;
      spin: CueSpin;
      cuePos?: Vec2;
      cueType?: CueType;
    }
  | { type: 'place_cue'; pos: Vec2 }
  | { type: 'call_pocket'; pocketId: string }
  | {
      type: 'shoot';
      aimAngle: number;
      power: number;
      spin: CueSpin;
      cuePos?: Vec2;
      cueType?: CueType;
    }
  | { type: 'client_sim_done' }
  | { type: 'quick_chat'; text: string }
  | { type: 'rematch' };

export type ServerWsMessage =
  | { type: 'welcome'; onlineCount: number; profile: LeaderboardEntry }
  | { type: 'queue_waiting' }
  | { type: 'room_created'; roomCode: string }
  | { type: 'room_error'; message: string }
  | {
      type: 'match_start';
      roomCode: string;
      seat: 1 | 2;
      state: GameState;
      balls: Ball[];
      turnDeadline: number;
    }
  | {
      type: 'opponent_aim';
      aimAngle: number;
      power: number;
      spin: CueSpin;
      cuePos?: Vec2;
      cueType?: CueType;
    }
  | { type: 'cue_placed'; pos: Vec2; state: GameState; turnDeadline: number }
  | { type: 'pocket_called'; pocketId: string; player: 1 | 2 }
  | {
      type: 'shot_started';
      shooter: 1 | 2;
      aimAngle: number;
      power: number;
      spin: CueSpin;
      cuePos: Vec2;
      cueType?: CueType;
    }
  | {
      type: 'turn_state';
      state: GameState;
      balls: Ball[];
      turnDeadline: number | null;
      eloResult?: EloResultPayload;
    }
  | { type: 'chat_bubble'; seat: 1 | 2; text: string }
  | { type: 'rematch_offered'; seat: 1 | 2 };
