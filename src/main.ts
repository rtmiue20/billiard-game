import './style.css';
import {
  BALL_COLORS,
  CUE_SKINS,
  CUE_TYPE_SPECS,
  QUICK_CHAT_PHRASES,
  TABLE_MODEL_ORDER,
  TABLE_MODELS,
  TABLE_THEMES,
  TURN_TIME_SECONDS,
} from './constants';
import { PoolGame } from './game';
import { clamp } from './math';
import { PoolNetworkClient } from './network';
import { computeSquirtAngle } from './physics';
import { ProfileManager } from './profile';
import { getGroupLabel, getRemainingGroupBalls } from './rules';
import type {
  AIDifficulty,
  Ball,
  BallGroup,
  CueSkinId,
  CueSpin,
  CueType,
  EloResultPayload,
  GameState,
  LeaderboardEntry,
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

// Core HUD elements
const toastContainer = requireEl<HTMLDivElement>('toast-container');
const canvas = requireEl<HTMLCanvasElement>('pool-canvas');
const p1Card = requireEl<HTMLDivElement>('player-1-card');
const p2Card = requireEl<HTMLDivElement>('player-2-card');
const p1Avatar = requireEl<HTMLDivElement>('p1-avatar');
const p2Avatar = requireEl<HTMLDivElement>('p2-avatar');
const p1NameEl = requireEl<HTMLSpanElement>('p1-name');
const p2NameEl = requireEl<HTMLSpanElement>('p2-name');
const p1EloEl = requireEl<HTMLSpanElement>('p1-elo');
const p2EloEl = requireEl<HTMLSpanElement>('p2-elo');
const p1GroupEl = requireEl<HTMLSpanElement>('p1-group');
const p2GroupEl = requireEl<HTMLSpanElement>('p2-group');
const p1BallsEl = requireEl<HTMLDivElement>('p1-balls');
const p2BallsEl = requireEl<HTMLDivElement>('p2-balls');
const p1TimerBar = requireEl<HTMLDivElement>('p1-timer-bar');
const p2TimerBar = requireEl<HTMLDivElement>('p2-timer-bar');
const p1ChatBubble = requireEl<HTMLDivElement>('p1-chat-bubble');
const p2ChatBubble = requireEl<HTMLDivElement>('p2-chat-bubble');

const statusBannerText = requireEl<HTMLSpanElement>('status-banner-text');
const foulBanner = requireEl<HTMLDivElement>('foul-banner');
const timerBadge = requireEl<HTMLSpanElement>('timer-badge');
const coinBadge = requireEl<HTMLSpanElement>('coin-badge');

const selectMode = requireEl<HTMLSelectElement>('select-mode');
const modeDropdown = requireEl<HTMLDivElement>('mode-dropdown');
const btnModeTrigger = requireEl<HTMLButtonElement>('btn-mode-trigger');
const modeTriggerIcon = requireEl<HTMLSpanElement>('mode-trigger-icon');
const modeTriggerLabel = requireEl<HTMLSpanElement>('mode-trigger-label');
const modeMenu = requireEl<HTMLDivElement>('mode-menu');

const btnOnline = requireEl<HTMLButtonElement>('btn-online');
const btnShop = requireEl<HTMLButtonElement>('btn-shop');
const btnLeaderboard = requireEl<HTMLButtonElement>('btn-leaderboard');
const btnNewGame = requireEl<HTMLButtonElement>('btn-new-game');
const btnCallPocket = requireEl<HTMLButtonElement>('btn-call-pocket');
const callPocketText = requireEl<HTMLSpanElement>('call-pocket-text');
const tableModelDropdown = requireEl<HTMLDivElement>('table-model-dropdown');
const btnTableModelTrigger = requireEl<HTMLButtonElement>('btn-table-model-trigger');
const tableModelTriggerLabel = requireEl<HTMLElement>('table-model-trigger-label');
const tableModelMenu = requireEl<HTMLDivElement>('table-model-menu');
const onlineRoomTableHint = requireEl<HTMLDivElement>('online-room-table-hint');
const btnMute = requireEl<HTMLButtonElement>('btn-mute');
const muteText = requireEl<HTMLSpanElement>('mute-text');
const btnRules = requireEl<HTMLButtonElement>('btn-rules');
const btnFullscreen = requireEl<HTMLButtonElement>('btn-fullscreen');
const btnLeaveOnline = requireEl<HTMLButtonElement>('btn-leave-online');
const quickChatBar = requireEl<HTMLDivElement>('quick-chat-bar');

// Sidebar elements
const controlSidebar = document.querySelector<HTMLElement>('.control-sidebar');
const btnCuePlay = requireEl<HTMLButtonElement>('btn-cue-play');
const btnCueBreak = requireEl<HTMLButtonElement>('btn-cue-break');
const btnCueJump = requireEl<HTMLButtonElement>('btn-cue-jump');
const spinBall = requireEl<HTMLDivElement>('spin-ball');
const spinDot = requireEl<HTMLDivElement>('spin-dot');
const spinLabel = requireEl<HTMLDivElement>('spin-label');
const btnOpenSpin = requireEl<HTMLButtonElement>('btn-open-spin');
const btnResetSpin = requireEl<HTMLButtonElement>('btn-reset-spin');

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

// Modals
const onlineModal = requireEl<HTMLDivElement>('online-modal');
const shopModal = requireEl<HTMLDivElement>('shop-modal');
const leaderboardModal = requireEl<HTMLDivElement>('leaderboard-modal');
const rulesModal = requireEl<HTMLDivElement>('rules-modal');
const gameOverModal = requireEl<HTMLDivElement>('gameover-modal');

// Online modal controls
const onlineNameInput = requireEl<HTMLInputElement>('online-name-input');
const onlineEloDisplay = requireEl<HTMLSpanElement>('online-elo-display');
const onlineCountDisplay = requireEl<HTMLSpanElement>('online-count-display');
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
const gameOverReward = requireEl<HTMLDivElement>('gameover-reward');
const btnPlayAgain = requireEl<HTMLButtonElement>('btn-play-again');
const btnRematchOnline = requireEl<HTMLButtonElement>('btn-rematch-online');
const btnExitGameOver = requireEl<HTMLButtonElement>('btn-exit-gameover');

// App UI state
let gameReady = false;
let currentSpinState: CueSpin = { x: 0, y: 0 };
let lastPower = 0;
let prevFoulText: string | null = null;
let prevTableOpen = true;
let lastRewardBanner = '';
let chatBubbleTimers: Record<1 | 2, number | null> = { 1: null, 2: null };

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

// ================= Helpers =================

function showModal(modal: HTMLElement): void {
  modal.classList.remove('hidden');
}

function hideModal(modal: HTMLElement): void {
  modal.classList.add('hidden');
}

function showFeedback(el: HTMLElement, text: string, isError = false): void {
  el.textContent = text;
  el.classList.toggle('error', isError);
  el.classList.remove('hidden');
}

function refreshCoinBadges(): void {
  const coins = profileMgr.getProfile().coins;
  coinBadge.textContent = String(coins);
  shopCoinsEl.textContent = String(coins);
}

function syncModeDropdownUI(value: string): void {
  selectMode.value = value;
  const options = modeMenu.querySelectorAll<HTMLButtonElement>('.mode-option');
  options.forEach((opt) => {
    const active = opt.dataset.value === value;
    opt.classList.toggle('active', active);
    if (active) {
      modeTriggerIcon.textContent = opt.dataset.icon ?? '👥';
      const strong = opt.querySelector('strong');
      modeTriggerLabel.textContent = strong?.textContent ?? value;
    }
  });
}

function closeModeMenu(): void {
  modeDropdown.classList.remove('open');
  modeMenu.classList.add('hidden');
  btnModeTrigger.setAttribute('aria-expanded', 'false');
}

function closeTableModelMenu(): void {
  tableModelDropdown.classList.remove('open');
  tableModelMenu.classList.add('hidden');
  btnTableModelTrigger.setAttribute('aria-expanded', 'false');
}

function buildTableModelMenu(): void {
  tableModelMenu.innerHTML = '';
  for (const modelId of TABLE_MODEL_ORDER) {
    const spec = TABLE_MODELS[modelId];
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'mode-option table-model-option';
    btn.dataset.model = modelId;
    btn.setAttribute('role', 'option');
    btn.innerHTML = `
      <span class="opt-ico model-dot" style="--plate-accent:${spec.plateAccent}">🎱</span>
      <span class="opt-text">
        <strong>${spec.name}</strong>
        <small>${spec.difficultyLabel} • Nỉ ${spec.clothSpeedLabel}</small>
      </span>
      <span class="pocket-size-pill tier-${spec.difficultyTier}">${spec.pocketInches}</span>
      <span class="opt-check">✓</span>
    `;
    btn.addEventListener('click', () => {
      closeTableModelMenu();
      applyTableModelSelection(modelId);
    });
    tableModelMenu.appendChild(btn);
  }
}

function syncTableModelUI(activeModelId: TableModelId, lockedOnline = false): void {
  const spec = TABLE_MODELS[activeModelId] ?? TABLE_MODELS.aplus;
  tableModelTriggerLabel.textContent = `${spec.shortName} ${spec.pocketInches}`;
  btnTableModelTrigger.disabled = lockedOnline;
  btnTableModelTrigger.title = lockedOnline
    ? `Trận Online sử dụng bàn ${spec.name} (${spec.pocketInches}) của chủ phòng`
    : 'Chọn hãng bàn thi đấu (kích cỡ lỗ & tốc độ nỉ)';

  const savedSpec =
    TABLE_MODELS[profileMgr.getProfile().equippedTableModel] ?? TABLE_MODELS.aplus;
  onlineRoomTableHint.innerHTML = `Bàn thi đấu của bạn: <strong>${savedSpec.name} (${savedSpec.pocketInches})</strong>`;

  tableModelMenu
    .querySelectorAll<HTMLButtonElement>('.table-model-option')
    .forEach((opt) => {
      opt.classList.toggle('active', opt.dataset.model === activeModelId);
    });
}

function applyTableModelSelection(modelId: TableModelId): void {
  if (game.getState().mode === 'online') {
    showToast(
      'Đang trong trận Online',
      'Không thể đổi loại bàn giữa trận Online. Hãy đổi khi ở sảnh hoặc Offline!',
      'info',
      3000
    );
    return;
  }
  const spec = TABLE_MODELS[modelId];
  if (!spec) return;
  profileMgr.equipTableModel(modelId);
  game.setTableModel(modelId);
  syncTableModelUI(modelId, false);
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
    3200
  );
  if (!shopModal.classList.contains('hidden')) {
    showFeedback(shopToast, `Đã áp dụng bàn ${spec.name} (${spec.pocketInches})!`);
    renderShop();
  }
}

