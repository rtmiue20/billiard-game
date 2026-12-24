import { CUE_SKINS, TABLE_MODELS, TABLE_THEMES, WELCOME_COINS } from './constants';
import type {
  AIDifficulty,
  CueSkinId,
  GameMode,
  LeaderboardEntry,
  MatchHistoryEntry,
  PlayerProfile,
  TableModelId,
  TableThemeId,
} from './types';

const STORAGE_KEY = 'billiard_pool_profile_v3';

function generateId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `p-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function defaultProfile(): PlayerProfile {
  return {
    id: generateId(),
    name: `Cơ thủ ${Math.floor(100 + Math.random() * 899)}`,
    elo: 1200,
    coins: WELCOME_COINS,
    wins: 0,
    losses: 0,
    aiWins: 0,
    unlockedCues: ['classic'],
    unlockedTables: ['emerald'],
    equippedCue: 'classic',
    equippedTable: 'emerald',
    equippedTableModel: 'aplus',
  };
}

export interface LeaderboardResponse {
  leaderboard: LeaderboardEntry[];
  recentMatches: MatchHistoryEntry[];
  onlineCount: number;
}

export class ProfileManager {
  private profile: PlayerProfile;

  constructor() {
    this.profile = this.load();
  }

  private load(): PlayerProfile {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<PlayerProfile>;
        const base = defaultProfile();
        return {
          ...base,
          ...parsed,
          unlockedCues:
            Array.isArray(parsed.unlockedCues) && parsed.unlockedCues.length > 0
              ? parsed.unlockedCues
              : ['classic'],
          unlockedTables:
            Array.isArray(parsed.unlockedTables) && parsed.unlockedTables.length > 0
              ? parsed.unlockedTables
              : ['emerald'],
          equippedTableModel:
            parsed.equippedTableModel && parsed.equippedTableModel in TABLE_MODELS
              ? parsed.equippedTableModel
              : 'aplus',
        };
      }
    } catch {
      // Fallback to default
    }
    const created = defaultProfile();
    this.save(created);
    return created;
  }

  private save(profile: PlayerProfile = this.profile): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(profile));
    } catch {
      // Ignore storage quota issues
    }
  }

  public getProfile(): PlayerProfile {
    return { ...this.profile };
  }

  public setName(rawName: string): PlayerProfile {
    const clean = rawName.trim().slice(0, 24);
    if (clean) {
      this.profile.name = clean;
      this.save();
    }
    return this.getProfile();
  }

  public addCoins(delta: number): number {
    this.profile.coins = Math.max(0, this.profile.coins + delta);
    this.save();
    return this.profile.coins;
  }

  public recordLocalResult(
    won: boolean,
    mode: GameMode,
    aiDifficulty: AIDifficulty
  ): { coinsEarned: number } {
    if (mode === 'pvp') {
      return { coinsEarned: 0 };
    }
    let coinsEarned = 0;
    if (mode === 'ai') {
      if (won) {
        this.profile.aiWins += 1;
        coinsEarned =
          aiDifficulty === 'hard' ? 120 : aiDifficulty === 'medium' ? 75 : 40;
      } else {
        coinsEarned = 15;
      }
      this.profile.coins += coinsEarned;
      this.save();
    }
    return { coinsEarned };
  }

  public applyOnlineElo(newElo: number, won: boolean): { coinsEarned: number } {
    this.profile.elo = newElo;
    if (won) {
      this.profile.wins += 1;
    } else {
      this.profile.losses += 1;
    }
    const coinsEarned = won ? 100 : 25;
    this.profile.coins += coinsEarned;
    this.save();
    return { coinsEarned };
  }

  public buyOrEquipCue(skinId: CueSkinId): { ok: boolean; reason?: string } {
    const skin = CUE_SKINS[skinId];
    if (!skin) return { ok: false, reason: 'Không tìm thấy mẫu gậy.' };

    if (!this.profile.unlockedCues.includes(skinId)) {
      if (this.profile.coins < skin.price) {
        return { ok: false, reason: `Không đủ Xu (cần ${skin.price} Xu).` };
      }
      this.profile.coins -= skin.price;
      this.profile.unlockedCues.push(skinId);
    }

    this.profile.equippedCue = skinId;
    this.save();
    return { ok: true };
  }

  public buyOrEquipTable(themeId: TableThemeId): { ok: boolean; reason?: string } {
    const theme = TABLE_THEMES[themeId];
    if (!theme) return { ok: false, reason: 'Không tìm thấy màu bàn.' };

    if (!this.profile.unlockedTables.includes(themeId)) {
      if (this.profile.coins < theme.price) {
        return { ok: false, reason: `Không đủ Xu (cần ${theme.price} Xu).` };
      }
      this.profile.coins -= theme.price;
      this.profile.unlockedTables.push(themeId);
    }

    this.profile.equippedTable = themeId;
    this.save();
    return { ok: true };
  }

  public equipTableModel(modelId: TableModelId): boolean {
    if (!(modelId in TABLE_MODELS)) return false;
    this.profile.equippedTableModel = modelId;
    this.save();
    return true;
  }

  public async syncProfileToServer(): Promise<LeaderboardEntry | null> {
    try {
      const res = await fetch('/api/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: this.profile.id, name: this.profile.name }),
      });
      if (!res.ok) return null;
      const data = (await res.json()) as { profile?: LeaderboardEntry };
      if (data.profile) {
        this.profile.elo = data.profile.elo;
        this.profile.wins = data.profile.wins;
        this.profile.losses = data.profile.losses;
        this.save();
        return data.profile;
      }
    } catch {
      // Offline / dev fallback
    }
    return null;
  }

  public async fetchLeaderboard(): Promise<LeaderboardResponse | null> {
    try {
      const res = await fetch('/api/leaderboard');
      if (!res.ok) return null;
      return (await res.json()) as LeaderboardResponse;
    } catch {
      return null;
    }
  }
}
