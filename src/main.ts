import './style.css';
import {
  BALL_COLORS,
  CARD_LABELS,
  CUE_SKINS,
  CUE_TYPE_SPECS,
  DEFAULT_DEN_SCORE_MAP,
  DEN_PRESETS,
  QUICK_CHAT_PHRASES,
  TABLE_MODEL_ORDER,
  TABLE_MODELS,
  TABLE_THEMES,
  TURN_TIME_SECONDS,
  VARIANT_INFO,
  VARIANT_ORDER,
} from './constants';
import { PoolGame } from './game';
import { clamp } from './math';
import { PoolNetworkClient } from './network';
import { computeSquirtAngle } from './physics';
import { ProfileManager } from './profile';
import { getGroupLabel, getPlayerRemainingCards, getRemainingGroupBalls } from './rules';
import type {
  AIDifficulty,
  Ball,
  CueSkinId,
  CueSpin,
  CueType,
  DenConfig,
  EloResultPayload,
  GameState,
  GameVariant,
  LeaderboardEntry,
  PlayerId,
  ServerWsMessage,
  TableModelId,
  TableThemeId,
} from './types';

function requireEl<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing required element #${id}`);
  return el as T;
}

// Dispose any previous HMR instance before creating a new PoolGame loop
const winRef = window as unknown as { __billiardCleanup?: () => void };
winRef.__billiardCleanup?.();

const profileMgr = new ProfileManager();

// Screens & Toast
const toastContainer = requireEl<HTMLDivElement>('toast-container');
const lobbyScreen = requireEl<HTMLDivElement>('lobby-screen');
const gameScreen = requireEl<HTMLDivElement>('game-screen');

// Lobby elements
const lobbyProfileSummary = requireEl<HTMLElement>('lobby-profile-summary');
const lobbyCoinBadge = requireEl<HTMLSpanElement>('lobby-coin-badge');
const lobbyTableName = requireEl<HTMLElement>('lobby-table-name');
const lobbyBtnOnline = requireEl<HTMLButtonElement>('lobby-btn-online');
const lobbyBtnShop = requireEl<HTMLButtonElement>('lobby-btn-shop');
const lobbyBtnLeaderboard = requireEl<HTMLButtonElement>('lobby-btn-leaderboard');
const lobbyBtnTable = requireEl<HTMLButtonElement>('lobby-btn-table');
const lobbyCardsGrid = requireEl<HTMLDivElement>('lobby-cards-grid');

// Minimalist In-Game Topbar
const btnBackLobby = requireEl<HTMLButtonElement>('btn-back-lobby');
const variantPill = requireEl<HTMLSpanElement>('variant-pill');
const playersStrip = requireEl<HTMLDivElement>('players-strip');
const statusBannerText = requireEl<HTMLSpanElement>('status-banner-text');
const foulBanner = requireEl<HTMLDivElement>('foul-banner');
const timerBadge = requireEl<HTMLSpanElement>('timer-badge');
const btnViewCards = requireEl<HTMLButtonElement>('btn-view-cards');
const btnSettings = requireEl<HTMLButtonElement>('btn-settings');
const quickChatBar = requireEl<HTMLDivElement>('quick-chat-bar');

// Canvas & 4 essential controls
const canvas = requireEl<HTMLCanvasElement>('pool-canvas');
const controlSidebars = Array.from(document.querySelectorAll<HTMLElement>('.control-sidebar'));
const btnCuePlay = requireEl<HTMLButtonElement>('btn-cue-play');
const btnCueBreak = requireEl<HTMLButtonElement>('btn-cue-break');
const btnCueJump = requireEl<HTMLButtonElement>('btn-cue-jump');
const spinBall = requireEl<HTMLDivElement>('spin-ball');
const spinDot = requireEl<HTMLDivElement>('spin-dot');
const spinLabel = requireEl<HTMLDivElement>('spin-label');
const btnOpenSpin = requireEl<HTMLButtonElement>('btn-open-spin');
const btnResetSpin = requireEl<HTMLButtonElement>('btn-reset-spin');

const spinModalBackdrop = requireEl<HTMLDivElement>('spin-modal-backdrop');
const spinPopover = requireEl<HTMLDivElement>('spin-popover');
const btnCloseSpinPopover = requireEl<HTMLButtonElement>('btn-close-spin-popover');
const btnBigResetSpin = requireEl<HTMLButtonElement>('btn-big-reset-spin');
const btnDoneSpin = requireEl<HTMLButtonElement>('btn-done-spin');
const spinCueInfo = requireEl<HTMLDivElement>('spin-cue-info');
const bigSpinBall = requireEl<HTMLDivElement>('big-spin-ball');
const bigSpinTip = requireEl<HTMLDivElement>('big-spin-tip');
const spinDirReadout = requireEl<HTMLDivElement>('spin-dir-readout');
const spinSquirtReadout = requireEl<HTMLDivElement>('spin-squirt-readout');

const powerTrack = requireEl<HTMLDivElement>('power-track');
const powerFill = requireEl<HTMLDivElement>('power-fill');
const powerThumb = requireEl<HTMLDivElement>('power-cue-thumb');
const powerValue = requireEl<HTMLDivElement>('power-value');

const fineAimSlider = requireEl<HTMLDivElement>('fine-aim-slider');
const fineAimTicks = requireEl<HTMLDivElement>('fine-aim-ticks');
const fineAimThumb = requireEl<HTMLDivElement>('fine-aim-thumb');
const fineAimDelta = requireEl<HTMLSpanElement>('fine-aim-delta');

// Variant Setup Modal
const variantSetupModal = requireEl<HTMLDivElement>('variant-setup-modal');
const setupTitle = requireEl<HTMLHeadingElement>('setup-title');
const setupDesc = requireEl<HTMLParagraphElement>('setup-desc');
const setupBody = requireEl<HTMLDivElement>('setup-body');
const btnStartVariant = requireEl<HTMLButtonElement>('btn-start-variant');

// Unified Settings Modal
const settingsModal = requireEl<HTMLDivElement>('settings-modal');
const settingsTableGrid = requireEl<HTMLDivElement>('settings-table-grid');
const btnCallPocket = requireEl<HTMLButtonElement>('btn-call-pocket');
const callPocketText = requireEl<HTMLSpanElement>('call-pocket-text');
const btnMute = requireEl<HTMLButtonElement>('btn-mute');
const muteText = requireEl<HTMLSpanElement>('mute-text');
const btnFullscreen = requireEl<HTMLButtonElement>('btn-fullscreen');
const btnShop = requireEl<HTMLButtonElement>('btn-shop');
const coinBadge = requireEl<HTMLSpanElement>('coin-badge');
const btnLeaderboard = requireEl<HTMLButtonElement>('btn-leaderboard');
const btnRules = requireEl<HTMLButtonElement>('btn-rules');
const btnOnline = requireEl<HTMLButtonElement>('btn-online');
const btnNewGame = requireEl<HTMLButtonElement>('btn-new-game');
const btnSettingsLobby = requireEl<HTMLButtonElement>('btn-settings-lobby');
const btnLeaveOnline = requireEl<HTMLButtonElement>('btn-leave-online');

// Secret Cards Modal
const cardsModal = requireEl<HTMLDivElement>('cards-modal');
const cardsModalTitle = requireEl<HTMLHeadingElement>('cards-modal-title');
const cardsModalBody = requireEl<HTMLDivElement>('cards-modal-body');

// Other Modals
const onlineModal = requireEl<HTMLDivElement>('online-modal');
const shopModal = requireEl<HTMLDivElement>('shop-modal');
const leaderboardModal = requireEl<HTMLDivElement>('leaderboard-modal');
const rulesModal = requireEl<HTMLDivElement>('rules-modal');
const gameOverModal = requireEl<HTMLDivElement>('gameover-modal');

// Online modal controls
const onlineNameInput = requireEl<HTMLInputElement>('online-name-input');
const onlineEloDisplay = requireEl<HTMLSpanElement>('online-elo-display');
const onlineCountDisplay = requireEl<HTMLSpanElement>('online-count-display');
const onlineRoomTableHint = requireEl<HTMLDivElement>('online-room-table-hint');
const btnQuickMatch = requireEl<HTMLButtonElement>('btn-quick-match');
const btnCancelQueue = requireEl<HTMLButtonElement>('btn-cancel-queue');
const btnCreateRoom = requireEl<HTMLButtonElement>('btn-create-room');
const roomCodeBox = requireEl<HTMLDivElement>('room-code-box');
const createdRoomCode = requireEl<HTMLElement>('created-room-code');
const btnCopyRoom = requireEl<HTMLButtonElement>('btn-copy-room');
const joinRoomInput = requireEl<HTMLInputElement>('join-room-input');
const btnJoinRoom = requireEl<HTMLButtonElement>('btn-join-room');
const onlineFeedback = requireEl<HTMLDivElement>('online-feedback');

// Shop modal controls
const shopCoinsEl = requireEl<HTMLElement>('shop-coins');
const shopCuesGrid = requireEl<HTMLDivElement>('shop-cues-grid');
const shopModelsGrid = requireEl<HTMLDivElement>('shop-models-grid');
const shopTablesGrid = requireEl<HTMLDivElement>('shop-tables-grid');
const shopToast = requireEl<HTMLDivElement>('shop-toast');

// Leaderboard modal controls
const profileNameInput = requireEl<HTMLInputElement>('profile-name-input');
const btnSaveName = requireEl<HTMLButtonElement>('btn-save-name');
const profileStats = requireEl<HTMLDivElement>('profile-stats');
const leaderboardTbody = requireEl<HTMLTableSectionElement>('leaderboard-tbody');
const recentMatchesWrap = requireEl<HTMLDivElement>('recent-matches-wrap');
const recentMatchesList = requireEl<HTMLUListElement>('recent-matches-list');

// Game Over modal controls
const gameOverTitle = requireEl<HTMLHeadingElement>('gameover-title');
const gameOverReason = requireEl<HTMLParagraphElement>('gameover-reason');
const gameOverStandings = requireEl<HTMLDivElement>('gameover-standings');
const gameOverReward = requireEl<HTMLDivElement>('gameover-reward');
const btnPlayAgain = requireEl<HTMLButtonElement>('btn-play-again');
const btnGameOverLobby = requireEl<HTMLButtonElement>('btn-gameover-lobby');
const btnRematchOnline = requireEl<HTMLButtonElement>('btn-rematch-online');
const btnExitGameOver = requireEl<HTMLButtonElement>('btn-exit-gameover');

// App UI state
let gameReady = false;
let currentSpinState: CueSpin = { x: 0, y: 0 };
let lastPower = 0;
let prevFoulText: string | null = null;
let prevTableOpen = true;
let lastRewardBanner = '';
let chatBubbleTimers: Record<number, number | null> = {};

// Setup Draft State
let setupVariant: GameVariant = '8ball';
let setupOpponent: 'pvp' | 'ai-easy' | 'ai-medium' | 'ai-hard' = 'pvp';
let denDraftPlayerCount: 2 | 3 | 4 = 3;
let denDraftBallCount: 9 | 10 | 15 = 9;
let denDraftFoulPenalty = 1;
let denDraftRows: { ball: number; pts: number }[] = Object.entries(DEFAULT_DEN_SCORE_MAP).map(
  ([b, p]) => ({ ball: Number(b), pts: Number(p) })
);
let cardDraftPlayerCount: 2 | 3 | 4 = 3;
let cardDraftPerPlayer = 4;