function renderMiniBalls(
  container: HTMLDivElement,
  group: BallGroup | null,
  balls: Ball[]
): void {
  container.innerHTML = '';
  if (!group) {
    const span = document.createElement('span');
    span.className = 'rack-placeholder';
    span.textContent = 'Chưa phân nhóm';
    container.appendChild(span);
    return;
  }
  const remaining = getRemainingGroupBalls(balls, group);
  if (remaining.length === 0) {
    const eight = balls.find((b) => b.isEight);
    if (eight && !eight.pocketed) {
      container.appendChild(createMiniBallEl(8, false));
    }
    return;
  }
  for (const ball of remaining) {
    container.appendChild(createMiniBallEl(ball.id, ball.isStripe));
  }
}

function createMiniBallEl(id: number, isStripe: boolean): HTMLDivElement {
  const el = document.createElement('div');
  el.className = `mini-ball${isStripe ? ' stripe' : ''}`;
  const color = BALL_COLORS[id] ?? '#ffffff';
  if (isStripe) {
    el.style.setProperty('--stripe-color', color);
  } else {
    el.style.backgroundColor = color;
  }
  const num = document.createElement('span');
  num.className = 'mini-ball-num';
  num.textContent = String(id);
  el.appendChild(num);
  return el;
}

function updateGroupBadge(
  badge: HTMLSpanElement,
  group: BallGroup | null,
  balls: Ball[]
): void {
  badge.className = 'group-badge';
  if (!group) {
    badge.textContent = getGroupLabel(null);
    return;
  }
  const remaining = getRemainingGroupBalls(balls, group).length;
  if (remaining === 0) {
    badge.classList.add('eight');
    badge.textContent = 'Đánh bi số 8!';
  } else {
    badge.classList.add(group);
    badge.textContent = getGroupLabel(group);
  }
}

function formatSpinLabel(spin: CueSpin): string {
  const parts: string[] = [];
  if (spin.y > 0.16) parts.push('Cule');
  else if (spin.y < -0.16) parts.push('Trô');
  if (spin.x < -0.16) parts.push('Trái');
  else if (spin.x > 0.16) parts.push('Phải');
  return parts.length === 0 ? 'Tâm bi' : parts.join(' + ');
}

function getInitials(name: string, fallback: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length === 0 || !parts[0]) return fallback;
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function showChatBubble(seat: 1 | 2, text: string): void {
  const el = seat === 1 ? p1ChatBubble : p2ChatBubble;
  el.textContent = text;
  el.classList.remove('hidden');
  if (chatBubbleTimers[seat] !== null) {
    window.clearTimeout(chatBubbleTimers[seat]!);
  }
  chatBubbleTimers[seat] = window.setTimeout(() => {
    el.classList.add('hidden');
    chatBubbleTimers[seat] = null;
  }, 3200);
}

// ================= Game & Network =================

const network = new PoolNetworkClient({
  onStatusChange: (status) => {
    if (status === 'connecting') {
      onlineCountDisplay.textContent = 'Đang kết nối...';
    } else if (status === 'disconnected') {
      onlineCountDisplay.textContent = 'Chưa kết nối';
    }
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
      refreshCoinBadges();
      lastRewardBanner = won
        ? `🎉 +${coinsEarned} Xu thưởng thắng AI!`
        : `+${coinsEarned} Xu an ủi`;
      gameOverReward.textContent = lastRewardBanner;
      gameOverReward.classList.remove('hidden');
      showToast(
        won ? 'Chiến thắng!' : 'Kết thúc ván đấu',
        lastRewardBanner,
        won ? 'gold' : 'info',
        4200
      );
    } else {
      gameOverReward.classList.add('hidden');
    }
  },
  onOnlineAim: (aimAngle, power, spin, cuePos, cueType) => {
    network.send({ type: 'aim_update', aimAngle, power, spin, cuePos, cueType });
  },
  onOnlinePlaceCue: (pos) => {
    network.send({ type: 'place_cue', pos });
  },
  onOnlineCallPocket: (pocketId) => {
    network.send({ type: 'call_pocket', pocketId });
  },
  onOnlineShoot: (aimAngle, power, spin, cuePos, cueType) => {
    network.send({ type: 'shoot', aimAngle, power, spin, cuePos, cueType });
  },
  onOnlineSimDone: () => {
    network.send({ type: 'client_sim_done' });
  },
});

gameReady = true;
const initProf = profileMgr.getProfile();
buildTableModelMenu();
game.setLocalPlayerName(initProf.name);
game.setLocalCueSkin(initProf.equippedCue);
game.setTableTheme(initProf.equippedTable);
game.setTableModel(initProf.equippedTableModel);
syncTableModelUI(initProf.equippedTableModel, false);
refreshCoinBadges();
game.start();

// Quick Chat buttons
for (const phrase of QUICK_CHAT_PHRASES) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'quick-chat-btn';
  btn.textContent = phrase;
  btn.addEventListener('click', () => {
    network.send({ type: 'quick_chat', text: phrase });
  });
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
      showFeedback(
        onlineFeedback,
        `Phòng ${msg.roomCode} đã sẵn sàng! Gửi mã này cho bạn bè (hoặc mở thêm tab mới để vào).`
      );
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
      btnQuickMatch.classList.remove('hidden');
      btnCancelQueue.classList.add('hidden');
      roomCodeBox.classList.add('hidden');
      onlineFeedback.classList.add('hidden');
      syncModeDropdownUI('online');
      btnRematchOnline.textContent = 'Tái đấu Online';
      btnRematchOnline.disabled = false;
      game.startOnlineMatch(msg.seat, msg.state, msg.balls, msg.turnDeadline);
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
      game.applyOnlineShotStarted(
        msg.shooter,
        msg.aimAngle,
        msg.power,
        msg.spin,
        msg.cuePos,
        msg.cueType
      );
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
  refreshCoinBadges();
  const sign = delta >= 0 ? '+' : '';
  const summary = `ELO: ${newElo} (${sign}${delta}) • +${coinsEarned} Xu`;
  gameOverReward.textContent = summary;
  gameOverReward.classList.remove('hidden');
  showToast(won ? 'Thắng trận Online!' : 'Thua trận Online', summary, won ? 'gold' : 'info', 4500);
}