// Shop filter & sort state
type ShopFilter = 'all' | 'owned' | 'locked';
type CueSortKey = 'default' | 'price-asc' | 'low-deflect' | 'high-spin';
type ModelSortKey = 'default' | 'tightest' | 'widest' | 'fastest';
type TableSortKey = 'default' | 'price-asc' | 'price-desc';
let shopFilter: ShopFilter = 'all';
let cueSort: CueSortKey = 'default';
let modelSort: ModelSortKey = 'default';
let tableSort: TableSortKey = 'default';

// Leaderboard sort state
type LbSortKey = 'elo' | 'wins' | 'winrate' | 'streak';
let cachedLeaderboard: LeaderboardEntry[] = [];
let lbSortKey: LbSortKey = 'elo';
let lbSortDir: 'desc' | 'asc' = 'desc';

// ================= Toast Notification Manager =================

type ToastVariant = 'info' | 'success' | 'foul' | 'gold';

const TOAST_ICONS: Record<ToastVariant, string> = {
  info: 'ℹ️',
  success: '✅',
  foul: '⚠️',
  gold: '🏆',
};

function showToast(
  title: string,
  message = '',
  variant: ToastVariant = 'info',
  durationMs = 3400
): void {
  while (toastContainer.children.length >= 3) {
    toastContainer.firstElementChild?.remove();
  }

  const card = document.createElement('div');
  card.className = `toast-card toast-${variant}`;

  const icon = document.createElement('div');
  icon.className = 'toast-icon';
  icon.textContent = TOAST_ICONS[variant];

  const body = document.createElement('div');
  body.className = 'toast-body';
  const titleEl = document.createElement('div');
  titleEl.className = 'toast-title';
  titleEl.textContent = title;
  body.appendChild(titleEl);
  if (message) {
    const msgEl = document.createElement('div');
    msgEl.className = 'toast-msg';
    msgEl.textContent = message;
    body.appendChild(msgEl);
  }

  const progress = document.createElement('div');
  progress.className = 'toast-progress';
  progress.style.animationDuration = `${durationMs}ms`;

  card.append(icon, body, progress);
  toastContainer.appendChild(card);

  let removed = false;
  const dismiss = () => {
    if (removed) return;
    removed = true;
    card.classList.add('leaving');
    window.setTimeout(() => card.remove(), 220);
  };

  card.addEventListener('click', dismiss);
  window.setTimeout(dismiss, durationMs);
}

// ================= Modal & Screen Helpers =================

function syncInputLock(): void {
  if (!gameReady) return;
  const anyOverlayOpen =
    !spinModalBackdrop.classList.contains('hidden') ||
    !variantSetupModal.classList.contains('hidden') ||
    !settingsModal.classList.contains('hidden') ||
    !cardsModal.classList.contains('hidden') ||
    !onlineModal.classList.contains('hidden') ||
    !shopModal.classList.contains('hidden') ||
    !leaderboardModal.classList.contains('hidden') ||
    !rulesModal.classList.contains('hidden') ||
    !gameOverModal.classList.contains('hidden') ||
    !lobbyScreen.classList.contains('hidden');
  game.setInputLocked(anyOverlayOpen);
}

function showModal(modal: HTMLElement): void {
  modal.classList.remove('hidden');
  syncInputLock();
}

function hideModal(modal: HTMLElement): void {
  modal.classList.add('hidden');
  syncInputLock();
}

function showFeedback(el: HTMLElement, text: string, isError = false): void {
  el.textContent = text;
  el.classList.toggle('error', isError);
  el.classList.remove('hidden');
}

function refreshProfileDisplays(): void {
  const prof = profileMgr.getProfile();
  const tableSpec = TABLE_MODELS[prof.equippedTableModel] ?? TABLE_MODELS.aplus;
  coinBadge.textContent = String(prof.coins);
  lobbyCoinBadge.textContent = String(prof.coins);
  shopCoinsEl.textContent = String(prof.coins);
  lobbyProfileSummary.textContent = `${prof.name} • ${prof.elo} ELO • 💰 ${prof.coins} Xu`;
  lobbyTableName.textContent = `${tableSpec.shortName} ${tableSpec.pocketInches}`;
  onlineRoomTableHint.innerHTML = `Bàn thi đấu của bạn: <strong>${tableSpec.name} (${tableSpec.pocketInches})</strong>`;
}

function showLobbyScreen(): void {
  closeSpinPopover();
  hideModal(settingsModal);
  hideModal(gameOverModal);
  hideModal(cardsModal);
  gameScreen.classList.add('hidden');
  lobbyScreen.classList.remove('hidden');
  refreshProfileDisplays();
  syncInputLock();
}

function showGameScreen(): void {
  lobbyScreen.classList.add('hidden');
  gameScreen.classList.remove('hidden');
  hideModal(variantSetupModal);
  syncInputLock();
  requestAutoFullscreen(false);
  window.requestAnimationFrame(() => syncPowerBar(lastPower));
}

// ================= Lobby Cards =================

function buildLobbyCards(): void {
  lobbyCardsGrid.innerHTML = '';
  for (const variantId of VARIANT_ORDER) {
    const info = VARIANT_INFO[variantId];
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'mode-card';
    card.style.setProperty('--mode-accent', info.accent);
    card.innerHTML = `
      <div class="mode-card-top">
        <span class="mode-card-icon">${info.icon}</span>
        <span class="mode-card-badge">${info.badge}</span>
      </div>
      <div class="mode-card-body">
        <h3>${info.name}</h3>
        <p>${info.desc}</p>
      </div>
      <div class="mode-card-cta">Chọn chế độ →</div>
    `;
    card.addEventListener('click', () => openVariantSetup(variantId));
    lobbyCardsGrid.appendChild(card);
  }
}

function openVariantSetup(variantId: GameVariant): void {
  setupVariant = variantId;
  const info = VARIANT_INFO[variantId];
  setupTitle.textContent = `${info.icon} ${info.name}`;
  setupDesc.textContent = info.desc;
  btnStartVariant.textContent =
    variantId === 'card'
      ? '🃏 Chia Bài & Bắt Đầu'
      : variantId === 'den'
        ? '🔥 Vào Bàn Đánh Đền'
        : '▶ Vào Bàn Ngay';
  renderSetupBody();
  showModal(variantSetupModal);
}

function renderSetupBody(): void {
  setupBody.innerHTML = '';

  if (setupVariant === '8ball' || setupVariant === '9ball' || setupVariant === '10ball') {
    const label = document.createElement('div');
    label.className = 'setup-label';
    label.textContent = 'Chọn đối thủ';
    setupBody.appendChild(label);

    const grid = document.createElement('div');
    grid.className = 'setup-choice-grid';
    const options: { key: typeof setupOpponent; icon: string; title: string; sub: string }[] = [
      { key: 'pvp', icon: '👥', title: '2 Người Offline', sub: 'Chơi chung 1 máy' },
      { key: 'ai-easy', icon: '🤖', title: 'Đấu Máy: Dễ', sub: 'Thư giãn • +40 Xu' },
      { key: 'ai-medium', icon: '🎯', title: 'Đấu Máy: Vừa', sub: 'Biết nhảy bi • +75 Xu' },
      { key: 'ai-hard', icon: '🔥', title: 'Đấu Máy: Khó', sub: 'Cao thủ • +120 Xu' },
    ];
    for (const opt of options) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `setup-choice-btn${setupOpponent === opt.key ? ' active' : ''}`;
      btn.innerHTML = `<span>${opt.icon}</span><div><strong>${opt.title}</strong><small>${opt.sub}</small></div>`;
      btn.addEventListener('click', () => {
        setupOpponent = opt.key;
        renderSetupBody();
      });
      grid.appendChild(btn);
    }
    setupBody.appendChild(grid);

    if (setupVariant === '8ball') {
      const onlineBtn = document.createElement('button');
      onlineBtn.type = 'button';
      onlineBtn.className = 'hud-btn online-btn full';
      onlineBtn.style.marginTop = '10px';
      onlineBtn.textContent = '🌐 Hoặc đấu Online PvP (Tính ELO)';
      onlineBtn.addEventListener('click', () => {
        hideModal(variantSetupModal);
        void openOnlineLobby();
      });
      setupBody.appendChild(onlineBtn);
    }
    return;
  }

  if (setupVariant === 'den') {
    // Player count selector
    const pLabel = document.createElement('div');
    pLabel.className = 'setup-label';
    pLabel.textContent = 'Số người chơi';
    const pRow = document.createElement('div');
    pRow.className = 'pill-group';
    ([2, 3, 4] as const).forEach((cnt) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `sort-pill${denDraftPlayerCount === cnt ? ' active' : ''}`;
      b.textContent = `${cnt} Người`;
      b.addEventListener('click', () => {
        denDraftPlayerCount = cnt;
        renderSetupBody();
      });
      pRow.appendChild(b);
    });

    // Ball count selector
    const bLabel = document.createElement('div');
    bLabel.className = 'setup-label';
    bLabel.textContent = 'Số bi trên bàn';
    const bRow = document.createElement('div');
    bRow.className = 'pill-group';
    ([9, 10, 15] as const).forEach((cnt) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `sort-pill${denDraftBallCount === cnt ? ' active' : ''}`;
      b.textContent = `${cnt} bi`;
      b.addEventListener('click', () => {
        denDraftBallCount = cnt;
        denDraftRows = denDraftRows.map((r) => ({
          ball: clamp(r.ball, 1, cnt),
          pts: r.pts,
        }));
        renderSetupBody();
      });
      bRow.appendChild(b);
    });

    // Preset pills
    const preLabel = document.createElement('div');
    preLabel.className = 'setup-label';
    preLabel.textContent = 'Mẫu điểm nhanh';
    const preRow = document.createElement('div');
    preRow.className = 'pill-group';
    DEN_PRESETS.forEach((preset) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'sort-pill';
      b.textContent = preset.label;
      b.addEventListener('click', () => {
        denDraftBallCount = preset.ballCount;
        denDraftRows = Object.entries(preset.scoreMap).map(([ball, pts]) => ({
          ball: Number(ball),
          pts: Number(pts),
        }));
        renderSetupBody();
      });
      preRow.appendChild(b);
    });

    // Custom scoring rows
    const rLabel = document.createElement('div');
    rLabel.className = 'setup-label';
    rLabel.textContent = 'Tự nhập bộ bi ăn điểm (Bi số → Điểm)';

    const rowsWrap = document.createElement('div');
    rowsWrap.className = 'den-rules-list';
    denDraftRows.forEach((row, idx) => {
      const div = document.createElement('div');
      div.className = 'den-rule-row';

      const ballInput = document.createElement('input');
      ballInput.type = 'number';
      ballInput.min = '1';
      ballInput.max = String(denDraftBallCount);
      ballInput.value = String(row.ball);
      ballInput.className = 'text-input den-num-input';
      ballInput.addEventListener('change', () => {
        row.ball = clamp(Math.round(Number(ballInput.value) || 1), 1, denDraftBallCount);
        ballInput.value = String(row.ball);
      });

      const arrow = document.createElement('span');
      arrow.className = 'den-arrow';
      arrow.textContent = '→';

      const ptsInput = document.createElement('input');
      ptsInput.type = 'number';
      ptsInput.min = '1';
      ptsInput.max = '99';
      ptsInput.value = String(row.pts);
      ptsInput.className = 'text-input den-num-input';
      ptsInput.addEventListener('change', () => {
        row.pts = clamp(Math.round(Number(ptsInput.value) || 1), 1, 99);
        ptsInput.value = String(row.pts);
      });

      const unit = document.createElement('span');
      unit.className = 'den-unit';
      unit.textContent = 'điểm';

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'den-del-btn';
      delBtn.textContent = '×';
      delBtn.title = 'Xóa bi này';
      delBtn.addEventListener('click', () => {
        denDraftRows.splice(idx, 1);
        renderSetupBody();
      });

      div.append(
        Object.assign(document.createElement('span'), { className: 'den-unit', textContent: 'Bi' }),
        ballInput,
        arrow,
        ptsInput,
        unit,
        delBtn
      );
      rowsWrap.appendChild(div);
    });

    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'mini-hud-btn add-den-row-btn';
    addBtn.textContent = '+ Thêm bi tính điểm';
    addBtn.addEventListener('click', () => {
      const used = new Set(denDraftRows.map((r) => r.ball));
      let nextBall: number = denDraftBallCount;
      for (let i = 1; i <= denDraftBallCount; i++) {
        if (!used.has(i)) {
          nextBall = i;
          break;
        }
      }
      denDraftRows.push({ ball: nextBall, pts: 1 });
      renderSetupBody();
    });

    // Foul penalty selector
    const fLabel = document.createElement('div');
    fLabel.className = 'setup-label';
    fLabel.textContent = 'Phạt điểm khi phạm lỗi';
    const fRow = document.createElement('div');
    fRow.className = 'pill-group';
    [0, 1, 2].forEach((pen) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `sort-pill${denDraftFoulPenalty === pen ? ' active' : ''}`;
      b.textContent = pen === 0 ? 'Không trừ' : `-${pen} điểm`;
      b.addEventListener('click', () => {
        denDraftFoulPenalty = pen;
        renderSetupBody();
      });
      fRow.appendChild(b);
    });

    setupBody.append(pLabel, pRow, bLabel, bRow, preLabel, preRow, rLabel, rowsWrap, addBtn, fLabel, fRow);
    return;
  }

  // Đánh Lá Bài setup
  const pLabel = document.createElement('div');
  pLabel.className = 'setup-label';
  pLabel.textContent = 'Số người chơi';
  const pRow = document.createElement('div');
  pRow.className = 'pill-group';
  ([2, 3, 4] as const).forEach((cnt) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `sort-pill${cardDraftPlayerCount === cnt ? ' active' : ''}`;
    b.textContent = `${cnt} Người`;
    b.addEventListener('click', () => {
      cardDraftPlayerCount = cnt;
      const maxPer = Math.floor(15 / cnt);
      if (cardDraftPerPlayer > maxPer) cardDraftPerPlayer = maxPer;
      renderSetupBody();
    });
    pRow.appendChild(b);
  });

  const cLabel = document.createElement('div');
  cLabel.className = 'setup-label';
  cLabel.textContent = 'Số lá bài mỗi người';
  const cRow = document.createElement('div');
  cRow.className = 'pill-group';
  const maxPer = Math.floor(15 / cardDraftPlayerCount);
  [3, 4, 5, 6].filter((n) => n <= maxPer).forEach((n) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `sort-pill${cardDraftPerPlayer === n ? ' active' : ''}`;
    b.textContent = `${n} lá`;
    b.addEventListener('click', () => {
      cardDraftPerPlayer = n;
      renderSetupBody();
    });
    cRow.appendChild(b);
  });

  const tip = document.createElement('p');
  tip.className = 'setup-hint';
  tip.textContent =
    'Mẹo: Sau khi vào bàn, bấm nút 🃏 Bài ở góc trên phải (đưa máy cho từng người) để xem lá bài bí mật của mình!';

  setupBody.append(pLabel, pRow, cLabel, cRow, tip);
}