function syncTimer(timeLeft: number | null, currentPlayer: 1 | 2): void {
  if (timeLeft === null) {
    timerBadge.classList.add('hidden');
    p1TimerBar.style.width = '0%';
    p2TimerBar.style.width = '0%';
    return;
  }

  timerBadge.textContent = `${timeLeft}s`;
  timerBadge.classList.remove('hidden');
  timerBadge.classList.toggle('urgent', timeLeft <= 8);

  const pct = clamp((timeLeft / TURN_TIME_SECONDS) * 100, 0, 100);
  p1TimerBar.style.width = currentPlayer === 1 ? `${pct}%` : '0%';
  p2TimerBar.style.width = currentPlayer === 2 ? `${pct}%` : '0%';
}

function syncHud(state: GameState, balls: Ball[]): void {
  const isOnline = state.mode === 'online';
  const isAi = state.mode === 'ai';

  p1NameEl.textContent = state.players[1].name;
  p2NameEl.textContent = state.players[2].name;

  p1Avatar.textContent = isOnline ? getInitials(state.players[1].name, 'P1') : 'P1';
  p2Avatar.textContent = isAi
    ? 'AI'
    : isOnline
      ? getInitials(state.players[2].name, 'P2')
      : 'P2';
  p2Avatar.classList.toggle('ai', isAi);

  p1EloEl.classList.toggle('hidden', !isOnline);
  p2EloEl.classList.toggle('hidden', !isOnline);
  if (isOnline) {
    p1EloEl.textContent = `${state.players[1].elo ?? 1200}`;
    p2EloEl.textContent = `${state.players[2].elo ?? 1200}`;
  }

  p1Card.classList.toggle(
    'active',
    state.currentPlayer === 1 && state.phase !== 'GAME_OVER'
  );
  p2Card.classList.toggle(
    'active',
    state.currentPlayer === 2 && state.phase !== 'GAME_OVER'
  );

  updateGroupBadge(p1GroupEl, state.players[1].group, balls);
  updateGroupBadge(p2GroupEl, state.players[2].group, balls);

  renderMiniBalls(p1BallsEl, state.players[1].group, balls);
  renderMiniBalls(p2BallsEl, state.players[2].group, balls);

  statusBannerText.textContent = state.statusText;
  quickChatBar.classList.toggle('hidden', !isOnline);
  btnLeaveOnline.classList.toggle('hidden', !isOnline);
  btnNewGame.classList.toggle('hidden', isOnline);
  btnCallPocket.disabled = isOnline;
  btnCallPocket.setAttribute('aria-pressed', String(state.callPocket8));
  callPocketText.textContent = state.callPocket8
    ? 'Chỉ lỗ Bi 8: Bật'
    : 'Chỉ lỗ Bi 8: Tắt';
  syncTableModelUI(state.tableModel ?? 'aplus', isOnline);

  if (controlSidebar) {
    const locked =
      state.isAiTurn || (isOnline && state.currentPlayer !== game.getLocalSeat());
    controlSidebar.classList.toggle('disabled', locked);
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
    state.players[state.currentPlayer].cueSkin ?? profileMgr.getProfile().equippedCue
  );

  // Smart state-transition toast notifications
  if (state.foulText && state.foulText !== prevFoulText) {
    showToast('Phạm lỗi!', state.foulText.replace(/^Lỗi:\s*/, ''), 'foul', 4000);
  }
  if (prevTableOpen && !state.tableOpen && state.players[1].group && state.players[2].group) {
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
    gameOverTitle.textContent = `${state.players[state.winner].name} chiến thắng!`;
    gameOverReason.textContent = state.winReason;
    btnPlayAgain.classList.toggle('hidden', isOnline);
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

function openSpinPopover(): void {
  if (game.isOpponentTurn()) return;
  const st = game.getState();
  if (st.phase !== 'AIMING' && st.phase !== 'CHARGING') return;
  updateSpinCueInfo(
    st.players[st.currentPlayer].cueSkin ?? profileMgr.getProfile().equippedCue
  );
  spinPopover.classList.remove('hidden');
}

function closeSpinPopover(): void {
  spinPopover.classList.add('hidden');
}

function formatClockPosition(spin: CueSpin): string {
  const mag = Math.hypot(spin.x, spin.y);
  if (mag < 0.14) return '';
  const angleDeg = (Math.atan2(spin.x, spin.y) * 180) / Math.PI;
  const normalized = (angleDeg + 360) % 360;
  const hour = Math.round(normalized / 30) || 12;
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
  const clampNote =
    typeSpec.maxSpinRadius < 1 ? ' • Giới hạn tâm an toàn' : '';
  spinCueInfo.textContent = `${typeSpec.name} • ${skin.name} • Bạt: ${maxDeg}°${clampNote}`;
  updateSpinPhysicsReadout(currentSpinState, skinId);
}

function updateSpinPhysicsReadout(
  spin: CueSpin,
  overrideSkinId?: CueSkinId
): void {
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
    spinSquirtReadout.textContent =
      'Cơ Nhảy: Đưa vòng Điểm đáp tới bi mục tiêu phía sau bi chắn';
    return;
  }

  const previewPower = 0.65;
  const squirtRad = computeSquirtAngle(spin.x, previewPower, skinId, cueType);
  const squirtDeg = Math.abs((squirtRad * 180) / Math.PI);

  spinSquirtReadout.className = 'spin-squirt-readout';
  if (Math.abs(spin.x) <= 0.05) {
    spinSquirtReadout.textContent = 'Độ bạt ngang: 0.0° • Ngắm thẳng tâm cơ';
    return;
  }

  const level =
    squirtDeg >= 2.0 ? 'nhiều' : squirtDeg >= 0.9 ? 'vừa' : 'rất ít';
  spinSquirtReadout.classList.add(squirtDeg >= 1.8 ? 'high' : 'low');

  if (spin.x > 0) {
    spinSquirtReadout.textContent = `Bi bạt Trái ~${squirtDeg.toFixed(1)}° → Trừ phê sang Phải (${level})`;
  } else {
    spinSquirtReadout.textContent = `Bi bạt Phải ~${squirtDeg.toFixed(1)}° → Trừ phê sang Trái (${level})`;
  }
}

function isPowerBarHorizontal(): boolean {
  return powerTrack.clientWidth > powerTrack.clientHeight;
}

function syncPowerBar(power: number): void {
  lastPower = power;
  const pct = Math.round(power * 100);
  powerValue.textContent = `${pct}%`;
  powerTrack.setAttribute('aria-valuenow', String(pct));

  const isHorizontal = isPowerBarHorizontal();
  if (isHorizontal) {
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
  refreshCoinBadges();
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

  if (cueIds.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'shop-empty';
    empty.textContent = 'Không có mẫu cơ nào phù hợp bộ lọc hiện tại.';
    shopCuesGrid.appendChild(empty);
  }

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
      const wasUnlocked = prof.unlockedCues.includes(skinId);
      const res = profileMgr.buyOrEquipCue(skinId);
      if (!res.ok) {
        showFeedback(shopToast, res.reason ?? 'Không thể mua.', true);
        showToast('Không đủ Xu', res.reason ?? 'Hãy đấu AI hoặc Online để kiếm thêm Xu!', 'foul', 3000);
        return;
      }
      game.setLocalCueSkin(skinId);
      updateSpinCueInfo(skinId);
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
      const msg = wasUnlocked
        ? `Đã trang bị ${skin.name}!`
        : `Đã mở khóa & trang bị ${skin.name}!`;
      showFeedback(shopToast, msg);
      showToast('Đổi cơ thành công', msg, 'success', 2800);
      renderShop();
    });

    card.append(preview, head, desc, stats, btn);
    shopCuesGrid.appendChild(card);
  });

  // Tournament Table Models (all free to switch)
  const modelIds = TABLE_MODEL_ORDER.filter(() => {
    if (shopFilter === 'locked') return false;
    return true;
  });

  modelIds.sort((a, b) => {
    const ma = TABLE_MODELS[a];
    const mb = TABLE_MODELS[b];
    if (modelSort === 'tightest') return ma.pocketInchesNum - mb.pocketInchesNum;
    if (modelSort === 'widest') return mb.pocketInchesNum - ma.pocketInchesNum;
    if (modelSort === 'fastest') return ma.clothFrictionMult - mb.clothFrictionMult;
    return 0;
  });

  if (modelIds.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'shop-empty';
    empty.textContent = 'Cả 5 hãng bàn thi đấu đều miễn phí và đã mở khóa sẵn!';
    shopModelsGrid.appendChild(empty);
  }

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
      <div class="pocket-gauge" title="Độ rộng miệng lỗ ${spec.pocketInches}">
        <span class="pocket-gauge-fill tier-${spec.difficultyTier}" style="width:${pct}%"></span>
      </div>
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
    btn.textContent = equipped
      ? 'Đang sử dụng'
      : isOnlineLocked
        ? 'Khóa trong trận Online'
        : `Chọn bàn ${spec.shortName}`;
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

  if (tableIds.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'shop-empty';
    empty.textContent = 'Không có màu bàn nào phù hợp bộ lọc hiện tại.';
    shopTablesGrid.appendChild(empty);
  }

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
      const wasUnlocked = prof.unlockedTables.includes(themeId);
      const res = profileMgr.buyOrEquipTable(themeId);
      if (!res.ok) {
        showFeedback(shopToast, res.reason ?? 'Không thể mua.', true);
        showToast('Không đủ Xu', res.reason ?? '', 'foul', 3000);
        return;
      }
      game.setTableTheme(themeId);
      const msg = wasUnlocked
        ? `Đã đổi bàn thành ${theme.name}!`
        : `Đã mở khóa & đổi bàn ${theme.name}!`;
      showFeedback(shopToast, msg);
      showToast('Đổi bàn thành công', msg, 'success', 2800);
      renderShop();
    });

    card.append(swatch, head, desc, btn);
    shopTablesGrid.appendChild(card);
  });
}

// ================= Leaderboard Sorting =================

function getWinRate(entry: LeaderboardEntry): number {
  const total = entry.wins + entry.losses;
  return total > 0 ? Math.round((entry.wins / total) * 100) : 0;
}

function syncLbSortPills(): void {
  const labelMap: Record<LbSortKey, string> = {
    elo: 'Điểm ELO',
    wins: 'Trận thắng',
    winrate: 'Tỉ lệ %',
    streak: 'Chuỗi 🔥',
  };
  const arrow = lbSortDir === 'desc' ? ' ↓' : ' ↑';
  leaderboardModal
    .querySelectorAll<HTMLButtonElement>('.sort-pill[data-lb-sort]')
    .forEach((btn) => {
      const key = btn.dataset.lbSort as LbSortKey;
      const active = key === lbSortKey;
      btn.classList.toggle('active', active);
      btn.textContent = labelMap[key] + (active ? arrow : '');
    });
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

  syncLbSortPills();
  leaderboardTbody.innerHTML = '';

  sorted.forEach((entry, idx) => {
    const tr = document.createElement('tr');
    if (entry.id === latest.id) tr.className = 'me-row';
    const rankLabel =
      idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : String(idx + 1);
    const wr = getWinRate(entry);
    const wrClass = wr >= 65 ? 'high' : wr >= 45 ? 'mid' : '';
    tr.innerHTML = `
      <td>${rankLabel}</td>
      <td>${entry.name}${entry.id === latest.id ? ' <small style="color:#fde047">(Bạn)</small>' : ''}</td>
      <td><strong style="font-family:var(--font-mono)">${entry.elo}</strong></td>
      <td>${entry.wins} / ${entry.losses}</td>
      <td><span class="winrate-chip ${wrClass}">${wr}%</span></td>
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

// ================= Online Lobby Helper =================

async function openOnlineLobby(): Promise<void> {
  const prof = profileMgr.getProfile();
  onlineNameInput.value = prof.name;
  onlineEloDisplay.textContent = `${prof.elo} ELO`;
  onlineFeedback.classList.add('hidden');
  showModal(onlineModal);
  try {
    await network.connect(prof);
  } catch {
    showFeedback(onlineFeedback, 'Không thể kết nối WebSocket tới server.', true);
  }
}

// ================= Event Bindings =================

// Custom Mode Dropdown
btnModeTrigger.addEventListener('click', (e) => {
  e.stopPropagation();
  const opening = modeMenu.classList.contains('hidden');
  if (opening) {
    modeDropdown.classList.add('open');
    modeMenu.classList.remove('hidden');
    btnModeTrigger.setAttribute('aria-expanded', 'true');
  } else {
    closeModeMenu();
  }
});

modeMenu.querySelectorAll<HTMLButtonElement>('.mode-option').forEach((opt) => {
  opt.addEventListener('click', () => {
    const val = opt.dataset.value ?? 'pvp';
    syncModeDropdownUI(val);
    closeModeMenu();
    selectMode.dispatchEvent(new Event('change'));
  });
});

const onDocClick = (e: MouseEvent) => {
  if (!modeDropdown.contains(e.target as Node)) {
    closeModeMenu();
  }
  if (!tableModelDropdown.contains(e.target as Node)) {
    closeTableModelMenu();
  }
};
document.addEventListener('click', onDocClick);

// Table Model HUD Dropdown
btnTableModelTrigger.addEventListener('click', (e) => {
  e.stopPropagation();
  if (btnTableModelTrigger.disabled) return;
  closeModeMenu();
  const opening = tableModelMenu.classList.contains('hidden');
  if (opening) {
    tableModelDropdown.classList.add('open');
    tableModelMenu.classList.remove('hidden');
    btnTableModelTrigger.setAttribute('aria-expanded', 'true');
  } else {
    closeTableModelMenu();
  }
});

// Shop Filter & Sort bindings
shopModal
  .querySelectorAll<HTMLButtonElement>('[data-model-sort]')
  .forEach((btn) => {
    btn.addEventListener('click', () => {
      modelSort = (btn.dataset.modelSort as ModelSortKey) ?? 'default';
      shopModal
        .querySelectorAll('[data-model-sort]')
        .forEach((el) => el.classList.toggle('active', el === btn));
      renderShop();
    });
  });
shopModal
  .querySelectorAll<HTMLButtonElement>('[data-shop-filter]')
  .forEach((btn) => {
    btn.addEventListener('click', () => {
      shopFilter = (btn.dataset.shopFilter as ShopFilter) ?? 'all';
      shopModal
        .querySelectorAll('[data-shop-filter]')
        .forEach((el) => el.classList.toggle('active', el === btn));
      renderShop();
    });
  });

shopModal
  .querySelectorAll<HTMLButtonElement>('[data-cue-sort]')
  .forEach((btn) => {
    btn.addEventListener('click', () => {
      cueSort = (btn.dataset.cueSort as CueSortKey) ?? 'default';
      shopModal
        .querySelectorAll('[data-cue-sort]')
        .forEach((el) => el.classList.toggle('active', el === btn));
      renderShop();
    });
  });

shopModal
  .querySelectorAll<HTMLButtonElement>('[data-table-sort]')
  .forEach((btn) => {
    btn.addEventListener('click', () => {
      tableSort = (btn.dataset.tableSort as TableSortKey) ?? 'default';
      shopModal
        .querySelectorAll('[data-table-sort]')
        .forEach((el) => el.classList.toggle('active', el === btn));
      renderShop();
    });
  });

// Leaderboard Sort bindings (pills + clickable column headers)
leaderboardModal
  .querySelectorAll<HTMLElement>('[data-lb-sort]')
  .forEach((el) => {
    el.addEventListener('click', () => {
      const key = el.dataset.lbSort as LbSortKey;
      if (lbSortKey === key) {
        lbSortDir = lbSortDir === 'desc' ? 'asc' : 'desc';
      } else {
        lbSortKey = key;
        lbSortDir = 'desc';
      }
      renderLeaderboardRows();
    });
  });

// Modals close
document.querySelectorAll<HTMLButtonElement>('[data-close]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const id = btn.dataset.close;
    if (id) {
      const el = document.getElementById(id);
      if (el) hideModal(el);
    }
  });
});

for (const modal of [onlineModal, shopModal, leaderboardModal, rulesModal]) {
  modal.addEventListener('click', (e) => {
    if (e.target === modal) hideModal(modal);
  });
}

selectMode.addEventListener('change', () => {
  const val = selectMode.value;
  syncModeDropdownUI(val);
  if (val === 'online') {
    void openOnlineLobby();
    return;
  }
  if (game.getState().mode === 'online') {
    network.send({ type: 'leave_room' });
    game.setTableModel(profileMgr.getProfile().equippedTableModel, true);
  }
  if (val === 'pvp') {
    game.setGameMode('pvp');
    showToast('Chế độ 2 Người', 'Chơi luân phiên trên cùng thiết bị', 'info', 2400);
  } else if (val.startsWith('ai-')) {
    const diff = val.replace('ai-', '') as AIDifficulty;
    const label = diff === 'hard' ? 'Khó' : diff === 'medium' ? 'Vừa' : 'Dễ';
    game.setGameMode('ai', diff);
    showToast(`Đấu Máy (${label})`, 'Ván mới đã sẵn sàng — bạn phá bi trước!', 'success', 2600);
  }
});

btnOnline.addEventListener('click', () => void openOnlineLobby());
btnShop.addEventListener('click', () => {
  shopToast.classList.add('hidden');
  renderShop();
  showModal(shopModal);
});
btnLeaderboard.addEventListener('click', () => void openLeaderboardModal());
btnRules.addEventListener('click', () => showModal(rulesModal));

// Fullscreen toggle for mobile browsers
const syncFullscreenLabel = () => {
  const isFs = Boolean(document.fullscreenElement);
  btnFullscreen.textContent = isFs ? '✕ Thoát toàn màn hình' : '⛶ Toàn màn hình';
  btnFullscreen.setAttribute('aria-pressed', String(isFs));
};
if (!document.fullscreenEnabled) {
  btnFullscreen.classList.add('hidden');
} else {
  btnFullscreen.addEventListener('click', () => {
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    } else {
      document.documentElement.requestFullscreen().catch(() => {});
    }
  });
  document.addEventListener('fullscreenchange', syncFullscreenLabel);
}

const onViewportResize = () => syncPowerBar(lastPower);
window.addEventListener('resize', onViewportResize);
window.addEventListener('orientationchange', onViewportResize);

btnNewGame.addEventListener('click', () => {
  game.resetGame();
  showToast('Ván mới', 'Đã xếp lại 15 bi chuẩn — Cơ Phá đã sẵn sàng!', 'info', 2400);
});
btnPlayAgain.addEventListener('click', () => game.resetGame());

btnRematchOnline.addEventListener('click', () => {
  network.send({ type: 'rematch' });
  btnRematchOnline.textContent = 'Đã gửi lời mời tái đấu...';
  btnRematchOnline.disabled = true;
});

btnExitGameOver.addEventListener('click', () => {
  network.send({ type: 'leave_room' });
  hideModal(gameOverModal);
  syncModeDropdownUI('pvp');
  game.setTableModel(profileMgr.getProfile().equippedTableModel, true);
  game.setGameMode('pvp');
});

btnLeaveOnline.addEventListener('click', () => {
  network.send({ type: 'leave_room' });
  syncModeDropdownUI('pvp');
  game.setTableModel(profileMgr.getProfile().equippedTableModel, true);
  game.setGameMode('pvp');
});

btnCallPocket.addEventListener('click', () => {
  const next = !game.getCallPocketRule();
  game.setCallPocketRule(next);
  showToast(
    next ? 'Bật Chỉ lỗ Bi 8' : 'Tắt Chỉ lỗ Bi 8',
    next
      ? 'Khi còn bi số 8, hãy click trực tiếp vào 1 trong 6 lỗ trước khi bắn.'
      : 'Đưa bi số 8 vào bất kỳ lỗ nào hợp lệ để thắng.',
    next ? 'gold' : 'info',
    2800
  );
});

btnMute.addEventListener('click', () => {
  const muted = game.toggleMute();
  muteText.textContent = muted ? 'Âm thanh: Tắt' : 'Âm thanh: Bật';
  btnMute.setAttribute('aria-pressed', String(muted));
  const dot = btnMute.querySelector('.status-dot');
  if (dot) dot.classList.toggle('on', !muted);
});

// Online lobby actions
onlineNameInput.addEventListener('change', () => {
  const updated = profileMgr.setName(onlineNameInput.value);
  game.setLocalPlayerName(updated.name);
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
  await profileMgr.syncProfileToServer();
  showToast('Đã lưu tên cơ thủ', `Tên mới: ${updated.name}`, 'success', 2600);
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
    showToast('Đã sao chép mã phòng', `Mã: ${code}`, 'success', 2200);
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

// 3-Cue Bag Switcher
btnCuePlay.addEventListener('click', () => game.setCueType('play'));
btnCueBreak.addEventListener('click', () => game.setCueType('break'));
btnCueJump.addEventListener('click', () => game.setCueType('jump'));

// Spin Pad & Big 3D Spin Popover
spinBall.addEventListener('click', () => openSpinPopover());
spinBall.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    openSpinPopover();
  }
});
btnOpenSpin.addEventListener('click', () => {
  if (spinPopover.classList.contains('hidden')) openSpinPopover();
  else closeSpinPopover();
});
btnCloseSpinPopover.addEventListener('click', () => closeSpinPopover());
btnDoneSpin.addEventListener('click', () => closeSpinPopover());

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
    if (spinPopover.classList.contains('hidden')) openSpinPopover();
    else closeSpinPopover();
  } else if (e.key === 'Escape') {
    closeSpinPopover();
    closeModeMenu();
    closeTableModelMenu();
  }
};
window.addEventListener('keydown', onGlobalKeyDown);

canvas.addEventListener('pointerdown', () => closeSpinPopover());

// Power Bar
let barDragging = false;
function computeBarPower(e: PointerEvent): number {
  const rect = powerTrack.getBoundingClientRect();
  if (isPowerBarHorizontal()) {
    return clamp((e.clientX - rect.left) / rect.width, 0, 1);
  }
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

// Fine aim scrub slider (continuous smooth micro-adjustment)
let aimDragging = false;
let aimLastX = 0;
let aimTotalDx = 0;
let aimAccumRad = 0;
let aimTickOffset = 0;
let aimDeltaFadeTimer: number | null = null;

function setAimDeltaReadout(rad: number, active: boolean): void {
  const deg = (rad * 180) / Math.PI;
  const sign = deg > 0.05 ? '+' : '';
  fineAimDelta.textContent = `${sign}${deg.toFixed(1)}°`;
  fineAimDelta.classList.toggle('active', active);
  fineAimSlider.setAttribute('aria-valuenow', String(Math.round(deg)));
}

function scheduleAimDeltaReset(): void {
  if (aimDeltaFadeTimer !== null) {
    window.clearTimeout(aimDeltaFadeTimer);
  }
  aimDeltaFadeTimer = window.setTimeout(() => {
    aimAccumRad = 0;
    setAimDeltaReadout(0, false);
    aimDeltaFadeTimer = null;
  }, 700);
}

function nudgeFineAim(deltaRad: number, tickPx: number): void {
  if (aimDeltaFadeTimer !== null) {
    window.clearTimeout(aimDeltaFadeTimer);
    aimDeltaFadeTimer = null;
  }
  game.adjustAimAngle(deltaRad);
  aimAccumRad += deltaRad;
  aimTickOffset = (aimTickOffset + tickPx) % 700;
  fineAimTicks.style.backgroundPosition = `${aimTickOffset.toFixed(1)}px 0`;
  setAimDeltaReadout(aimAccumRad, true);
  scheduleAimDeltaReset();
}

fineAimSlider.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 && e.pointerType !== 'touch') return;
  closeSpinPopover();
  if (aimDeltaFadeTimer !== null) {
    window.clearTimeout(aimDeltaFadeTimer);
    aimDeltaFadeTimer = null;
  }
  aimDragging = true;
  aimLastX = e.clientX;
  aimTotalDx = 0;
  aimAccumRad = 0;
  fineAimSlider.classList.add('dragging');
  setAimDeltaReadout(0, true);
  fineAimSlider.setPointerCapture(e.pointerId);
});

fineAimSlider.addEventListener('pointermove', (e) => {
  if (!aimDragging) return;
  const dx = e.clientX - aimLastX;
  aimLastX = e.clientX;
  aimTotalDx += dx;

  const sensitivity = e.shiftKey ? 0.0008 : 0.0026;
  const deltaRad = dx * sensitivity;
  game.adjustAimAngle(deltaRad);
  aimAccumRad += deltaRad;

  aimTickOffset = (aimTickOffset + dx) % 700;
  fineAimTicks.style.backgroundPosition = `${aimTickOffset.toFixed(1)}px 0`;

  const maxShift = Math.max(12, fineAimSlider.clientWidth * 0.5 - 12);
  const clampedShift = clamp(aimTotalDx, -maxShift, maxShift);
  fineAimThumb.style.transform = `translateX(calc(-50% + ${clampedShift.toFixed(1)}px))`;
  setAimDeltaReadout(aimAccumRad, true);
});

const endFineAimDrag = (e: PointerEvent, allowTapNudge: boolean) => {
  if (!aimDragging) return;
  if (allowTapNudge && Math.abs(aimTotalDx) < 3) {
    const rect = fineAimSlider.getBoundingClientRect();
    const side = e.clientX < rect.left + rect.width * 0.5 ? -1 : 1;
    nudgeFineAim(side * 0.003, side * 4);
  }
  aimDragging = false;
  fineAimSlider.classList.remove('dragging');
  fineAimThumb.style.transform = 'translateX(-50%)';
  scheduleAimDeltaReset();
};

fineAimSlider.addEventListener('pointerup', (e) => endFineAimDrag(e, true));
fineAimSlider.addEventListener('pointercancel', (e) => endFineAimDrag(e, false));

fineAimSlider.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    const dir = Math.sign(e.deltaY);
    if (dir === 0) return;
    const stepRad = e.shiftKey ? 0.0008 : 0.0025;
    nudgeFineAim(dir * stepRad, dir * 4);
  },
  { passive: false }
);

fineAimSlider.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    e.preventDefault();
    e.stopPropagation();
    const dir = e.key === 'ArrowLeft' ? -1 : 1;
    const stepRad = e.shiftKey ? 0.001 : 0.003;
    nudgeFineAim(dir * stepRad, dir * 5);
  }
});

// Clean teardown across Vite HMR reloads so duplicate animation loops never stack
const cleanupApp = () => {
  if (aimDeltaFadeTimer !== null) {
    window.clearTimeout(aimDeltaFadeTimer);
    aimDeltaFadeTimer = null;
  }
  game.destroy();
  network.disconnect();
  document.removeEventListener('click', onDocClick);
  document.removeEventListener('fullscreenchange', syncFullscreenLabel);
  window.removeEventListener('resize', onViewportResize);
  window.removeEventListener('orientationchange', onViewportResize);
  window.removeEventListener('keydown', onGlobalKeyDown);
};
winRef.__billiardCleanup = cleanupApp;

const hot = (import.meta as unknown as { hot?: { dispose(cb: () => void): void } }).hot;
if (hot) {
  hot.dispose(() => {
    cleanupApp();
  });
}