// ================= Settings Table Brand Picker =================

function buildSettingsTableGrid(activeModelId: TableModelId, lockedOnline: boolean): void {
  settingsTableGrid.innerHTML = '';
  for (const modelId of TABLE_MODEL_ORDER) {
    const spec = TABLE_MODELS[modelId];
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `settings-table-chip${modelId === activeModelId ? ' active' : ''}`;
    btn.disabled = lockedOnline;
    btn.innerHTML = `
      <strong>${spec.shortName}</strong>
      <span class="pocket-size-pill tier-${spec.difficultyTier}">${spec.pocketInches}</span>
      <small>${spec.clothSpeedLabel}</small>
    `;
    btn.addEventListener('click', () => applyTableModelSelection(modelId));
    settingsTableGrid.appendChild(btn);
  }
}

function applyTableModelSelection(modelId: TableModelId): void {
  if (game.getState().mode === 'online') {
    showToast(
      'Đang trong trận Online',
      'Không thể đổi bàn giữa trận Online.',
      'info',
      2800
    );
    return;
  }
  const spec = TABLE_MODELS[modelId];
  if (!spec) return;
  profileMgr.equipTableModel(modelId);
  game.setTableModel(modelId);
  refreshProfileDisplays();
  buildSettingsTableGrid(modelId, false);
  if (network.getStatus() === 'connected') {
    const updated = profileMgr.getProfile();
    network.send({
      type: 'hello',
      playerId: updated.id,
      name: updated.name,
      cueSkin: updated.equippedCue,
      tableModel: updated.equippedTableModel,
    });
  }
  showToast(
    `Đã đổi bàn ${spec.name}`,
    `Lỗ ${spec.pocketInches} • ${spec.difficultyLabel} • Nỉ ${spec.clothSpeedLabel}`,
    'gold',
    3000
  );
  if (!shopModal.classList.contains('hidden')) {
    renderShop();
  }
}

// ================= Players Strip Rendering (2P & 3–4P) =================

function createMiniBallEl(id: number, isStripe: boolean): HTMLDivElement {
  const el = document.createElement('div');
  el.className = `mini-ball${isStripe ? ' stripe' : ''}`;
  const color = BALL_COLORS[id] ?? '#ffffff';
  if (isStripe) el.style.setProperty('--stripe-color', color);
  else el.style.backgroundColor = color;
  const num = document.createElement('span');
  num.className = 'mini-ball-num';
  num.textContent = String(id);
  el.appendChild(num);
  return el;
}

function getInitials(name: string, fallback: string): string {
  const parts = name.trim().split(/\s+/);
  if (!parts[0]) return fallback;
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function renderPlayersStrip(state: GameState, balls: Ball[]): void {
  const isOnline = state.mode === 'online';
  const isAi = state.mode === 'ai';
  const count = state.playerCount ?? 2;

  playersStrip.innerHTML = '';
  playersStrip.classList.toggle('multi', count >= 3);

  for (let i = 1; i <= count; i++) {
    const pid = i as PlayerId;
    const p = state.players[pid];
    if (!p) continue;
    const active = state.currentPlayer === pid && state.phase !== 'GAME_OVER';

    const chip = document.createElement('div');
    chip.className = `pchip${active ? ' active' : ''}`;
    chip.dataset.seat = String(pid);

    const avatar = document.createElement('div');
    avatar.className = `player-avatar p${pid}${isAi && pid === 2 ? ' ai' : ''}`;
    avatar.textContent =
      isAi && pid === 2
        ? 'AI'
        : isOnline
          ? getInitials(p.name, `P${pid}`)
          : `P${pid}`;

    const info = document.createElement('div');
    info.className = 'pchip-info';

    const nameRow = document.createElement('div');
    nameRow.className = 'pchip-name-row';
    const nameSpan = document.createElement('span');
    nameSpan.className = 'player-name';
    nameSpan.textContent = p.name;
    nameRow.appendChild(nameSpan);
    if (isOnline && p.elo !== undefined) {
      const elo = document.createElement('span');
      elo.className = 'elo-pill';
      elo.textContent = String(p.elo);
      nameRow.appendChild(elo);
    }

    const meta = document.createElement('div');
    meta.className = 'pchip-meta';

    if (state.variant === 'den') {
      const score = p.score ?? 0;
      const badge = document.createElement('span');
      badge.className = `score-pill${score < 0 ? ' neg' : score > 0 ? ' pos' : ''}`;
      badge.textContent = `${score} điểm`;
      meta.appendChild(badge);
    } else if (state.variant === 'card') {
      const left = getPlayerRemainingCards(p, balls).length;
      const total = p.cards?.length ?? 0;
      const badge = document.createElement('span');
      badge.className = `score-pill${left <= 1 && total > 0 ? ' hot' : ''}`;
      badge.textContent = `🃏 Còn ${left}/${total} lá`;
      meta.appendChild(badge);
    } else if (state.variant === '8ball') {
      const g = p.group;
      if (!g) {
        const span = document.createElement('span');
        span.className = 'group-badge';
        span.textContent = 'Bàn mở';
        meta.appendChild(span);
      } else {
        const rem = getRemainingGroupBalls(balls, g);
        if (rem.length === 0) {
          const eight = balls.find((b) => b.isEight && !b.pocketed);
          if (eight) meta.appendChild(createMiniBallEl(8, false));
          const span = document.createElement('span');
          span.className = 'group-badge eight';
          span.textContent = 'Bi 8!';
          meta.appendChild(span);
        } else {
          rem.forEach((b) => meta.appendChild(createMiniBallEl(b.id, b.isStripe)));
        }
      }
    } else {
      const span = document.createElement('span');
      span.className = 'group-badge';
      span.textContent = state.variant === '10ball' ? '10-Bi' : '9-Bi';
      meta.appendChild(span);
    }

    info.append(nameRow, meta);

    const timerTrack = document.createElement('div');
    timerTrack.className = 'turn-timer-track';
    const timerBar = document.createElement('div');
    timerBar.className = 'turn-timer-bar';
    timerBar.id = `p${pid}-timer-bar`;
    timerTrack.appendChild(timerBar);

    const chat = document.createElement('div');
    chat.className = `chat-bubble hidden${pid === 2 ? ' right' : ''}`;
    chat.id = `p${pid}-chat-bubble`;

    chip.append(avatar, info, timerTrack, chat);
    playersStrip.appendChild(chip);
  }
}

function showChatBubble(seat: 1 | 2, text: string): void {
  const el = document.getElementById(`p${seat}-chat-bubble`);
  if (!el) return;
  el.textContent = text;
  el.classList.remove('hidden');
  if (chatBubbleTimers[seat]) window.clearTimeout(chatBubbleTimers[seat]!);
  chatBubbleTimers[seat] = window.setTimeout(() => {
    el.classList.add('hidden');
    chatBubbleTimers[seat] = null;
  }, 3200);
}

// ================= Secret Cards Viewer (Đánh Lá Bài) =================

function openCardsModal(): void {
  const st = game.getState();
  if (st.variant !== 'card') return;
  const pid = st.currentPlayer;
  const player = st.players[pid];
  if (!player) return;
  cardsModalTitle.textContent = `🃏 Bài của ${player.name}`;
  cardsModalBody.innerHTML = '';

  const gate = document.createElement('div');
  gate.className = 'cards-gate';
  gate.innerHTML = `
    <p>Hãy chắc chắn chỉ có <strong>${player.name}</strong> nhìn màn hình!</p>
    <button type="button" class="hud-btn primary large">👁 Hiện bài bí mật</button>
  `;
  gate.querySelector('button')!.addEventListener('click', () => {
    renderRevealedCards(player.cards ?? [], game.getBalls(), player.name);
  });
  cardsModalBody.appendChild(gate);
  showModal(cardsModal);
}

function renderRevealedCards(cards: number[], balls: Ball[], name: string): void {
  cardsModalBody.innerHTML = '';
  const pocketedSet = new Set(balls.filter((b) => b.pocketed && !b.isCue).map((b) => b.id));
  const row = document.createElement('div');
  row.className = 'secret-cards-row';

  for (const id of cards) {
    const face = CARD_LABELS[id] ?? { rank: String(id), suit: '●', red: false };
    const cleared = pocketedSet.has(id);
    const tile = document.createElement('div');
    tile.className = `playing-card${face.red ? ' red' : ''}${cleared ? ' cleared' : ''}`;
    tile.innerHTML = `
      <span class="card-corner">${face.rank}${face.suit}</span>
      <span class="card-ball-badge" style="background:${BALL_COLORS[id] ?? '#fff'}">${id}</span>
      <span class="card-status">${cleared ? '✓ ĐÃ ĂN' : 'CÒN TRÊN BÀN'}</span>
    `;
    row.appendChild(tile);
  }

  const foot = document.createElement('div');
  foot.className = 'cards-foot';
  const rem = cards.filter((id) => !pocketedSet.has(id)).length;
  foot.innerHTML = `<small>${name}: còn <strong>${rem}/${cards.length}</strong> lá chưa ăn.</small>`;
  const hideBtn = document.createElement('button');
  hideBtn.type = 'button';
  hideBtn.className = 'hud-btn primary';
  hideBtn.textContent = '🙈 Ẩn bài & Đóng';
  hideBtn.addEventListener('click', () => hideModal(cardsModal));
  foot.appendChild(hideBtn);

  cardsModalBody.append(row, foot);
}

// ================= Game & Network =================

const network = new PoolNetworkClient({
  onStatusChange: (status) => {
    if (status === 'connecting') onlineCountDisplay.textContent = 'Đang kết nối...';
    else if (status === 'disconnected') onlineCountDisplay.textContent = 'Chưa kết nối';
  },
  onMessage: (msg) => handleServerMessage(msg),
});

const game = new PoolGame(canvas, {
  onStateChange: syncHud,
  onPowerChange: (power) => syncPowerBar(power),
  onSpinChange: syncSpinPad,
  onCueTypeChange: syncCueBag,
  onTimerTick: syncTimer,
  onLocalMatchEnd: (won, mode, aiDiff) => {
    if (mode === 'ai') {
      const { coinsEarned } = profileMgr.recordLocalResult(won, mode, aiDiff);
      refreshProfileDisplays();
      lastRewardBanner = won
        ? `🎉 +${coinsEarned} Xu thưởng thắng AI!`
        : `+${coinsEarned} Xu an ủi`;
      gameOverReward.textContent = lastRewardBanner;
      gameOverReward.classList.remove('hidden');
      showToast(won ? 'Chiến thắng!' : 'Kết thúc ván đấu', lastRewardBanner, won ? 'gold' : 'info', 4200);
    } else {
      gameOverReward.classList.add('hidden');
    }
  },
  onOnlineAim: (aimAngle, power, spin, cuePos, cueType) => {
    network.send({ type: 'aim_update', aimAngle, power, spin, cuePos, cueType });
  },
  onOnlinePlaceCue: (pos) => network.send({ type: 'place_cue', pos }),
  onOnlineCallPocket: (pocketId) => network.send({ type: 'call_pocket', pocketId }),
  onOnlineShoot: (aimAngle, power, spin, cuePos, cueType) => {
    network.send({ type: 'shoot', aimAngle, power, spin, cuePos, cueType });
  },
  onOnlineSimDone: () => network.send({ type: 'client_sim_done' }),
});

gameReady = true;
const initProf = profileMgr.getProfile();
buildLobbyCards();
game.setLocalPlayerName(initProf.name);
game.setLocalCueSkin(initProf.equippedCue);
game.setTableTheme(initProf.equippedTable);
game.setTableModel(initProf.equippedTableModel);
buildSettingsTableGrid(initProf.equippedTableModel, false);
refreshProfileDisplays();
game.start();
showLobbyScreen();

// Quick Chat buttons
for (const phrase of QUICK_CHAT_PHRASES) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'quick-chat-btn';
  btn.textContent = phrase;
  btn.addEventListener('click', () => network.send({ type: 'quick_chat', text: phrase }));
  quickChatBar.appendChild(btn);
}

function handleServerMessage(msg: ServerWsMessage): void {
  switch (msg.type) {
    case 'welcome': {
      onlineCountDisplay.textContent = `● Trực tuyến: ${msg.onlineCount}`;
      onlineEloDisplay.textContent = `${msg.profile.elo} ELO`;
      break;
    }
    case 'queue_waiting': {
      btnQuickMatch.classList.add('hidden');
      btnCancelQueue.classList.remove('hidden');
      showFeedback(onlineFeedback, 'Đang tìm đối thủ ngẫu nhiên...');
      showToast('Đang ghép trận', 'Hệ thống đang tìm đối thủ ELO phù hợp...', 'info', 2800);
      break;
    }
    case 'room_created': {
      createdRoomCode.textContent = msg.roomCode;
      roomCodeBox.classList.remove('hidden');
      showFeedback(onlineFeedback, `Phòng ${msg.roomCode} đã sẵn sàng! Gửi mã này cho bạn bè.`);
      showToast(`Đã tạo phòng ${msg.roomCode}`, 'Gửi mã 4 ký tự cho bạn bè để bắt đầu!', 'success', 3800);
      break;
    }
    case 'room_error': {
      showFeedback(onlineFeedback, msg.message, true);
      showToast('Thông báo Online', msg.message, 'foul', 3600);
      break;
    }
    case 'match_start': {
      hideModal(onlineModal);
      hideModal(settingsModal);
      btnQuickMatch.classList.remove('hidden');
      btnCancelQueue.classList.add('hidden');
      roomCodeBox.classList.add('hidden');
      onlineFeedback.classList.add('hidden');
      btnRematchOnline.textContent = 'Tái đấu Online';
      btnRematchOnline.disabled = false;
      game.startOnlineMatch(msg.seat, msg.state, msg.balls, msg.turnDeadline);
      showGameScreen();
      const spec = TABLE_MODELS[msg.state.tableModel] ?? TABLE_MODELS.aplus;
      showToast(
        `Trận đấu bắt đầu! (Phòng ${msg.roomCode})`,
        `${msg.state.players[1].name} vs ${msg.state.players[2].name} • Bàn ${spec.shortName} ${spec.pocketInches}`,
        'gold',
        3600
      );
      break;
    }
    case 'opponent_aim': {
      game.applyOpponentAim(msg.aimAngle, msg.power, msg.spin, msg.cuePos, msg.cueType);
      break;
    }
    case 'cue_placed': {
      game.applyOnlineCuePlaced(msg.pos, msg.state, msg.turnDeadline);
      break;
    }
    case 'pocket_called': {
      game.applyOnlinePocketCalled(msg.pocketId);
      break;
    }
    case 'shot_started': {
      game.applyOnlineShotStarted(msg.shooter, msg.aimAngle, msg.power, msg.spin, msg.cuePos, msg.cueType);
      break;
    }
    case 'turn_state': {
      game.applyOnlineTurnState(msg.state, msg.balls, msg.turnDeadline);
      if (msg.eloResult && msg.state.phase === 'GAME_OVER') {
        applyOnlineGameOverReward(msg.state, msg.eloResult);
      }
      break;
    }
    case 'chat_bubble': {
      showChatBubble(msg.seat, msg.text);
      break;
    }
    case 'rematch_offered': {
      btnRematchOnline.textContent = 'Đối thủ mời tái đấu — Đồng ý!';
      showToast('Lời mời tái đấu', 'Đối thủ muốn chơi thêm 1 ván nữa!', 'gold', 4000);
      break;
    }
  }
}

function applyOnlineGameOverReward(state: GameState, elo: EloResultPayload): void {
  const seat = game.getLocalSeat();
  const won = state.winner === seat;
  const newElo = seat === 1 ? elo.p1Elo : elo.p2Elo;
  const delta = seat === 1 ? elo.p1Delta : elo.p2Delta;
  const { coinsEarned } = profileMgr.applyOnlineElo(newElo, won);
  refreshProfileDisplays();
  const sign = delta >= 0 ? '+' : '';
  const summary = `ELO: ${newElo} (${sign}${delta}) • +${coinsEarned} Xu`;
  gameOverReward.textContent = summary;
  gameOverReward.classList.remove('hidden');
  showToast(won ? 'Thắng trận Online!' : 'Thua trận Online', summary, won ? 'gold' : 'info', 4500);
}

function syncTimer(timeLeft: number | null, currentPlayer: PlayerId): void {
  if (timeLeft === null) {
    timerBadge.classList.add('hidden');
    for (let i = 1; i <= 4; i++) {
      const bar = document.getElementById(`p${i}-timer-bar`);
      if (bar) bar.style.width = '0%';
    }
    return;
  }

  timerBadge.textContent = `${timeLeft}s`;
  timerBadge.classList.remove('hidden');
  timerBadge.classList.toggle('urgent', timeLeft <= 8);

  const pct = clamp((timeLeft / TURN_TIME_SECONDS) * 100, 0, 100);
  for (let i = 1; i <= 4; i++) {
    const bar = document.getElementById(`p${i}-timer-bar`);
    if (bar) bar.style.width = currentPlayer === i ? `${pct}%` : '0%';
  }
}

function syncHud(state: GameState, balls: Ball[]): void {
  const isOnline = state.mode === 'online';
  const vInfo = VARIANT_INFO[state.variant ?? '8ball'] ?? VARIANT_INFO['8ball'];
  variantPill.textContent = vInfo.shortName;
  variantPill.style.borderColor = vInfo.accent;
  variantPill.style.color = vInfo.accent;

  renderPlayersStrip(state, balls);
  statusBannerText.textContent = state.statusText;
  quickChatBar.classList.toggle('hidden', !isOnline);
  btnViewCards.classList.toggle('hidden', state.variant !== 'card');
  btnLeaveOnline.classList.toggle('hidden', !isOnline);
  btnNewGame.classList.toggle('hidden', isOnline);
  btnCallPocket.disabled = isOnline || (state.variant !== '8ball' && state.variant !== '10ball');
  btnCallPocket.setAttribute('aria-pressed', String(state.callPocket8));
  callPocketText.textContent = state.callPocket8
    ? 'Chỉ lỗ Bi chốt: Bật'
    : 'Chỉ lỗ Bi chốt: Tắt';
  buildSettingsTableGrid(state.tableModel ?? 'aplus', isOnline);

  if (controlSidebars.length > 0) {
    const locked =
      state.isAiTurn || (isOnline && state.currentPlayer !== game.getLocalSeat());
    for (const sidebar of controlSidebars) {
      sidebar.classList.toggle('disabled', locked);
    }
    if (
      locked ||
      state.phase === 'SIMULATING' ||
      state.phase === 'STRIKING' ||
      state.phase === 'GAME_OVER'
    ) {
      closeSpinPopover();
    }
  }
  updateSpinCueInfo(
    state.players[state.currentPlayer]?.cueSkin ?? profileMgr.getProfile().equippedCue
  );

  // State-transition toast notifications
  if (state.foulText && state.foulText !== prevFoulText) {
    showToast('Phạm lỗi!', state.foulText.replace(/^Lỗi:\s*/, ''), 'foul', 3600);
  }
  if (
    state.variant === '8ball' &&
    prevTableOpen &&
    !state.tableOpen &&
    state.players[1].group &&
    state.players[2].group
  ) {
    showToast(
      'Đã phân nhóm bi!',
      `${state.players[1].name}: ${getGroupLabel(state.players[1].group)} • ${state.players[2].name}: ${getGroupLabel(state.players[2].group)}`,
      'gold',
      3800
    );
  }
  prevFoulText = state.foulText;
  prevTableOpen = state.tableOpen;

  if (state.foulText) {
    foulBanner.textContent = state.foulText;
    foulBanner.classList.remove('hidden');
  } else {
    foulBanner.classList.add('hidden');
  }

  if (state.phase === 'GAME_OVER' && state.winner) {
    gameOverTitle.textContent = `${state.players[state.winner]?.name ?? 'Người chơi'} chiến thắng!`;
    gameOverReason.textContent = state.winReason;

    if (state.finalStandings && state.finalStandings.length > 0) {
      gameOverStandings.innerHTML = '';
      state.finalStandings.forEach((entry, idx) => {
        const row = document.createElement('div');
        row.className = `standing-row${idx === 0 ? ' top' : ''}`;
        const medal = idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : `${idx + 1}.`;
        const metric =
          state.variant === 'den'
            ? `${entry.score ?? 0} điểm`
            : `Còn ${entry.cardsLeft ?? 0} lá (${(entry.cards ?? []).join(', ')})`;
        row.innerHTML = `<span>${medal} ${entry.name}</span><strong>${metric}</strong>`;
        gameOverStandings.appendChild(row);
      });
      gameOverStandings.classList.remove('hidden');
    } else {
      gameOverStandings.classList.add('hidden');
    }

    btnPlayAgain.classList.toggle('hidden', isOnline);
    btnGameOverLobby.classList.toggle('hidden', isOnline);
    btnRematchOnline.classList.toggle('hidden', !isOnline);
    btnExitGameOver.classList.toggle('hidden', !isOnline);
    if (state.mode === 'pvp') {
      gameOverReward.classList.add('hidden');
    }
    showModal(gameOverModal);
  } else {
    hideModal(gameOverModal);
  }
}

// ================= Backdrop-Locked Spin Popover =================

function openSpinPopover(): void {
  if (game.isOpponentTurn()) return;
  const st = game.getState();
  if (st.phase !== 'AIMING' && st.phase !== 'CHARGING') return;
  updateSpinCueInfo(
    st.players[st.currentPlayer]?.cueSkin ?? profileMgr.getProfile().equippedCue
  );
  spinModalBackdrop.classList.remove('hidden');
  syncInputLock();
}

function closeSpinPopover(): void {
  if (spinModalBackdrop.classList.contains('hidden')) return;
  spinModalBackdrop.classList.add('hidden');
  bigSpinDragging = false;
  syncInputLock();
}

function formatSpinLabel(spin: CueSpin): string {
  const parts: string[] = [];
  if (spin.y > 0.16) parts.push('Cule');
  else if (spin.y < -0.16) parts.push('Trô');
  if (spin.x < -0.16) parts.push('Trái');
  else if (spin.x > 0.16) parts.push('Phải');
  return parts.length === 0 ? 'Tâm bi' : parts.join(' + ');
}

function formatClockPosition(spin: CueSpin): string {
  const mag = Math.hypot(spin.x, spin.y);
  if (mag < 0.14) return '';
  const angleDeg = (Math.atan2(spin.x, spin.y) * 180) / Math.PI;
  const hour = Math.round(((angleDeg + 360) % 360) / 30) || 12;
  return ` (${hour} giờ)`;
}

function syncCueBag(cueType: CueType, snookered: boolean): void {
  btnCuePlay.classList.toggle('active', cueType === 'play');
  btnCueBreak.classList.toggle('active', cueType === 'break');
  btnCueJump.classList.toggle('active', cueType === 'jump');
  btnCueJump.classList.toggle('recommended', snookered);
  updateSpinCueInfo();
}

function updateSpinCueInfo(overrideSkinId?: CueSkinId): void {
  const skinId =
    overrideSkinId ??
    (gameReady ? game.getActiveCueSkin() : profileMgr.getProfile().equippedCue);
  const cueType = gameReady ? game.getCueType() : 'break';
  const typeSpec = CUE_TYPE_SPECS[cueType] ?? CUE_TYPE_SPECS.play;
  const skin = CUE_SKINS[skinId] ?? CUE_SKINS.classic;
  const maxDeg = (skin.maxDeflectionDeg * typeSpec.deflectionMult).toFixed(1);
  const clampNote = typeSpec.maxSpinRadius < 1 ? ' • Giới hạn tâm an toàn' : '';
  spinCueInfo.textContent = `${typeSpec.name} • ${skin.name} • Bạt: ${maxDeg}°${clampNote}`;
  updateSpinPhysicsReadout(currentSpinState, skinId);
}

function updateSpinPhysicsReadout(spin: CueSpin, overrideSkinId?: CueSkinId): void {
  const skinId =
    overrideSkinId ??
    (gameReady ? game.getActiveCueSkin() : profileMgr.getProfile().equippedCue);
  const cueType = gameReady ? game.getCueType() : 'break';
  const label = formatSpinLabel(spin);
  const clock = formatClockPosition(spin);
  spinDirReadout.textContent =
    label === 'Tâm bi' ? 'Tâm bi (Không xoáy)' : `Hướng: ${label}${clock}`;

  if (cueType === 'jump') {
    spinSquirtReadout.className = 'spin-squirt-readout low';
    spinSquirtReadout.textContent = 'Cơ Nhảy: Đưa vòng Điểm đáp qua bi chắn';
    return;
  }

  const squirtRad = computeSquirtAngle(spin.x, 0.65, skinId, cueType);
  const squirtDeg = Math.abs((squirtRad * 180) / Math.PI);
  spinSquirtReadout.className = 'spin-squirt-readout';
  if (Math.abs(spin.x) <= 0.05) {
    spinSquirtReadout.textContent = 'Độ bạt ngang: 0.0° • Ngắm thẳng tâm cơ';
    return;
  }
  const level = squirtDeg >= 1.25 ? 'nhiều' : squirtDeg >= 0.5 ? 'vừa' : 'rất ít';
  spinSquirtReadout.classList.add(squirtDeg >= 1.1 ? 'high' : 'low');
  spinSquirtReadout.textContent =
    spin.x > 0
      ? `Bi bạt Trái ~${squirtDeg.toFixed(1)}° → Trừ phê sang Phải (${level})`
      : `Bi bạt Phải ~${squirtDeg.toFixed(1)}° → Trừ phê sang Trái (${level})`;
}

function isPowerBarHorizontal(): boolean {
  return powerTrack.clientWidth > powerTrack.clientHeight;
}

function syncPowerBar(power: number): void {
  lastPower = power;
  const pct = Math.round(power * 100);
  powerValue.textContent = `${pct}%`;
  powerTrack.setAttribute('aria-valuenow', String(pct));

  if (isPowerBarHorizontal()) {
    powerFill.style.height = '100%';
    powerFill.style.width = `${pct}%`;
    powerThumb.style.top = '3px';
    powerThumb.style.bottom = '3px';
    powerThumb.style.left = `calc(${pct}% - ${pct * 0.16}px)`;
    powerThumb.style.right = 'auto';
  } else {
    powerFill.style.width = '100%';
    powerFill.style.height = `${pct}%`;
    powerThumb.style.left = '3px';
    powerThumb.style.right = '3px';
    powerThumb.style.top = `calc(${pct}% - ${pct * 0.14}px)`;
    powerThumb.style.bottom = 'auto';
  }
}

function syncSpinPad(spin: CueSpin): void {
  currentSpinState = { x: spin.x, y: spin.y };
  const leftPct = 50 + spin.x * 38;
  const topPct = 50 - spin.y * 38;
  spinDot.style.left = `${leftPct}%`;
  spinDot.style.top = `${topPct}%`;
  spinLabel.textContent = formatSpinLabel(spin);
  bigSpinTip.style.left = `${leftPct}%`;
  bigSpinTip.style.top = `${topPct}%`;
  updateSpinPhysicsReadout(spin);
}

// ================= Shop Filtering & Sorting =================

function renderShop(): void {
  const prof = profileMgr.getProfile();
  refreshProfileDisplays();
  shopCuesGrid.innerHTML = '';
  shopModelsGrid.innerHTML = '';
  shopTablesGrid.innerHTML = '';

  const cueIds = (Object.keys(CUE_SKINS) as CueSkinId[]).filter((id) => {
    const owned = prof.unlockedCues.includes(id);
    if (shopFilter === 'owned') return owned;
    if (shopFilter === 'locked') return !owned;
    return true;
  });

  cueIds.sort((a, b) => {
    const sa = CUE_SKINS[a];
    const sb = CUE_SKINS[b];
    if (cueSort === 'price-asc') return sa.price - sb.price;
    if (cueSort === 'low-deflect') return sa.maxDeflectionDeg - sb.maxDeflectionDeg;
    if (cueSort === 'high-spin') return sb.spinEfficiency - sa.spinEfficiency;
    return 0;
  });

  cueIds.forEach((skinId) => {
    const skin = CUE_SKINS[skinId];
    const unlocked = prof.unlockedCues.includes(skinId);
    const equipped = prof.equippedCue === skinId;

    const card = document.createElement('div');
    card.className = `shop-item${equipped ? ' equipped' : ''}`;
    const preview = document.createElement('div');
    preview.className = 'cue-preview-bar';
    preview.style.background = `linear-gradient(90deg, ${skin.tipColor} 0%, ${skin.shaftStops[1]} 42%, ${skin.collarColor} 45%, ${skin.buttStops[0]} 100%)`;

    const head = document.createElement('div');
    head.className = 'shop-item-head';
    head.innerHTML = `<span class="shop-item-name">${skin.name}</span><span>${
      equipped ? '✅ Đang dùng' : unlocked ? 'Đã sở hữu' : `💰 ${skin.price} Xu`
    }</span>`;

    const desc = document.createElement('div');
    desc.className = 'shop-item-desc';
    desc.textContent = skin.desc;

    const stats = document.createElement('div');
    stats.className = 'cue-stats-row';
    const deflectClass =
      skin.maxDeflectionDeg <= 1.2
        ? 'low-deflect'
        : skin.maxDeflectionDeg >= 3.0
          ? 'high-deflect'
          : '';
    stats.innerHTML = `
      <span class="stat-chip ${deflectClass}">Độ bạt: ${skin.deflectionLabel}</span>
      <span class="stat-chip">Bám xoáy: ${Math.round(skin.spinEfficiency * 100)}%</span>
    `;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `hud-btn ${equipped ? '' : 'primary'}`;
    btn.textContent = equipped
      ? 'Đang trang bị'
      : unlocked
        ? 'Trang bị ngay'
        : `Mua (${skin.price} Xu)`;
    btn.disabled = equipped;
    btn.addEventListener('click', () => {
      const res = profileMgr.buyOrEquipCue(skinId);
      if (!res.ok) {
        showFeedback(shopToast, res.reason ?? 'Không thể mua.', true);
        return;
      }
      game.setLocalCueSkin(skinId);
      updateSpinCueInfo(skinId);
      showFeedback(shopToast, `Đã trang bị ${skin.name}!`);
      showToast('Đổi cơ thành công', skin.name, 'success', 2600);
      renderShop();
    });

    card.append(preview, head, desc, stats, btn);
    shopCuesGrid.appendChild(card);
  });

  const modelIds = TABLE_MODEL_ORDER.filter(() => shopFilter !== 'locked');
  modelIds.sort((a, b) => {
    const ma = TABLE_MODELS[a];
    const mb = TABLE_MODELS[b];
    if (modelSort === 'tightest') return ma.pocketInchesNum - mb.pocketInchesNum;
    if (modelSort === 'widest') return mb.pocketInchesNum - ma.pocketInchesNum;
    if (modelSort === 'fastest') return ma.clothFrictionMult - mb.clothFrictionMult;
    return 0;
  });

  modelIds.forEach((modelId) => {
    const spec = TABLE_MODELS[modelId];
    const equipped = prof.equippedTableModel === modelId;
    const isOnlineLocked = gameReady && game.getState().mode === 'online';
    const pct = clamp(Math.round(((spec.pocketInchesNum - 3.7) / 1.3) * 100), 18, 100);

    const card = document.createElement('div');
    card.className = `shop-item${equipped ? ' equipped' : ''}`;
    const preview = document.createElement('div');
    preview.className = 'table-model-preview';
    preview.style.borderColor = spec.plateAccent;
    preview.innerHTML = `
      <span class="model-plate-badge" style="color:${spec.plateAccent};border-color:${spec.plateAccent}">${spec.badgeText}</span>
      <div class="pocket-gauge"><span class="pocket-gauge-fill tier-${spec.difficultyTier}" style="width:${pct}%"></span></div>
      <span class="pocket-size-pill tier-${spec.difficultyTier}">${spec.pocketInches}</span>
    `;
    const head = document.createElement('div');
    head.className = 'shop-item-head';
    head.innerHTML = `<span class="shop-item-name">${spec.name}</span><span>${
      equipped ? '✅ Đang dùng' : 'Miễn phí'
    }</span>`;
    const desc = document.createElement('div');
    desc.className = 'shop-item-desc';
    desc.textContent = spec.desc;
    const stats = document.createElement('div');
    stats.className = 'cue-stats-row';
    stats.innerHTML = `
      <span class="stat-chip tier-chip-${spec.difficultyTier}">${spec.difficultyLabel}</span>
      <span class="stat-chip">Băng: ${Math.round(spec.cushionRestitution * 100)}%</span>
      <span class="stat-chip">Nỉ: ${spec.clothSpeedLabel}</span>
    `;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `hud-btn ${equipped ? '' : 'primary'}`;
    btn.textContent = equipped ? 'Đang sử dụng' : `Chọn bàn ${spec.shortName}`;
    btn.disabled = equipped || isOnlineLocked;
    btn.addEventListener('click', () => applyTableModelSelection(modelId));

    card.append(preview, head, desc, stats, btn);
    shopModelsGrid.appendChild(card);
  });

  const tableIds = (Object.keys(TABLE_THEMES) as TableThemeId[]).filter((id) => {
    const owned = prof.unlockedTables.includes(id);
    if (shopFilter === 'owned') return owned;
    if (shopFilter === 'locked') return !owned;
    return true;
  });
  tableIds.sort((a, b) => {
    const ta = TABLE_THEMES[a];
    const tb = TABLE_THEMES[b];
    if (tableSort === 'price-asc') return ta.price - tb.price;
    if (tableSort === 'price-desc') return tb.price - ta.price;
    return 0;
  });

  tableIds.forEach((themeId) => {
    const theme = TABLE_THEMES[themeId];
    const unlocked = prof.unlockedTables.includes(themeId);
    const equipped = prof.equippedTable === themeId;
    const card = document.createElement('div');
    card.className = `shop-item${equipped ? ' equipped' : ''}`;
    const swatch = document.createElement('div');
    swatch.className = 'table-preview-swatch';
    swatch.style.background = `radial-gradient(circle, ${theme.feltInner}, ${theme.feltOuter})`;
    swatch.style.borderColor = theme.woodStops[0];
    const head = document.createElement('div');
    head.className = 'shop-item-head';
    head.innerHTML = `<span class="shop-item-name">${theme.name}</span><span>${
      equipped ? '✅ Đang dùng' : unlocked ? 'Đã sở hữu' : `💰 ${theme.price} Xu`
    }</span>`;
    const desc = document.createElement('div');
    desc.className = 'shop-item-desc';
    desc.textContent = theme.desc;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `hud-btn ${equipped ? '' : 'primary'}`;
    btn.textContent = equipped
      ? 'Đang sử dụng'
      : unlocked
        ? 'Áp dụng màu bàn'
        : `Mua (${theme.price} Xu)`;
    btn.disabled = equipped;
    btn.addEventListener('click', () => {
      const res = profileMgr.buyOrEquipTable(themeId);
      if (!res.ok) {
        showFeedback(shopToast, res.reason ?? 'Không thể mua.', true);
        return;
      }
      game.setTableTheme(themeId);
      showFeedback(shopToast, `Đã đổi bàn thành ${theme.name}!`);
      showToast('Đổi màu bàn', theme.name, 'success', 2600);
      renderShop();
    });
    card.append(swatch, head, desc, btn);
    shopTablesGrid.appendChild(card);
  });
}

// ================= Leaderboard =================

function getWinRate(entry: LeaderboardEntry): number {
  const total = entry.wins + entry.losses;
  return total > 0 ? Math.round((entry.wins / total) * 100) : 0;
}

function renderLeaderboardRows(): void {
  const latest = profileMgr.getProfile();
  const sorted = [...cachedLeaderboard].sort((a, b) => {
    let diff = 0;
    if (lbSortKey === 'elo') diff = a.elo - b.elo;
    else if (lbSortKey === 'wins') diff = a.wins - b.wins;
    else if (lbSortKey === 'winrate') diff = getWinRate(a) - getWinRate(b);
    else if (lbSortKey === 'streak') diff = a.streak - b.streak;
    if (diff === 0) diff = a.elo - b.elo;
    return lbSortDir === 'desc' ? -diff : diff;
  });

  leaderboardTbody.innerHTML = '';
  sorted.forEach((entry, idx) => {
    const tr = document.createElement('tr');
    if (entry.id === latest.id) tr.className = 'me-row';
    const rankLabel = idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : String(idx + 1);
    const wr = getWinRate(entry);
    tr.innerHTML = `
      <td>${rankLabel}</td>
      <td>${entry.name}${entry.id === latest.id ? ' <small style="color:#fde047">(Bạn)</small>' : ''}</td>
      <td><strong style="font-family:var(--font-mono)">${entry.elo}</strong></td>
      <td>${entry.wins} / ${entry.losses}</td>
      <td><span class="winrate-chip ${wr >= 65 ? 'high' : wr >= 45 ? 'mid' : ''}">${wr}%</span></td>
      <td>${entry.streak > 0 ? `🔥 ${entry.streak}` : '-'}</td>
    `;
    leaderboardTbody.appendChild(tr);
  });
}

async function openLeaderboardModal(): Promise<void> {
  const prof = profileMgr.getProfile();
  profileNameInput.value = prof.name;
  profileStats.textContent = `ELO: ${prof.elo} • Thắng: ${prof.wins} • Thua: ${prof.losses} • Thắng AI: ${prof.aiWins}`;
  leaderboardTbody.innerHTML =
    '<tr><td colspan="6" style="text-align:center;color:#9eb0a9">Đang tải bảng xếp hạng...</td></tr>';
  showModal(leaderboardModal);
  await profileMgr.syncProfileToServer();
  const data = await profileMgr.fetchLeaderboard();
  const latest = profileMgr.getProfile();
  profileStats.textContent = `ELO: ${latest.elo} • Thắng: ${latest.wins} • Thua: ${latest.losses} • Thắng AI: ${latest.aiWins}`;
  if (!data) {
    leaderboardTbody.innerHTML =
      '<tr><td colspan="6" style="text-align:center;color:#fca5a5">Không thể kết nối máy chủ xếp hạng.</td></tr>';
    return;
  }
  cachedLeaderboard = data.leaderboard;
  renderLeaderboardRows();
  if (data.recentMatches.length > 0) {
    recentMatchesWrap.classList.remove('hidden');
    recentMatchesList.innerHTML = '';
    for (const m of data.recentMatches.slice(0, 8)) {
      const li = document.createElement('li');
      li.textContent = `${m.p1Name} vs ${m.p2Name} → ${m.winnerName} thắng (${m.reason})`;
      recentMatchesList.appendChild(li);
    }
  } else {
    recentMatchesWrap.classList.add('hidden');
  }
}

async function openOnlineLobby(): Promise<void> {
  const prof = profileMgr.getProfile();
  onlineNameInput.value = prof.name;
  onlineEloDisplay.textContent = `${prof.elo} ELO`;
  onlineFeedback.classList.add('hidden');
  refreshProfileDisplays();
  showModal(onlineModal);
  try {
    await network.connect(prof);
  } catch {
    showFeedback(onlineFeedback, 'Không thể kết nối WebSocket tới server.', true);
  }
}

// ================= Event Bindings =================

// Lobby header buttons
lobbyBtnOnline.addEventListener('click', () => void openOnlineLobby());
lobbyBtnShop.addEventListener('click', () => {
  shopToast.classList.add('hidden');
  renderShop();
  showModal(shopModal);
});
lobbyBtnTable.addEventListener('click', () => {
  shopToast.classList.add('hidden');
  renderShop();
  showModal(shopModal);
});
lobbyBtnLeaderboard.addEventListener('click', () => void openLeaderboardModal());

// Start variant from setup modal
btnStartVariant.addEventListener('click', () => {
  if (setupVariant === 'den') {
    const scoreMap: Record<number, number> = {};
    for (const row of denDraftRows) {
      if (row.ball >= 1 && row.ball <= denDraftBallCount && row.pts > 0) {
        scoreMap[row.ball] = row.pts;
      }
    }
    if (Object.keys(scoreMap).length === 0) {
      showToast('Chưa có bi tính điểm', 'Hãy thêm ít nhất 1 bi ăn điểm!', 'foul', 2600);
      return;
    }
    const denConfig: DenConfig = {
      playerCount: denDraftPlayerCount,
      ballCount: denDraftBallCount as 9 | 10 | 15,
      scoreMap,
      foulPenalty: denDraftFoulPenalty,
    };
    game.startVariantGame({ variant: 'den', mode: 'pvp', denConfig });
    showGameScreen();
    showToast(
      `Đánh Đền (${denDraftPlayerCount} Người)`,
      Object.entries(scoreMap)
        .map(([b, p]) => `Bi ${b}→${p}đ`)
        .join(' • '),
      'gold',
      3600
    );
    return;
  }

  if (setupVariant === 'card') {
    game.startVariantGame({
      variant: 'card',
      mode: 'pvp',
      cardConfig: {
        playerCount: cardDraftPlayerCount,
        cardsPerPlayer: cardDraftPerPlayer,
      },
    });
    showGameScreen();
    showToast(
      `Đã chia ${cardDraftPerPlayer} lá/người!`,
      'Bấm nút 🃏 Bài ở góc trên phải để xem bài bí mật.',
      'gold',
      3800
    );
    return;
  }

  const isAi = setupOpponent.startsWith('ai-');
  const diff = (isAi ? setupOpponent.replace('ai-', '') : 'medium') as AIDifficulty;
  game.startVariantGame({
    variant: setupVariant,
    mode: isAi ? 'ai' : 'pvp',
    aiDifficulty: diff,
    callPocket: setupVariant === '10ball',
  });
  showGameScreen();
});

// Minimalist topbar buttons
btnBackLobby.addEventListener('click', () => {
  if (game.getState().mode === 'online') {
    network.send({ type: 'leave_room' });
    game.setTableModel(profileMgr.getProfile().equippedTableModel, true);
  }
  showLobbyScreen();
});

btnSettings.addEventListener('click', () => {
  buildSettingsTableGrid(
    game.getState().tableModel ?? profileMgr.getProfile().equippedTableModel,
    game.getState().mode === 'online'
  );
  showModal(settingsModal);
});

btnViewCards.addEventListener('click', () => openCardsModal());

// Unified Settings actions
btnSettingsLobby.addEventListener('click', () => {
  hideModal(settingsModal);
  if (game.getState().mode === 'online') {
    network.send({ type: 'leave_room' });
    game.setTableModel(profileMgr.getProfile().equippedTableModel, true);
  }
  showLobbyScreen();
});

btnOnline.addEventListener('click', () => {
  hideModal(settingsModal);
  void openOnlineLobby();
});
btnShop.addEventListener('click', () => {
  hideModal(settingsModal);
  shopToast.classList.add('hidden');
  renderShop();
  showModal(shopModal);
});
btnLeaderboard.addEventListener('click', () => {
  hideModal(settingsModal);
  void openLeaderboardModal();
});
btnRules.addEventListener('click', () => {
  hideModal(settingsModal);
  showModal(rulesModal);
});

btnNewGame.addEventListener('click', () => {
  hideModal(settingsModal);
  game.resetGame();
  showToast('Ván mới', 'Đã xếp lại bi chuẩn!', 'info', 2200);
});
btnPlayAgain.addEventListener('click', () => game.resetGame());
btnGameOverLobby.addEventListener('click', () => showLobbyScreen());

btnRematchOnline.addEventListener('click', () => {
  network.send({ type: 'rematch' });
  btnRematchOnline.textContent = 'Đã gửi lời mời tái đấu...';
  btnRematchOnline.disabled = true;
});

btnExitGameOver.addEventListener('click', () => {
  network.send({ type: 'leave_room' });
  hideModal(gameOverModal);
  game.setTableModel(profileMgr.getProfile().equippedTableModel, true);
  showLobbyScreen();
});

btnLeaveOnline.addEventListener('click', () => {
  hideModal(settingsModal);
  network.send({ type: 'leave_room' });
  game.setTableModel(profileMgr.getProfile().equippedTableModel, true);
  showLobbyScreen();
});

btnCallPocket.addEventListener('click', () => {
  const next = !game.getCallPocketRule();
  game.setCallPocketRule(next);
  showToast(next ? 'Bật Chỉ lỗ Bi chốt' : 'Tắt Chỉ lỗ Bi chốt', '', next ? 'gold' : 'info', 2200);
});

btnMute.addEventListener('click', () => {
  const muted = game.toggleMute();
  muteText.textContent = muted ? 'Âm thanh: Tắt' : 'Âm thanh: Bật';
  btnMute.setAttribute('aria-pressed', String(muted));
  const dot = btnMute.querySelector('.status-dot');
  if (dot) dot.classList.toggle('on', !muted);
});

// Cross-browser auto-fullscreen support (respects manual exit via Esc or toggle)
interface FullscreenDocument extends Document {
  webkitFullscreenElement?: Element | null;
  webkitFullscreenEnabled?: boolean;
  webkitExitFullscreen?: () => Promise<void> | void;
}
interface FullscreenElement extends HTMLElement {
  webkitRequestFullscreen?: () => Promise<void> | void;
}

const fsDoc = document as FullscreenDocument;
const fsRoot = document.documentElement as FullscreenElement;

function getFullscreenElement(): Element | null {
  return document.fullscreenElement ?? fsDoc.webkitFullscreenElement ?? null;
}

function isFullscreenSupported(): boolean {
  return Boolean(
    (document.fullscreenEnabled || fsDoc.webkitFullscreenEnabled) &&
      (fsRoot.requestFullscreen || fsRoot.webkitRequestFullscreen)
  );
}

let userExitedFullscreen = false;
let wasFullscreen = Boolean(getFullscreenElement());

function requestAutoFullscreen(force = false): void {
  if (!isFullscreenSupported()) return;
  if (getFullscreenElement()) return;
  if (!force && userExitedFullscreen) return;

  try {
    const res = fsRoot.requestFullscreen
      ? fsRoot.requestFullscreen()
      : fsRoot.webkitRequestFullscreen?.();
    if (res && typeof (res as Promise<void>).catch === 'function') {
      (res as Promise<void>).catch(() => {});
    }
  } catch {
    // Ignore policy rejections outside user gestures
  }

  if (window.matchMedia('(pointer: coarse)').matches) {
    const orientation = screen.orientation as ScreenOrientation & {
      lock?: (mode: string) => Promise<void>;
    };
    orientation?.lock?.('landscape')?.catch?.(() => {});
  }
}

function exitAppFullscreen(): void {
  userExitedFullscreen = true;
  try {
    const res = document.exitFullscreen
      ? document.exitFullscreen()
      : fsDoc.webkitExitFullscreen?.();
    if (res && typeof (res as Promise<void>).catch === 'function') {
      (res as Promise<void>).catch(() => {});
    }
  } catch {
    // Ignore exit errors
  }
}

const removeAutoFsGestureListeners = () => {
  window.removeEventListener('pointerdown', onFirstGestureFullscreen, true);
  window.removeEventListener('keydown', onFirstGestureFullscreen, true);
};

const onFirstGestureFullscreen = () => {
  if (userExitedFullscreen || getFullscreenElement()) {
    removeAutoFsGestureListeners();
    return;
  }
  requestAutoFullscreen(false);
  if (getFullscreenElement()) {
    removeAutoFsGestureListeners();
  }
};

const syncFullscreenLabel = () => {
  const isFs = Boolean(getFullscreenElement());
  document.body.classList.toggle('is-fullscreen', isFs);
  btnFullscreen.textContent = isFs ? '✕ Thoát toàn màn hình' : '⛶ Toàn màn hình';
  btnFullscreen.setAttribute('aria-pressed', String(isFs));
  if (wasFullscreen && !isFs) {
    userExitedFullscreen = true;
    removeAutoFsGestureListeners();
  } else if (isFs) {
    removeAutoFsGestureListeners();
  }
  wasFullscreen = isFs;
  window.requestAnimationFrame(() => onViewportResize());
};

if (!isFullscreenSupported()) {
  btnFullscreen.classList.add('hidden');
} else {
  syncFullscreenLabel();
  btnFullscreen.addEventListener('click', () => {
    if (getFullscreenElement()) {
      exitAppFullscreen();
    } else {
      userExitedFullscreen = false;
      requestAutoFullscreen(true);
    }
  });
  document.addEventListener('fullscreenchange', syncFullscreenLabel);
  document.addEventListener('webkitfullscreenchange', syncFullscreenLabel);
  window.addEventListener('pointerdown', onFirstGestureFullscreen, true);
  window.addEventListener('keydown', onFirstGestureFullscreen, true);
}

// Shop filter/sort
shopModal.querySelectorAll<HTMLButtonElement>('[data-shop-filter]').forEach((btn) => {
  btn.addEventListener('click', () => {
    shopFilter = (btn.dataset.shopFilter as ShopFilter) ?? 'all';
    shopModal.querySelectorAll('[data-shop-filter]').forEach((el) => el.classList.toggle('active', el === btn));
    renderShop();
  });
});
shopModal.querySelectorAll<HTMLButtonElement>('[data-cue-sort]').forEach((btn) => {
  btn.addEventListener('click', () => {
    cueSort = (btn.dataset.cueSort as CueSortKey) ?? 'default';
    shopModal.querySelectorAll('[data-cue-sort]').forEach((el) => el.classList.toggle('active', el === btn));
    renderShop();
  });
});
shopModal.querySelectorAll<HTMLButtonElement>('[data-model-sort]').forEach((btn) => {
  btn.addEventListener('click', () => {
    modelSort = (btn.dataset.modelSort as ModelSortKey) ?? 'default';
    shopModal.querySelectorAll('[data-model-sort]').forEach((el) => el.classList.toggle('active', el === btn));
    renderShop();
  });
});
shopModal.querySelectorAll<HTMLButtonElement>('[data-table-sort]').forEach((btn) => {
  btn.addEventListener('click', () => {
    tableSort = (btn.dataset.tableSort as TableSortKey) ?? 'default';
    shopModal.querySelectorAll('[data-table-sort]').forEach((el) => el.classList.toggle('active', el === btn));
    renderShop();
  });
});

// Leaderboard sort
leaderboardModal.querySelectorAll<HTMLElement>('[data-lb-sort]').forEach((el) => {
  el.addEventListener('click', () => {
    const key = el.dataset.lbSort as LbSortKey;
    if (lbSortKey === key) lbSortDir = lbSortDir === 'desc' ? 'asc' : 'desc';
    else {
      lbSortKey = key;
      lbSortDir = 'desc';
    }
    renderLeaderboardRows();
  });
});

// Generic modal close
document.querySelectorAll<HTMLButtonElement>('[data-close]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const el = btn.dataset.close ? document.getElementById(btn.dataset.close) : null;
    if (el) hideModal(el);
  });
});
for (const modal of [
  variantSetupModal,
  settingsModal,
  cardsModal,
  onlineModal,
  shopModal,
  leaderboardModal,
  rulesModal,
]) {
  modal.addEventListener('click', (e) => {
    if (e.target === modal) hideModal(modal);
  });
}

// Online lobby actions
onlineNameInput.addEventListener('change', () => {
  const updated = profileMgr.setName(onlineNameInput.value);
  game.setLocalPlayerName(updated.name);
  refreshProfileDisplays();
  network.send({
    type: 'hello',
    playerId: updated.id,
    name: updated.name,
    cueSkin: updated.equippedCue,
    tableModel: updated.equippedTableModel,
  });
});
btnSaveName.addEventListener('click', async () => {
  const updated = profileMgr.setName(profileNameInput.value);
  game.setLocalPlayerName(updated.name);
  refreshProfileDisplays();
  await profileMgr.syncProfileToServer();
  showToast('Đã lưu tên cơ thủ', updated.name, 'success', 2400);
  void openLeaderboardModal();
});
btnQuickMatch.addEventListener('click', async () => {
  const updated = profileMgr.setName(onlineNameInput.value);
  game.setLocalPlayerName(updated.name);
  try {
    await network.connect(updated);
    network.send({ type: 'quick_match' });
  } catch {
    showFeedback(onlineFeedback, 'Chưa kết nối được máy chủ Online.', true);
  }
});
btnCancelQueue.addEventListener('click', () => {
  network.send({ type: 'cancel_queue' });
  btnQuickMatch.classList.remove('hidden');
  btnCancelQueue.classList.add('hidden');
  onlineFeedback.classList.add('hidden');
});
btnCreateRoom.addEventListener('click', async () => {
  const updated = profileMgr.setName(onlineNameInput.value);
  game.setLocalPlayerName(updated.name);
  try {
    await network.connect(updated);
    network.send({ type: 'create_room', tableModel: updated.equippedTableModel });
  } catch {
    showFeedback(onlineFeedback, 'Chưa kết nối được máy chủ Online.', true);
  }
});
btnCopyRoom.addEventListener('click', () => {
  const code = createdRoomCode.textContent?.trim() ?? '';
  if (code && navigator.clipboard) {
    void navigator.clipboard.writeText(code);
    btnCopyRoom.textContent = 'Đã chép!';
    window.setTimeout(() => (btnCopyRoom.textContent = 'Sao chép'), 1500);
  }
});
btnJoinRoom.addEventListener('click', async () => {
  const code = joinRoomInput.value.trim().toUpperCase();
  if (code.length < 4) {
    showFeedback(onlineFeedback, 'Vui lòng nhập đủ mã phòng 4 ký tự.', true);
    return;
  }
  const updated = profileMgr.setName(onlineNameInput.value);
  game.setLocalPlayerName(updated.name);
  try {
    await network.connect(updated);
    network.send({ type: 'join_room', roomCode: code });
  } catch {
    showFeedback(onlineFeedback, 'Chưa kết nối được máy chủ Online.', true);
  }
});

// 3-Cue Bag
btnCuePlay.addEventListener('click', () => game.setCueType('play'));
btnCueBreak.addEventListener('click', () => game.setCueType('break'));
btnCueJump.addEventListener('click', () => game.setCueType('jump'));

// Spin Pad & Backdrop-Locked Spin Popover
spinBall.addEventListener('click', () => openSpinPopover());
spinBall.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    openSpinPopover();
  }
});
btnOpenSpin.addEventListener('click', () => {
  if (spinModalBackdrop.classList.contains('hidden')) openSpinPopover();
  else closeSpinPopover();
});
btnCloseSpinPopover.addEventListener('click', () => closeSpinPopover());
btnDoneSpin.addEventListener('click', () => closeSpinPopover());

// Lock ALL background touches/clicks/scrolls while spin popover is open
// Only dismiss on full click/tap on the backdrop (never leak drag-move onto canvas below)
let backdropPressTarget: EventTarget | null = null;
spinModalBackdrop.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  e.stopPropagation();
  backdropPressTarget = e.target;
});
spinModalBackdrop.addEventListener('pointermove', (e) => {
  e.preventDefault();
  e.stopPropagation();
});
spinModalBackdrop.addEventListener('pointerup', (e) => {
  e.preventDefault();
  e.stopPropagation();
  if (backdropPressTarget === spinModalBackdrop && e.target === spinModalBackdrop) {
    closeSpinPopover();
  }
  backdropPressTarget = null;
});
spinModalBackdrop.addEventListener('pointercancel', (e) => {
  e.stopPropagation();
  backdropPressTarget = null;
});
spinModalBackdrop.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    e.stopPropagation();
  },
  { passive: false }
);
spinPopover.addEventListener('pointerdown', (e) => {
  e.stopPropagation();
  backdropPressTarget = null;
});

let bigSpinDragging = false;
function updateBigSpinFromPointer(e: PointerEvent): void {
  const rect = bigSpinBall.getBoundingClientRect();
  const cx = rect.left + rect.width * 0.5;
  const cy = rect.top + rect.height * 0.5;
  const maxR = rect.width * 0.39;
  game.setSpin({ x: (e.clientX - cx) / maxR, y: -(e.clientY - cy) / maxR });
}
bigSpinBall.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 && e.pointerType !== 'touch') return;
  bigSpinDragging = true;
  bigSpinBall.setPointerCapture(e.pointerId);
  updateBigSpinFromPointer(e);
});
bigSpinBall.addEventListener('pointermove', (e) => {
  if (!bigSpinDragging) return;
  updateBigSpinFromPointer(e);
});
bigSpinBall.addEventListener('pointerup', () => (bigSpinDragging = false));
bigSpinBall.addEventListener('pointercancel', () => (bigSpinDragging = false));

btnResetSpin.addEventListener('click', () => game.resetSpin());
btnBigResetSpin.addEventListener('click', () => game.resetSpin());

// Keyboard shortcuts
const onGlobalKeyDown = (e: KeyboardEvent) => {
  if (
    document.activeElement &&
    ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)
  ) {
    return;
  }
  const key = e.key.toLowerCase();
  if (key === 'e' || key === 's') {
    if (gameScreen.classList.contains('hidden')) return;
    if (spinModalBackdrop.classList.contains('hidden')) openSpinPopover();
    else closeSpinPopover();
  } else if (e.key === 'Escape') {
    closeSpinPopover();
    hideModal(settingsModal);
    hideModal(variantSetupModal);
    hideModal(cardsModal);
  }
};
window.addEventListener('keydown', onGlobalKeyDown);

// Power Bar
let barDragging = false;
function computeBarPower(e: PointerEvent): number {
  const rect = powerTrack.getBoundingClientRect();
  if (isPowerBarHorizontal()) return clamp((e.clientX - rect.left) / rect.width, 0, 1);
  return clamp((e.clientY - rect.top) / rect.height, 0, 1);
}
powerTrack.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 && e.pointerType !== 'touch') return;
  closeSpinPopover();
  barDragging = true;
  powerTrack.setPointerCapture(e.pointerId);
  game.beginBarCharge(computeBarPower(e));
});
powerTrack.addEventListener('pointermove', (e) => {
  if (!barDragging) return;
  game.updateBarCharge(computeBarPower(e));
});
const endBarDrag = () => {
  if (!barDragging) return;
  barDragging = false;
  game.releaseBarCharge();
};
powerTrack.addEventListener('pointerup', endBarDrag);
powerTrack.addEventListener('pointercancel', () => {
  barDragging = false;
  game.cancelCharge();
});

// Fine aim scrub slider (supports vertical dial layout with horizontal fallback)
let aimDragging = false;
let aimLastPos = 0;
let aimTotalDelta = 0;
let aimAccumRad = 0;
let aimTickOffset = 0;
let aimDeltaFadeTimer: number | null = null;

function isFineAimVertical(): boolean {
  return fineAimSlider.clientHeight >= fineAimSlider.clientWidth;
}

function resetFineAimThumb(): void {
  fineAimThumb.style.transform = isFineAimVertical() ? 'translateY(-50%)' : 'translateX(-50%)';
}

function applyFineAimTicks(): void {
  if (isFineAimVertical()) {
    fineAimTicks.style.backgroundPosition = `0 ${aimTickOffset.toFixed(1)}px`;
  } else {
    fineAimTicks.style.backgroundPosition = `${aimTickOffset.toFixed(1)}px 0`;
  }
}

function setAimDeltaReadout(rad: number, active: boolean): void {
  const deg = (rad * 180) / Math.PI;
  fineAimDelta.textContent = `${deg > 0.05 ? '+' : ''}${deg.toFixed(1)}°`;
  fineAimDelta.classList.toggle('active', active);
  fineAimSlider.setAttribute('aria-valuenow', String(Math.round(deg)));
}
function scheduleAimDeltaReset(): void {
  if (aimDeltaFadeTimer !== null) window.clearTimeout(aimDeltaFadeTimer);
  aimDeltaFadeTimer = window.setTimeout(() => {
    aimAccumRad = 0;
    setAimDeltaReadout(0, false);
    aimDeltaFadeTimer = null;
  }, 700);
}
function nudgeFineAim(deltaRad: number, tickPx: number): void {
  if (aimDeltaFadeTimer !== null) window.clearTimeout(aimDeltaFadeTimer);
  game.adjustAimAngle(deltaRad);
  aimAccumRad += deltaRad;
  aimTickOffset = (aimTickOffset + tickPx) % 700;
  applyFineAimTicks();
  setAimDeltaReadout(aimAccumRad, true);
  scheduleAimDeltaReset();
}

fineAimSlider.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 && e.pointerType !== 'touch') return;
  closeSpinPopover();
  if (aimDeltaFadeTimer !== null) window.clearTimeout(aimDeltaFadeTimer);
  aimDragging = true;
  aimLastPos = isFineAimVertical() ? e.clientY : e.clientX;
  aimTotalDelta = 0;
  aimAccumRad = 0;
  fineAimSlider.classList.add('dragging');
  setAimDeltaReadout(0, true);
  fineAimSlider.setPointerCapture(e.pointerId);
});
fineAimSlider.addEventListener('pointermove', (e) => {
  if (!aimDragging) return;
  const vertical = isFineAimVertical();
  const currentPos = vertical ? e.clientY : e.clientX;
  const delta = currentPos - aimLastPos;
  aimLastPos = currentPos;
  aimTotalDelta += delta;
  const deltaRad = delta * (e.shiftKey ? 0.0008 : 0.0026);
  game.adjustAimAngle(deltaRad);
  aimAccumRad += deltaRad;
  aimTickOffset = (aimTickOffset + delta) % 700;
  applyFineAimTicks();
  if (vertical) {
    const maxShift = Math.max(14, fineAimSlider.clientHeight * 0.5 - 14);
    fineAimThumb.style.transform = `translateY(calc(-50% + ${clamp(aimTotalDelta, -maxShift, maxShift).toFixed(1)}px))`;
  } else {
    const maxShift = Math.max(12, fineAimSlider.clientWidth * 0.5 - 12);
    fineAimThumb.style.transform = `translateX(calc(-50% + ${clamp(aimTotalDelta, -maxShift, maxShift).toFixed(1)}px))`;
  }
  setAimDeltaReadout(aimAccumRad, true);
});
const endFineAimDrag = (e: PointerEvent, allowTapNudge: boolean) => {
  if (!aimDragging) return;
  if (allowTapNudge && Math.abs(aimTotalDelta) < 3) {
    const rect = fineAimSlider.getBoundingClientRect();
    const vertical = isFineAimVertical();
    const side = vertical
      ? e.clientY < rect.top + rect.height * 0.5 ? -1 : 1
      : e.clientX < rect.left + rect.width * 0.5 ? -1 : 1;
    nudgeFineAim(side * 0.003, side * 4);
  }
  aimDragging = false;
  fineAimSlider.classList.remove('dragging');
  resetFineAimThumb();
  scheduleAimDeltaReset();
};
fineAimSlider.addEventListener('pointerup', (e) => endFineAimDrag(e, true));
fineAimSlider.addEventListener('pointercancel', (e) => endFineAimDrag(e, false));
fineAimSlider.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    const dir = Math.sign(e.deltaY);
    if (dir !== 0) nudgeFineAim(dir * (e.shiftKey ? 0.0008 : 0.0025), dir * 4);
  },
  { passive: false }
);
fineAimSlider.addEventListener('keydown', (e) => {
  if (
    e.key === 'ArrowUp' ||
    e.key === 'ArrowDown' ||
    e.key === 'ArrowLeft' ||
    e.key === 'ArrowRight'
  ) {
    e.preventDefault();
    e.stopPropagation();
    const dir = e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 1;
    nudgeFineAim(dir * (e.shiftKey ? 0.001 : 0.003), dir * 5);
  }
});

const onViewportResize = () => {
  syncPowerBar(lastPower);
  if (!aimDragging) {
    resetFineAimThumb();
    applyFineAimTicks();
  }
};
window.addEventListener('resize', onViewportResize);
window.addEventListener('orientationchange', onViewportResize);

// Clean teardown across Vite HMR reloads
const cleanupApp = () => {
  if (aimDeltaFadeTimer !== null) window.clearTimeout(aimDeltaFadeTimer);
  game.destroy();
  network.disconnect();
  document.removeEventListener('fullscreenchange', syncFullscreenLabel);
  document.removeEventListener('webkitfullscreenchange', syncFullscreenLabel);
  removeAutoFsGestureListeners();
  window.removeEventListener('resize', onViewportResize);
  window.removeEventListener('orientationchange', onViewportResize);
  window.removeEventListener('keydown', onGlobalKeyDown);
};
winRef.__billiardCleanup = cleanupApp;

const hot = (import.meta as unknown as { hot?: { dispose(cb: () => void): void } }).hot;
if (hot) hot.dispose(() => cleanupApp());
