/**
 * 成语诗词研习 · 翰林文苑 (Cross-Device Full-Stack Client Engine)
 */
'use strict';

// ============================================================================
// 1. Web Audio Acoustic Feedback Engine (with Combo Pitch Scaling)
// ============================================================================
class AcousticEngine {
  constructor() {
    this.ctx = null;
    this.enabled = localStorage.getItem('hanlin_sound') !== 'off';
  }

  init() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) this.ctx = new AudioCtx();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  toggle() {
    this.enabled = !this.enabled;
    localStorage.setItem('hanlin_sound', this.enabled ? 'on' : 'off');
    return this.enabled;
  }

  vibrate(pattern = 12) {
    if (navigator.vibrate) {
      try { navigator.vibrate(pattern); } catch {}
    }
  }

  play(type, combo = 0) {
    if (!this.enabled) return;
    this.init();
    if (!this.ctx) return;
    const now = this.ctx.currentTime;

    if (type === 'pickup') {
      this._tone(620, 620, 0.05, 'sine', 0.04, now);
      this.vibrate(8);
    } else if (type === 'snap') {
      this._tone(440, 300, 0.06, 'triangle', 0.06, now);
      this.vibrate(12);
    } else if (type === 'prop') {
      this._tone(587.33, 880, 0.14, 'sine', 0.07, now);
      this.vibrate(18);
    } else if (type === 'correct') {
      const semitoneBoost = Math.pow(1.059463, Math.min(combo, 10));
      [880 * semitoneBoost, 1108.73 * semitoneBoost].forEach((freq, idx) => {
        this._tone(freq, freq, 0.28, 'sine', 0.08, now + idx * 0.065);
      });
      this.vibrate([14, 24, 18]);
    } else if (type === 'wrong') {
      this._tone(170, 115, 0.18, 'sawtooth', 0.055, now);
      this.vibrate([35, 20, 35]);
    } else if (type === 'victory') {
      [523.25, 659.25, 783.99, 1046.5].forEach((freq, idx) => {
        this._tone(freq, freq, 0.36, 'sine', 0.08, now + idx * 0.085);
      });
      this.vibrate([25, 35, 25, 50]);
    }
  }

  _tone(fStart, fEnd, dur, type, vol, startTime) {
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(fStart, startTime);
    if (fStart !== fEnd) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, fEnd), startTime + dur);
    }
    gain.gain.setValueAtTime(vol, startTime);
    gain.gain.exponentialRampToValueAtTime(0.001, startTime + dur);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(startTime);
    osc.stop(startTime + dur + 0.02);
  }
}

// ============================================================================
// 2. API Client (Cookie + Bearer Token Dual Persistence)
// ============================================================================
class ApiClient {
  constructor() {
    this.token = localStorage.getItem('hanlin_token') || null;
    this.useLocal =
      location.protocol === 'file:' ||
      location.hostname.endsWith('github.io') ||
      location.pathname.endsWith('.html');
  }

  setToken(token) {
    this.token = token || null;
    if (token) localStorage.setItem('hanlin_token', token);
    else localStorage.removeItem('hanlin_token');
  }

  async request(path, options = {}) {
    const method = (options.method || 'GET').toUpperCase();
    const parsedBody = options.body ? JSON.parse(options.body) : {};

    if (this.useLocal && window.LocalBackend) {
      return window.LocalBackend.handle(method, path, parsedBody);
    }

    const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
    if (this.token) headers['Authorization'] = `Bearer ${this.token}`;
    try {
      const res = await fetch(path, {
        credentials: 'same-origin',
        ...options,
        headers,
      });
      const ct = res.headers.get('content-type') || '';
      if (!ct.includes('application/json') && window.LocalBackend) {
        this.useLocal = true;
        return window.LocalBackend.handle(method, path, parsedBody);
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || `请求失败 (${res.status})`);
      }
      if (data.token) this.setToken(data.token);
      return data;
    } catch (err) {
      if (err instanceof TypeError && window.LocalBackend) {
        this.useLocal = true;
        return window.LocalBackend.handle(method, path, parsedBody);
      }
      throw err;
    }
  }

  get(path) { return this.request(path, { method: 'GET' }); }
  post(path, body = {}) {
    return this.request(path, { method: 'POST', body: JSON.stringify(body) });
  }
}

// ============================================================================
// 3. Main Application Controller
// ============================================================================
class HanlinApp {
  constructor() {
    this.api = new ApiClient();
    this.audio = new AcousticEngine();
    this.bank = typeof QUESTION_BANK !== 'undefined' && Array.isArray(QUESTION_BANK) ? QUESTION_BANK : [];
    this.bankById = new Map(this.bank.map(q => [q.id, q]));

    this.user = null;
    this.meta = { achievementsDef: [], shopItems: {}, avatars: ['墨', '兰', '竹', '菊', '梅', '松'] };
    this.dailyInfo = null;

    // UI Filters & AI Chat state
    this.topicFilter = 'all';
    this.currentBoardType = 'total';
    this.aiHistory = [];
    this.aiBusy = false;
    this.authMode = 'login'; // 'login' | 'register' | 'upgrade'
    this.pendingAction = null;

    // Mode configs
    this.modeConfigs = {
      1: { name: '简单', count: 12, optionsCount: 4, timeLimit: 30, inferno: false },
      2: { name: '正常', count: 15, optionsCount: 6, timeLimit: 20, inferno: false },
      3: { name: '困难', count: 15, optionsCount: 8, timeLimit: 15, inferno: false },
      4: { name: '超级困难', count: 15, optionsCount: 10, timeLimit: 12, inferno: false },
      5: { name: '极限', count: 15, optionsCount: 12, timeLimit: 7, inferno: true },
    };

    // Active Game State
    this.game = {
      type: 'classic', // 'classic' | 'daily' | 'endless' | 'wrongbook'
      mode: 1,
      questions: [],
      index: 0,
      current: null,
      options: [],
      filledSlots: {},
      score: 0,
      streak: 0,
      maxStreak: 0,
      correctCount: 0,
      totalAnswered: 0,
      lives: 3,
      startTime: 0,
      timer: 30,
      timerMax: 30,
      timerInterval: null,
      locked: false,
      correctIds: [],
      wrongIds: [],
      propsLeft: { hint: 3, freeze: 2, eliminate: 2 },
      propsUsed: { hint: 0, freeze: 0, eliminate: 0 },
      eliminatedThisQ: false,
    };

    this.distractorPool = this.buildDistractorPool();
    this.cacheDom();
    this.applyTheme(localStorage.getItem('hanlin_theme') || 'auto');
    this.bindEvents();
    this.bootstrap();
  }

  buildDistractorPool() {
    const set = new Set();
    for (const q of this.bank) {
      for (const ch of q.text || '') set.add(ch);
      for (const ch of q.prompt || '') set.add(ch);
    }
    for (const ch of '风花雪月天地日月山川草木江河云水春秋松柏孤鸿清泉寒露落日长空客舟琴瑟笙箫文墨青云凌云浩然虚舟') {
      set.add(ch);
    }
    return Array.from(set);
  }

  cacheDom() {
    const $ = id => document.getElementById(id);
    this.dom = {
      // Header
      userChipBtn: $('user-chip-btn'),
      headerAvatar: $('header-avatar'),
      headerNickname: $('header-nickname'),
      headerBadge: $('header-badge'),
      headerRank: $('header-rank'),
      headerXpFill: $('header-xp-fill'),
      headerCoinBtn: $('header-coin-btn'),
      headerCoins: $('header-coins'),
      themeToggleBtn: $('theme-toggle-btn'),
      headerAuthBtn: $('header-auth-btn'),

      // Screens
      homeScreen: $('home-screen'),
      gameScreen: $('game-screen'),
      guestBanner: $('guest-upgrade-banner'),
      bannerUpgradeBtn: $('banner-upgrade-btn'),
      startDailyBtn: $('start-daily-btn'),
      dailyStatusTag: $('daily-status-tag'),
      dailyDescText: $('daily-desc-text'),
      startEndlessBtn: $('start-endless-btn'),
      endlessBestTag: $('endless-best-tag'),
      wrongbookQuickBanner: $('wrongbook-quick-banner'),
      wrongbookQuickCount: $('wrongbook-quick-count'),
      quickWrongbookBtn: $('quick-wrongbook-btn'),
      navWrongBadge: $('nav-wrong-badge'),

      // AI Chat / Wrongbook / Leaderboard / Shop / Achievements
      aiMessages: $('ai-messages'),
      aiQuickPrompts: $('ai-quick-prompts'),
      aiChatForm: $('ai-chat-form'),
      aiChatInput: $('ai-chat-input'),
      aiSendBtn: $('ai-send-btn'),
      aiClearBtn: $('ai-clear-btn'),
      wrongbookSub: $('wrongbook-sub'),
      wrongbookList: $('wrongbook-list'),
      tabWrongbookPracticeBtn: $('tab-wrongbook-practice-btn'),
      leaderboardSub: $('leaderboard-sub'),
      leaderboardList: $('leaderboard-list'),
      refreshLeaderboardBtn: $('refresh-leaderboard-btn'),
      shopGrid: $('shop-grid'),
      achievementsGrid: $('achievements-grid'),

      // Game screen
      exitBtn: $('exit-btn'),
      soundBtn: $('sound-btn'),
      soundIcon: $('sound-icon'),
      questionTypePill: $('question-type-pill'),
      modeDisplayPill: $('mode-display-pill'),
      progressLabel: $('progress-label'),
      currentIndexNum: $('current-index-num'),
      totalSlash: $('total-slash'),
      totalCountNum: $('total-count-num'),
      timerDisplay: $('timer-display'),
      scoreDisplay: $('score-display'),
      livesBlock: $('lives-block'),
      livesDisplay: $('lives-display'),
      streakBlock: $('streak-block'),
      streakDisplay: $('streak-display'),
      timeBarFill: $('time-bar-fill'),
      poetryPromptWrap: $('poetry-prompt-wrap'),
      poetrySourceText: $('poetry-source-text'),
      poetryPromptText: $('poetry-prompt-text'),
      idiomSourceWrap: $('idiom-source-wrap'),
      idiomSourceText: $('idiom-source-text'),
      pinyinDisplay: $('pinyin-display'),
      clueText: $('clue-text'),
      slotsContainer: $('slots-container'),
      optionsContainer: $('options-container'),
      hintBtn: $('hint-btn'),
      freezeBtn: $('freeze-btn'),
      eliminateBtn: $('eliminate-btn'),
      clearBtn: $('clear-btn'),
      skipBtn: $('skip-btn'),
      propHintCount: $('prop-hint-count'),
      propFreezeCount: $('prop-freeze-count'),
      propEliminateCount: $('prop-eliminate-count'),

      // Dialogs
      authDialog: $('auth-dialog'),
      authDialogTitle: $('auth-dialog-title'),
      authDialogSub: $('auth-dialog-sub'),
      authTabs: $('auth-tabs'),
      authForm: $('auth-form'),
      authUsername: $('auth-username'),
      authNicknameWrap: $('auth-nickname-wrap'),
      authNickname: $('auth-nickname'),
      authPassword: $('auth-password'),
      authErrorMsg: $('auth-error-msg'),
      authSubmitBtn: $('auth-submit-btn'),
      guestDivider: $('guest-divider'),
      guestLoginBtn: $('guest-login-btn'),

      profileDialog: $('profile-dialog'),
      profileSealLg: $('profile-seal-lg'),
      profileNicknameDisplay: $('profile-nickname-display'),
      profileAccountType: $('profile-account-type'),
      profileRankDetail: $('profile-rank-detail'),
      statGames: $('stat-games'),
      statAcc: $('stat-acc'),
      statCodex: $('stat-codex'),
      statDaily: $('stat-daily'),
      profileForm: $('profile-form'),
      profileNicknameInput: $('profile-nickname-input'),
      avatarPicker: $('avatar-picker'),
      profileUpgradeBtn: $('profile-upgrade-btn'),
      logoutBtn: $('logout-btn'),

      resultDialog: $('result-dialog'),
      modalBadgeIcon: $('modal-badge-icon'),
      modalResultTitle: $('modal-result-title'),
      modalResultSubtitle: $('modal-result-subtitle'),
      modalScore: $('modal-score'),
      modalAccuracy: $('modal-accuracy'),
      modalStreak: $('modal-streak'),
      modalTimeAvg: $('modal-time-avg'),
      modalXpEarned: $('modal-xp-earned'),
      modalCoinsEarned: $('modal-coins-earned'),
      modalRankName: $('modal-rank-name'),
      modalAchievementsBox: $('modal-achievements-box'),
      modalAchievementsList: $('modal-achievements-list'),
      modalReplayBtn: $('modal-replay-btn'),
      modalExitBtn: $('modal-exit-btn'),

      toastContainer: $('toast-container'),
    };
  }

  async bootstrap() {
    this.dom.soundIcon.textContent = this.audio.enabled ? '🔊' : '🔇';
    try {
      const [meData, dailyData] = await Promise.all([
        this.api.get('/api/me'),
        this.api.get('/api/daily'),
      ]);
      this.user = meData.user;
      this.meta = {
        achievementsDef: meData.achievementsDef || [],
        shopItems: meData.shopItems || {},
        avatars: meData.avatars || ['墨', '兰', '竹', '菊', '梅', '松'],
      };
      this.dailyInfo = dailyData;
      this.renderAll();
      this.syncFromHash();
    } catch (err) {
      this.toast('连接服务器失败，请刷新重试');
      console.error(err);
    }
  }

  // ==========================================================================
  // Events
  // ==========================================================================
  bindEvents() {
    // Bottom nav tabs
    document.querySelectorAll('.nav-tab').forEach(btn => {
      btn.addEventListener('click', () => {
        const tabId = btn.dataset.tab;
        this.switchTab(tabId);
      });
    });

    // Header actions
    this.dom.userChipBtn.addEventListener('click', () => {
      if (!this.user) this.openAuthDialog('login');
      else this.openProfileDialog();
    });
    this.dom.headerAuthBtn.addEventListener('click', () => {
      if (!this.user) this.openAuthDialog('login');
      else if (this.user.isGuest) this.openAuthDialog('upgrade');
      else this.openProfileDialog();
    });
    this.dom.headerCoinBtn.addEventListener('click', () => this.switchTab('tab-profile'));
    this.dom.themeToggleBtn.addEventListener('click', () => this.toggleTheme());
    this.dom.bannerUpgradeBtn.addEventListener('click', () => this.openAuthDialog('upgrade'));

    // Topic filters
    document.querySelectorAll('.topic-filter .filter-pill').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.topic-filter .filter-pill').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        this.topicFilter = btn.dataset.topic;
      });
    });

    // Mode launch buttons
    document.querySelectorAll('.tableview-cell[data-mode]').forEach(cell => {
      cell.addEventListener('click', () => {
        const mode = parseInt(cell.dataset.mode, 10);
        this.requireSession(() => this.startClassicMode(mode));
      });
    });
    this.dom.startDailyBtn.addEventListener('click', () => {
      this.requireSession(() => this.startDailyMode());
    });
    this.dom.startEndlessBtn.addEventListener('click', () => {
      this.requireSession(() => this.startEndlessMode());
    });
    this.dom.quickWrongbookBtn.addEventListener('click', () => {
      this.requireSession(() => this.startWrongBookMode());
    });
    this.dom.tabWrongbookPracticeBtn.addEventListener('click', () => {
      this.requireSession(() => this.startWrongBookMode());
    });

    // AI Assistant Chat
    this.dom.aiChatForm.addEventListener('submit', e => {
      e.preventDefault();
      const text = this.dom.aiChatInput.value.trim();
      if (!text || this.aiBusy) return;
      this.dom.aiChatInput.value = '';
      this.sendAiMessage(text);
    });
    this.dom.aiQuickPrompts.querySelectorAll('.quick-chip').forEach(btn => {
      btn.addEventListener('click', () => {
        if (this.aiBusy) return;
        this.sendAiMessage(btn.dataset.prompt);
      });
    });
    this.dom.aiClearBtn.addEventListener('click', () => {
      this.aiHistory = [];
      this.initAiWelcome();
      this.toast('对话已清空');
    });

    // Leaderboard tabs
    document.querySelectorAll('[data-board]').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('[data-board]').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        this.currentBoardType = btn.dataset.board;
        this.loadLeaderboard();
      });
    });
    this.dom.refreshLeaderboardBtn.addEventListener('click', () => this.loadLeaderboard());

    // Game controls
    this.dom.exitBtn.addEventListener('click', () => {
      this.audio.play('pickup');
      this.exitToHome();
    });
    this.dom.soundBtn.addEventListener('click', () => {
      const on = this.audio.toggle();
      this.dom.soundIcon.textContent = on ? '🔊' : '🔇';
      if (on) this.audio.play('pickup');
    });
    this.dom.hintBtn.addEventListener('click', () => this.useHintProp());
    this.dom.freezeBtn.addEventListener('click', () => this.useFreezeProp());
    this.dom.eliminateBtn.addEventListener('click', () => this.useEliminateProp());
    this.dom.clearBtn.addEventListener('click', () => this.clearFilledSlots());
    this.dom.skipBtn.addEventListener('click', () => this.skipQuestion());

    // Result dialog actions
    this.dom.modalReplayBtn.addEventListener('click', () => {
      this.dom.resultDialog.close();
      this.audio.play('pickup');
      if (this.game.type === 'classic') this.startClassicMode(this.game.mode);
      else if (this.game.type === 'daily') this.startDailyMode();
      else if (this.game.type === 'endless') this.startEndlessMode();
      else if (this.game.type === 'wrongbook') this.startWrongBookMode();
    });
    this.dom.modalExitBtn.addEventListener('click', () => {
      this.dom.resultDialog.close();
      this.exitToHome();
    });

    // Close dialog buttons & backdrop light-dismiss
    document.querySelectorAll('[data-close-dialog]').forEach(btn => {
      btn.addEventListener('click', () => {
        const dlg = document.getElementById(btn.dataset.closeDialog);
        if (dlg) dlg.close();
      });
    });
    [this.dom.authDialog, this.dom.profileDialog].forEach(dlg => {
      dlg.addEventListener('click', e => {
        if (e.target === dlg) dlg.close();
      });
    });

    // Auth dialog tabs & submit
    document.querySelectorAll('[data-auth-mode]').forEach(btn => {
      btn.addEventListener('click', () => this.setAuthMode(btn.dataset.authMode));
    });
    this.dom.authForm.addEventListener('submit', e => this.handleAuthSubmit(e));
    this.dom.guestLoginBtn.addEventListener('click', () => this.handleGuestLogin());

    // Profile dialog
    this.dom.profileForm.addEventListener('submit', e => this.handleProfileSave(e));
    this.dom.profileUpgradeBtn.addEventListener('click', () => {
      this.dom.profileDialog.close();
      this.openAuthDialog('upgrade');
    });
    this.dom.logoutBtn.addEventListener('click', () => this.handleLogout());

    // Browser hash routing (Back / Forward / Direct URL)
    window.addEventListener('hashchange', () => this.syncFromHash());

    // Keyboard shortcuts in game
    window.addEventListener('keydown', e => {
      if (!this.dom.gameScreen.classList.contains('active')) return;
      if (this.dom.resultDialog.open || this.dom.authDialog.open) return;
      const key = e.key.toLowerCase();
      if (key >= '1' && key <= '9') this.selectOptionByIndex(parseInt(key, 10) - 1);
      else if (key === '0') this.selectOptionByIndex(9);
      else if (key === 'q') this.selectOptionByIndex(10);
      else if (key === 'w') this.selectOptionByIndex(11);
      else if (key === 'backspace' || key === 'delete') this.clearFilledSlots();
      else if (key === 'h') this.useHintProp();
    });
  }

  // ==========================================================================
  // Theme & Navigation
  // ==========================================================================
  applyTheme(mode) {
    localStorage.setItem('hanlin_theme', mode);
    if (mode === 'auto') {
      const dark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
      document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
    } else {
      document.documentElement.setAttribute('data-theme', mode);
    }
  }

  toggleTheme() {
    const cur = document.documentElement.getAttribute('data-theme');
    const next = cur === 'dark' ? 'light' : 'dark';
    this.applyTheme(next);
    this.toast(next === 'dark' ? '已切换至深色墨韵模式' : '已切换至浅色宣纸模式');
  }

  setRouteHash(routePath) {
    const target = '#' + routePath;
    if (location.hash !== target) {
      this._suppressHashSync = true;
      location.hash = target;
      setTimeout(() => { this._suppressHashSync = false; }, 0);
    }
  }

  syncFromHash() {
    if (this._suppressHashSync) return;
    const raw = (location.hash || '').replace(/^#/, '') || '/play';
    const parts = raw.split('/').filter(Boolean);

    const tabMap = {
      play: 'tab-play',
      ai: 'tab-ai',
      wrongbook: 'tab-wrongbook',
      leaderboard: 'tab-leaderboard',
      profile: 'tab-profile',
    };
    const modeSlugToNum = {
      easy: 1,
      normal: 2,
      hard: 3,
      'super-hard': 4,
      extreme: 5,
    };

    if (parts[0] === 'play' && parts[1]) {
      const sub = parts[1];
      if (modeSlugToNum[sub]) {
        const mode = modeSlugToNum[sub];
        if (!this.dom.gameScreen.classList.contains('active') || this.game.type !== 'classic' || this.game.mode !== mode) {
          this.requireSession(() => this.startClassicMode(mode, true));
        }
        return;
      }
      if (sub === 'daily') {
        if (!this.dom.gameScreen.classList.contains('active') || this.game.type !== 'daily') {
          this.requireSession(() => this.startDailyMode(true));
        }
        return;
      }
      if (sub === 'endless') {
        if (!this.dom.gameScreen.classList.contains('active') || this.game.type !== 'endless') {
          this.requireSession(() => this.startEndlessMode(true));
        }
        return;
      }
      if (sub === 'wrongbook') {
        if (!this.dom.gameScreen.classList.contains('active') || this.game.type !== 'wrongbook') {
          this.requireSession(() => this.startWrongBookMode(true));
        }
        return;
      }
    }

    // Returning to a home tab (close game screen if open)
    if (this.dom.gameScreen.classList.contains('active')) {
      this.stopTimer();
      this.dom.gameScreen.classList.remove('active');
      this.dom.homeScreen.classList.add('active');
      if (this.dom.resultDialog.open) this.dom.resultDialog.close();
      this.renderAll();
    }

    const targetTab = tabMap[parts[0]] || 'tab-play';
    this.switchTab(targetTab, false);
  }

  switchTab(tabId, updateHash = true) {
    document.querySelectorAll('.nav-tab').forEach(b => b.classList.toggle('active', b.dataset.tab === tabId));
    document.querySelectorAll('.tab-pane').forEach(p => p.classList.toggle('active', p.id === tabId));

    if (updateHash) {
      const reverseMap = {
        'tab-play': '/play',
        'tab-ai': '/ai',
        'tab-wrongbook': '/wrongbook',
        'tab-leaderboard': '/leaderboard',
        'tab-profile': '/profile',
      };
      this.setRouteHash(reverseMap[tabId] || '/play');
    }

    if (tabId === 'tab-ai') {
      if (this.aiHistory.length === 0) this.initAiWelcome();
      setTimeout(() => this.dom.aiChatInput?.focus(), 60);
    } else if (tabId === 'tab-wrongbook') this.renderWrongBook();
    else if (tabId === 'tab-leaderboard') this.loadLeaderboard();
    else if (tabId === 'tab-profile') this.renderShopAndAchievements();
  }

  // ==========================================================================
  // Auth Flow (Guest + Register + Login + Guest Upgrade)
  // ==========================================================================
  requireSession(actionFn) {
    if (this.user) {
      actionFn();
      return;
    }
    this.pendingAction = actionFn;
    this.openAuthDialog('login');
  }

  openAuthDialog(mode = 'login') {
    this.setAuthMode(mode);
    this.dom.authErrorMsg.classList.add('hidden');
    this.dom.authForm.reset();
    this.dom.authDialog.showModal();
  }

  setAuthMode(mode) {
    this.authMode = mode;
    const isUpgrade = mode === 'upgrade';
    const isRegister = mode === 'register' || isUpgrade;

    this.dom.authTabs.classList.toggle('hidden', isUpgrade);
    this.dom.guestDivider.classList.toggle('hidden', isUpgrade);
    this.dom.guestLoginBtn.classList.toggle('hidden', isUpgrade);
    this.dom.authNicknameWrap.classList.toggle('hidden', !isRegister);
    this.dom.authPassword.setAttribute('autocomplete', isRegister ? 'new-password' : 'current-password');

    document.querySelectorAll('[data-auth-mode]').forEach(b => {
      b.classList.toggle('active', b.dataset.authMode === mode);
    });

    if (isUpgrade) {
      this.dom.authDialogTitle.textContent = '绑定正式账号';
      this.dom.authDialogSub.textContent = '当前游客的所有积分、图鉴、错题本和成就都将完整保留';
      this.dom.authSubmitBtn.textContent = '确认绑定并领取 50 文墨币';
    } else if (mode === 'register') {
      this.dom.authDialogTitle.textContent = '注册翰林账号';
      this.dom.authDialogSub.textContent = '注册即赠 130 文墨币，支持任何设备登录同步进度';
      this.dom.authSubmitBtn.textContent = '立即注册';
    } else {
      this.dom.authDialogTitle.textContent = '欢迎来到翰林文苑';
      this.dom.authDialogSub.textContent = '登录已有账号同步进度，或一键游客免注册畅玩';
      this.dom.authSubmitBtn.textContent = '登录';
    }
  }

  async handleAuthSubmit(e) {
    e.preventDefault();
    this.dom.authErrorMsg.classList.add('hidden');
    const username = this.dom.authUsername.value.trim();
    const password = this.dom.authPassword.value;
    const nickname = this.dom.authNickname.value.trim();

    this.dom.authSubmitBtn.disabled = true;
    try {
      let res;
      if (this.authMode === 'login') {
        res = await this.api.post('/api/auth/login', { username, password });
        this.toast(`欢迎回来，${res.user.nickname}`);
      } else {
        res = await this.api.post('/api/auth/register', {
          username,
          password,
          nickname,
          upgradeGuest: this.authMode === 'upgrade',
        });
        this.toast(res.upgraded ? '账号绑定成功！进度已完整保留' : `注册成功，欢迎 ${res.user.nickname}`);
      }
      this.user = res.user;
      this.dom.authDialog.close();
      await this.refreshDailyInfo();
      this.renderAll();
      if (this.pendingAction) {
        const fn = this.pendingAction;
        this.pendingAction = null;
        fn();
      }
    } catch (err) {
      this.dom.authErrorMsg.textContent = err.message;
      this.dom.authErrorMsg.classList.remove('hidden');
    } finally {
      this.dom.authSubmitBtn.disabled = false;
    }
  }

  async handleGuestLogin() {
    this.dom.guestLoginBtn.disabled = true;
    try {
      const res = await this.api.post('/api/auth/guest', {});
      this.user = res.user;
      this.dom.authDialog.close();
      this.toast(`已进入游客模式 (${this.user.nickname})，随时可绑定账号`);
      await this.refreshDailyInfo();
      this.renderAll();
      if (this.pendingAction) {
        const fn = this.pendingAction;
        this.pendingAction = null;
        fn();
      }
    } catch (err) {
      this.toast(err.message);
    } finally {
      this.dom.guestLoginBtn.disabled = false;
    }
  }

  openProfileDialog() {
    if (!this.user) return;
    const u = this.user;
    this.dom.profileSealLg.textContent = u.avatar || '墨';
    this.dom.profileNicknameDisplay.textContent = u.nickname;
    this.dom.profileAccountType.textContent = u.isGuest ? '游客' : `@${u.username}`;
    this.dom.profileAccountType.className = `user-badge${u.isGuest ? '' : ' member'}`;
    this.dom.profileRankDetail.textContent = `${u.rank.title} · ${u.xp} 经验`;

    const acc = u.totalAnswered > 0 ? Math.round((u.totalCorrect / u.totalAnswered) * 100) : 0;
    this.dom.statGames.textContent = u.gamesPlayed;
    this.dom.statAcc.textContent = `${acc}%`;
    this.dom.statCodex.textContent = Object.keys(u.codex || {}).length;
    this.dom.statDaily.textContent = `${u.dailyStreak || 0}天`;

    this.dom.profileNicknameInput.value = u.nickname;
    this.dom.profileUpgradeBtn.classList.toggle('hidden', !u.isGuest);

    this.selectedAvatar = u.avatar || '墨';
    this.dom.avatarPicker.innerHTML = '';
    this.meta.avatars.forEach(av => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `avatar-opt${av === this.selectedAvatar ? ' selected' : ''}`;
      btn.textContent = av;
      btn.addEventListener('click', () => {
        this.selectedAvatar = av;
        this.dom.profileSealLg.textContent = av;
        this.dom.avatarPicker.querySelectorAll('.avatar-opt').forEach(b => b.classList.remove('selected'));
        btn.classList.add('selected');
      });
      this.dom.avatarPicker.appendChild(btn);
    });

    this.dom.profileDialog.showModal();
  }

  async handleProfileSave(e) {
    e.preventDefault();
    const nickname = this.dom.profileNicknameInput.value.trim();
    if (!nickname) return;
    try {
      const res = await this.api.post('/api/profile/update', {
        nickname,
        avatar: this.selectedAvatar,
      });
      this.user = res.user;
      this.dom.profileDialog.close();
      this.renderAll();
      this.toast('资料已更新');
    } catch (err) {
      this.toast(err.message);
    }
  }

  async handleLogout() {
    try {
      await this.api.post('/api/auth/logout', {});
    } catch {}
    this.api.setToken(null);
    this.user = null;
    this.dom.profileDialog.close();
    this.renderAll();
    this.toast('已退出当前账号');
  }

  // ==========================================================================
  // Rendering Home, Codex, Wrongbook, Leaderboard, Shop
  // ==========================================================================
  async refreshDailyInfo() {
    try {
      this.dailyInfo = await this.api.get('/api/daily');
    } catch {}
  }

  renderAll() {
    this.renderHeader();
    this.renderHomeStats();
    if (this.aiHistory.length === 0) this.initAiWelcome();
    this.renderWrongBook();
    this.renderShopAndAchievements();
  }

  renderHeader() {
    const u = this.user;
    if (!u) {
      this.dom.headerAvatar.textContent = '墨';
      this.dom.headerNickname.textContent = '未登录';
      this.dom.headerBadge.textContent = '游客/账号';
      this.dom.headerBadge.className = 'user-badge';
      this.dom.headerRank.textContent = '点击开始研习';
      this.dom.headerXpFill.style.width = '0%';
      this.dom.headerCoins.textContent = '0';
      this.dom.headerAuthBtn.textContent = '登录 / 游客';
      this.dom.guestBanner.classList.add('hidden');
      return;
    }

    this.dom.headerAvatar.textContent = u.avatar || '墨';
    this.dom.headerNickname.textContent = u.nickname;
    this.dom.headerBadge.textContent = u.isGuest ? '游客' : '正式学者';
    this.dom.headerBadge.className = `user-badge${u.isGuest ? '' : ' member'}`;
    this.dom.headerRank.textContent = `Lv.${u.rank.level} ${u.rank.title}`;
    const span = Math.max(1, u.rank.nextMinXp - u.rank.currentMinXp);
    const pct = u.rank.nextTitle ? Math.min(100, Math.round(((u.xp - u.rank.currentMinXp) / span) * 100)) : 100;
    this.dom.headerXpFill.style.width = `${pct}%`;
    this.dom.headerCoins.textContent = u.coins;
    this.dom.headerAuthBtn.textContent = u.isGuest ? '绑定账号' : '名帖';
    this.dom.guestBanner.classList.toggle('hidden', !u.isGuest);
  }

  renderHomeStats() {
    const u = this.user;
    for (let i = 1; i <= 5; i++) {
      const el = document.getElementById(`score-tier-${i}`);
      const best = u?.tierScores?.[String(i)] || 0;
      if (el) {
        el.textContent = `最高 ${best} 分`;
        el.classList.toggle('has-score', best > 0);
      }
    }

    // Daily status
    if (this.dailyInfo) {
      if (this.dailyInfo.completed && this.dailyInfo.myRecord) {
        this.dom.dailyStatusTag.textContent = `今日 ${this.dailyInfo.myRecord.score} 分`;
      } else {
        this.dom.dailyStatusTag.textContent = `${this.dailyInfo.date.slice(5)} · 10 题`;
      }
      this.dom.dailyDescText.textContent = `今日已有 ${this.dailyInfo.participantCount} 位学者应战 · 连续签到 ${u?.dailyStreak || 0} 天`;
    }

    // Endless status
    this.dom.endlessBestTag.textContent = `最高 ${u?.endlessBestCount || 0} 题`;

    // Wrongbook quick banner & badge
    const wbCount = u?.wrongBook?.length || 0;
    this.dom.wrongbookQuickCount.textContent = wbCount;
    this.dom.wrongbookQuickBanner.classList.toggle('hidden', wbCount === 0);
    this.dom.navWrongBadge.textContent = wbCount > 99 ? '99+' : String(wbCount);
    this.dom.navWrongBadge.classList.toggle('hidden', wbCount === 0);
  }

  initAiWelcome() {
    const name = this.user ? `${this.user.nickname}，` : '';
    this.aiHistory = [
      {
        role: 'assistant',
        content: `${name}你好！我是翰林文苑 AI 学习助手。\n\n你可以直接输入成语、诗句或诗人名向我提问，也可以点击下方快捷指令进行错题辅导、飞花令对答或成语接龙。`,
      },
    ];
    this.renderAiMessages();
  }

  renderAiMessages(showTyping = false) {
    const frag = document.createDocumentFragment();
    const userAvatar = this.user?.avatar || '我';
    this.aiHistory.forEach(msg => {
      const row = document.createElement('div');
      row.className = `ai-msg-row ${msg.role}`;
      const avatar = document.createElement('div');
      avatar.className = 'ai-avatar';
      avatar.textContent = msg.role === 'user' ? userAvatar : '师';
      const bubble = document.createElement('div');
      bubble.className = 'ai-bubble';
      bubble.textContent = msg.content;
      row.appendChild(avatar);
      row.appendChild(bubble);
      frag.appendChild(row);
    });

    if (showTyping) {
      const row = document.createElement('div');
      row.className = 'ai-msg-row assistant typing';
      row.innerHTML = '<div class="ai-avatar">师</div><div class="ai-bubble">正在翻阅典籍思考中...</div>';
      frag.appendChild(row);
    }

    this.dom.aiMessages.innerHTML = '';
    this.dom.aiMessages.appendChild(frag);
    this.dom.aiMessages.scrollTop = this.dom.aiMessages.scrollHeight;
  }

  async sendAiMessage(text) {
    this.aiBusy = true;
    this.dom.aiSendBtn.disabled = true;
    this.aiHistory.push({ role: 'user', content: text });
    this.renderAiMessages(true);

    try {
      const res = await this.api.post('/api/ai/chat', {
        message: text,
        history: this.aiHistory.slice(-8),
      });
      this.aiHistory.push({ role: 'assistant', content: res.reply || '抱歉，刚才走神了，请再问一次。' });
      this.audio.play('pickup');
    } catch (err) {
      this.aiHistory.push({ role: 'assistant', content: `暂时无法回复：${err.message}` });
    } finally {
      this.aiBusy = false;
      this.dom.aiSendBtn.disabled = false;
      this.renderAiMessages(false);
    }
  }

  renderWrongBook() {
    const ids = this.user?.wrongBook || [];
    this.dom.wrongbookSub.textContent = ids.length > 0
      ? `共 ${ids.length} 道待巩固词句，重练答对后自动移出`
      : '目前暂无错题，保持全胜！';
    this.dom.tabWrongbookPracticeBtn.disabled = ids.length === 0;

    if (ids.length === 0) {
      this.dom.wrongbookList.innerHTML = '<div class="empty-state">📕 错题本空空如也，继续挑战积累吧</div>';
      return;
    }

    const frag = document.createDocumentFragment();
    ids.forEach(qid => {
      const q = this.bankById.get(qid);
      if (!q) return;
      const card = document.createElement('div');
      card.className = 'wb-card';
      const fullTitle = q.type === 'poetry' ? `${q.prompt}，${q.text}` : q.text;
      card.innerHTML = `
        <div class="codex-top">
          <span class="codex-text">${this.escapeHtml(fullTitle)}</span>
          <button type="button" class="mini-secondary-btn" data-remove-wb="${q.id}">已掌握</button>
        </div>
        <div class="codex-pinyin">${this.escapeHtml(q.pinyin)} · ${this.escapeHtml(q.source)}</div>
        <div class="codex-clue">${this.escapeHtml(q.clue)}</div>
      `;
      card.querySelector('[data-remove-wb]').addEventListener('click', async () => {
        try {
          const res = await this.api.post('/api/game/wrongbook/remove', { questionId: q.id });
          this.user = res.user;
          this.renderAll();
          this.toast('已移出错题本');
        } catch (err) {
          this.toast(err.message);
        }
      });
      frag.appendChild(card);
    });
    this.dom.wrongbookList.innerHTML = '';
    this.dom.wrongbookList.appendChild(frag);
  }

  async loadLeaderboard() {
    this.dom.leaderboardList.innerHTML = '<div class="empty-state">正在加载榜单...</div>';
    try {
      const data = await this.api.get(`/api/leaderboard?type=${this.currentBoardType}`);
      const entries = data.entries || [];
      if (entries.length === 0) {
        this.dom.leaderboardList.innerHTML = '<div class="empty-state">榜单虚位以待，快来拿下榜首！</div>';
        return;
      }
      const frag = document.createDocumentFragment();
      entries.forEach((row, idx) => {
        const div = document.createElement('div');
        const isMe = this.user && row.userId === this.user.id;
        div.className = `lb-row${isMe ? ' me' : ''}`;
        const rankCls = idx === 0 ? 'top-1' : idx === 1 ? 'top-2' : idx === 2 ? 'top-3' : '';
        const medal = idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : `${idx + 1}`;
        div.innerHTML = `
          <div class="lb-rank ${rankCls}">${medal}</div>
          <div class="user-seal" style="width:32px;height:32px;font-size:15px;">${this.escapeHtml(row.avatar)}</div>
          <div class="lb-info">
            <div class="lb-name">
              <span>${this.escapeHtml(row.nickname)}</span>
              <span class="user-badge${row.isGuest ? '' : ' member'}">${row.isGuest ? '游客' : row.rankTitle}</span>
            </div>
            <div class="lb-sub">${this.escapeHtml(row.subLabel)}</div>
          </div>
          <div class="lb-score">${this.escapeHtml(row.primaryLabel)}</div>
        `;
        frag.appendChild(div);
      });
      this.dom.leaderboardList.innerHTML = '';
      this.dom.leaderboardList.appendChild(frag);
    } catch (err) {
      this.dom.leaderboardList.innerHTML = `<div class="empty-state">加载失败：${this.escapeHtml(err.message)}</div>`;
    }
  }

  renderShopAndAchievements() {
    // Shop
    const props = this.user?.props || { hint: 0, freeze: 0, eliminate: 0 };
    const items = Object.values(this.meta.shopItems || {});
    const shopFrag = document.createDocumentFragment();
    items.forEach(item => {
      const card = document.createElement('div');
      card.className = 'shop-card';
      card.innerHTML = `
        <div class="shop-icon">${item.icon}</div>
        <div class="shop-name">${this.escapeHtml(item.name)}</div>
        <div class="shop-desc">${this.escapeHtml(item.desc)}</div>
        <div class="shop-owned">当前拥有：${props[item.id] || 0}</div>
        <button type="button" class="mini-primary-btn">🪙 ${item.price} 购买</button>
      `;
      card.querySelector('button').addEventListener('click', () => this.buyShopItem(item.id));
      shopFrag.appendChild(card);
    });
    this.dom.shopGrid.innerHTML = '';
    this.dom.shopGrid.appendChild(shopFrag);

    // Achievements
    const unlockedSet = new Set(this.user?.achievements || []);
    const achFrag = document.createDocumentFragment();
    (this.meta.achievementsDef || []).forEach(a => {
      const unlocked = unlockedSet.has(a.id);
      const card = document.createElement('div');
      card.className = `ach-card${unlocked ? ' unlocked' : ''}`;
      card.innerHTML = `
        <div class="ach-icon">${a.icon}</div>
        <div>
          <div class="ach-name">${this.escapeHtml(a.name)} ${unlocked ? '✓' : ''}</div>
          <div class="ach-desc">${this.escapeHtml(a.desc)} · 奖励 ${a.reward} 币</div>
        </div>
      `;
      achFrag.appendChild(card);
    });
    this.dom.achievementsGrid.innerHTML = '';
    this.dom.achievementsGrid.appendChild(achFrag);
  }

  async buyShopItem(itemId) {
    if (!this.user) {
      this.openAuthDialog('login');
      return;
    }
    try {
      const res = await this.api.post('/api/shop/buy', { itemId, qty: 1 });
      this.user = res.user;
      this.audio.play('prop');
      this.renderAll();
      this.toast('道具补给成功！');
    } catch (err) {
      this.toast(err.message);
    }
  }

  // ==========================================================================
  // Game Modes Initialization
  // ==========================================================================
  startClassicMode(mode, fromHash = false) {
    const cfg = this.modeConfigs[mode];
    let pool = this.bank.filter(q => q.level === mode);
    if (this.topicFilter !== 'all') {
      pool = pool.filter(q => q.type === this.topicFilter);
    }
    const questions = this.shuffle([...pool]).slice(0, cfg.count);
    if (questions.length === 0) {
      this.toast('当前筛选条件下暂无题目');
      return;
    }
    const slugs = { 1: 'easy', 2: 'normal', 3: 'hard', 4: 'super-hard', 5: 'extreme' };
    if (!fromHash) this.setRouteHash(`/play/${slugs[mode] || mode}`);
    this.initGameSession({ type: 'classic', mode, questions, label: cfg.name });
  }

  async startDailyMode(fromHash = false) {
    await this.refreshDailyInfo();
    const ids = this.dailyInfo?.questionIds || [];
    const questions = ids.map(id => this.bankById.get(id)).filter(Boolean);
    if (questions.length === 0) {
      this.toast('每日题卷加载失败，请稍后重试');
      return;
    }
    if (!fromHash) this.setRouteHash('/play/daily');
    this.initGameSession({ type: 'daily', mode: 3, questions, label: '每日一战' });
  }

  startEndlessMode(fromHash = false) {
    // Order by ascending difficulty L1 -> L5 shuffled within each tier
    const questions = [];
    for (let lvl = 1; lvl <= 5; lvl++) {
      questions.push(...this.shuffle(this.bank.filter(q => q.level === lvl)));
    }
    if (!fromHash) this.setRouteHash('/play/endless');
    this.initGameSession({ type: 'endless', mode: 1, questions, label: '无尽飞花令' });
  }

  startWrongBookMode(fromHash = false) {
    const ids = this.user?.wrongBook || [];
    const questions = this.shuffle(ids.map(id => this.bankById.get(id)).filter(Boolean));
    if (questions.length === 0) {
      this.toast('错题本为空，无需重练');
      return;
    }
    if (!fromHash) this.setRouteHash('/play/wrongbook');
    this.initGameSession({ type: 'wrongbook', mode: 2, questions, label: '错题重练' });
  }

  initGameSession({ type, mode, questions, label }) {
    this.audio.play('pickup');
    const props = this.user?.props || { hint: 3, freeze: 2, eliminate: 2 };
    this.game = {
      type,
      mode,
      questions,
      index: 0,
      current: null,
      options: [],
      filledSlots: {},
      score: 0,
      streak: 0,
      maxStreak: 0,
      correctCount: 0,
      totalAnswered: 0,
      lives: 3,
      startTime: Date.now(),
      timer: 30,
      timerMax: 30,
      timerInterval: null,
      locked: false,
      correctIds: [],
      wrongIds: [],
      propsLeft: { hint: props.hint || 0, freeze: props.freeze || 0, eliminate: props.eliminate || 0 },
      propsUsed: { hint: 0, freeze: 0, eliminate: 0 },
      eliminatedThisQ: false,
    };

    this.dom.homeScreen.classList.remove('active');
    this.dom.gameScreen.classList.add('active');
    this.dom.modeDisplayPill.textContent = label;

    const isEndless = type === 'endless';
    this.dom.livesBlock.classList.toggle('hidden', !isEndless);
    this.dom.totalSlash.classList.toggle('hidden', isEndless);
    this.dom.totalCountNum.classList.toggle('hidden', isEndless);
    this.dom.progressLabel.textContent = isEndless ? '已闯' : '题数';
    this.dom.totalCountNum.textContent = questions.length;

    this.updateGameHud();
    this.loadQuestion(0);
  }

  getActiveQuestionConfig() {
    if (this.game.type === 'classic') return this.modeConfigs[this.game.mode];
    if (this.game.type === 'daily') {
      const lvl = this.game.current?.level || 2;
      return { optionsCount: Math.min(10, 4 + lvl), timeLimit: Math.max(12, 26 - lvl * 2), inferno: false };
    }
    if (this.game.type === 'endless') {
      const qIdx = this.game.index;
      const tier = Math.min(5, Math.floor(qIdx / 6) + 1);
      return {
        optionsCount: Math.min(12, 4 + tier * 2 - 2),
        timeLimit: Math.max(8, 25 - tier * 3),
        inferno: tier >= 5,
      };
    }
    return { optionsCount: 6, timeLimit: 25, inferno: false };
  }

  loadQuestion(idx) {
    if (idx >= this.game.questions.length || (this.game.type === 'endless' && this.game.lives <= 0)) {
      this.finishGame();
      return;
    }

    this.game.index = idx;
    this.game.current = this.game.questions[idx];
    this.game.filledSlots = {};
    this.game.locked = false;
    this.game.eliminatedThisQ = false;

    const q = this.game.current;
    const isPoetry = q.type === 'poetry';

    this.dom.currentIndexNum.textContent = this.game.type === 'endless' ? idx + 1 : idx + 1;
    this.dom.questionTypePill.textContent = isPoetry ? '诗词对句' : '成语推演';

    if (isPoetry) {
      this.dom.poetryPromptWrap.classList.remove('hidden');
      this.dom.idiomSourceWrap.classList.add('hidden');
      this.dom.poetryPromptText.textContent = q.prompt || '';
      this.dom.poetrySourceText.textContent = q.source || '';
    } else {
      this.dom.poetryPromptWrap.classList.add('hidden');
      this.dom.idiomSourceWrap.classList.remove('hidden');
      this.dom.idiomSourceText.textContent = q.source || '古籍典故';
    }

    this.dom.pinyinDisplay.textContent = q.pinyin || '';
    this.dom.clueText.textContent = q.clue || '';

    this.renderSlots();
    this.generateOptions();
    this.renderOptions();
    this.updateGameHud();
    this.startTimer();
  }

  renderSlots() {
    const q = this.game.current;
    const text = q.text;
    const blanks = q.blanks || [];
    this.dom.slotsContainer.innerHTML = '';
    this.dom.slotsContainer.className = 'slots-row';
    if (text.length === 5) this.dom.slotsContainer.classList.add('len-5');
    else if (text.length >= 7) this.dom.slotsContainer.classList.add('len-7');

    for (let i = 0; i < text.length; i++) {
      const slot = document.createElement('div');
      slot.className = 'char-slot';
      slot.dataset.slotIdx = i;

      if (blanks.includes(i)) {
        slot.classList.add('blank');
        slot.addEventListener('dragover', e => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; });
        slot.addEventListener('dragenter', e => { e.preventDefault(); slot.classList.add('drag-over'); });
        slot.addEventListener('dragleave', () => slot.classList.remove('drag-over'));
        slot.addEventListener('drop', e => {
          e.preventDefault();
          slot.classList.remove('drag-over');
          const optId = e.dataTransfer.getData('text/plain');
          if (optId) this.placeOptionIntoSlot(optId, i);
        });
        slot.addEventListener('click', () => {
          if (!this.game.locked && this.game.filledSlots[i]) {
            this.audio.play('pickup');
            this.removeOptionFromSlot(i);
          }
        });
      } else {
        slot.classList.add('fixed');
        slot.textContent = text[i];
      }
      this.dom.slotsContainer.appendChild(slot);
    }
  }

  generateOptions() {
    const q = this.game.current;
    const blanks = q.blanks || [];
    const cfg = this.getActiveQuestionConfig();
    const correctChars = blanks.map(idx => q.text[idx]);
    const usedChars = new Set(correctChars);
    const distractors = [];

    for (const ch of this.shuffle([...this.distractorPool])) {
      if (!usedChars.has(ch)) {
        distractors.push(ch);
        usedChars.add(ch);
        if (distractors.length >= cfg.optionsCount - correctChars.length) break;
      }
    }

    const mixed = this.shuffle([...correctChars, ...distractors]);
    this.game.options = mixed.map((ch, idx) => ({
      id: `opt_${idx}`,
      char: ch,
      used: false,
      eliminated: false,
    }));
  }

  renderOptions() {
    this.dom.optionsContainer.innerHTML = '';
    this.game.options.forEach(opt => {
      const tile = document.createElement('button');
      tile.type = 'button';
      tile.className = 'option-tile';
      tile.id = opt.id;
      tile.textContent = opt.char;
      tile.draggable = !opt.used && !opt.eliminated;
      if (opt.used) tile.classList.add('used');
      if (opt.eliminated) tile.classList.add('eliminated');

      tile.addEventListener('dragstart', e => {
        if (opt.used || opt.eliminated || this.game.locked) { e.preventDefault(); return; }
        this.audio.play('pickup');
        e.dataTransfer.setData('text/plain', opt.id);
      });
      tile.addEventListener('click', () => {
        if (opt.used || opt.eliminated || this.game.locked) return;
        this.autoPlaceOption(opt.id);
      });
      this.dom.optionsContainer.appendChild(tile);
    });
  }

  selectOptionByIndex(idx) {
    if (this.game.locked) return;
    const opt = this.game.options[idx];
    if (opt && !opt.used && !opt.eliminated) this.autoPlaceOption(opt.id);
  }

  autoPlaceOption(optId) {
    const blanks = this.game.current.blanks || [];
    for (const blankIdx of blanks) {
      if (!this.game.filledSlots[blankIdx]) {
        this.placeOptionIntoSlot(optId, blankIdx);
        return;
      }
    }
  }

  placeOptionIntoSlot(optId, slotIdx) {
    if (this.game.locked) return;
    const option = this.game.options.find(o => o.id === optId);
    if (!option || option.used || option.eliminated) return;

    if (this.game.filledSlots[slotIdx]) {
      this.removeOptionFromSlot(slotIdx, false);
    }

    option.used = true;
    this.game.filledSlots[slotIdx] = { char: option.char, optId: option.id };
    this.audio.play('snap');

    const slotEl = this.dom.slotsContainer.querySelector(`.char-slot[data-slot-idx="${slotIdx}"]`);
    if (slotEl) {
      slotEl.textContent = option.char;
      slotEl.classList.add('filled');
    }
    const tileEl = document.getElementById(optId);
    if (tileEl) {
      tileEl.classList.add('used');
      tileEl.draggable = false;
    }

    const blanks = this.game.current.blanks || [];
    if (blanks.every(i => this.game.filledSlots[i])) {
      this.validateAnswer();
    }
  }

  removeOptionFromSlot(slotIdx, playSound = true) {
    const filled = this.game.filledSlots[slotIdx];
    if (!filled) return;
    const opt = this.game.options.find(o => o.id === filled.optId);
    if (opt) {
      opt.used = false;
      const tileEl = document.getElementById(opt.id);
      if (tileEl) {
        tileEl.classList.remove('used');
        tileEl.draggable = true;
      }
    }
    delete this.game.filledSlots[slotIdx];
    const slotEl = this.dom.slotsContainer.querySelector(`.char-slot[data-slot-idx="${slotIdx}"]`);
    if (slotEl) {
      slotEl.textContent = '';
      slotEl.classList.remove('filled');
    }
    if (playSound) this.audio.play('pickup');
  }

  clearFilledSlots() {
    if (this.game.locked) return;
    let any = false;
    for (const idx of this.game.current.blanks || []) {
      if (this.game.filledSlots[idx]) {
        this.removeOptionFromSlot(idx, false);
        any = true;
      }
    }
    if (any) this.audio.play('pickup');
  }

  // Tactical Props
  useHintProp() {
    if (this.game.locked) return;
    if (this.game.propsLeft.hint <= 0) {
      this.toast('锦囊提示已用完，可在「行囊」使用文墨币购买');
      return;
    }
    const q = this.game.current;
    const targetBlank = (q.blanks || []).find(idx => !this.game.filledSlots[idx] || this.game.filledSlots[idx].char !== q.text[idx]);
    if (targetBlank === undefined) return;
    const targetChar = q.text[targetBlank];
    const opt = this.game.options.find(o => o.char === targetChar && !o.used && !o.eliminated);
    if (!opt) return;

    this.game.propsLeft.hint--;
    this.game.propsUsed.hint++;
    this.audio.play('prop');
    this.updateGameHud();
    this.placeOptionIntoSlot(opt.id, targetBlank);
  }

  useFreezeProp() {
    if (this.game.locked) return;
    if (this.game.propsLeft.freeze <= 0) {
      this.toast('凝时沙漏已用完，可在「行囊」购买');
      return;
    }
    this.game.propsLeft.freeze--;
    this.game.propsUsed.freeze++;
    this.game.timer += 10;
    this.game.timerMax = Math.max(this.game.timerMax, this.game.timer);
    this.audio.play('prop');
    this.updateTimerDisplay();
    this.updateGameHud();
    this.toast('⏳ 凝时生效：倒计时 +10 秒');
  }

  useEliminateProp() {
    if (this.game.locked || this.game.eliminatedThisQ) return;
    if (this.game.propsLeft.eliminate <= 0) {
      this.toast('排谬去伪已用完，可在「行囊」购买');
      return;
    }
    const q = this.game.current;
    const correctSet = new Set((q.blanks || []).map(i => q.text[i]));
    const wrongOpts = this.game.options.filter(o => !o.used && !o.eliminated && !correctSet.has(o.char));
    if (wrongOpts.length === 0) return;

    const toElim = this.shuffle(wrongOpts).slice(0, Math.max(1, Math.floor(wrongOpts.length / 2)));
    toElim.forEach(o => {
      o.eliminated = true;
      const el = document.getElementById(o.id);
      if (el) el.classList.add('eliminated');
    });

    this.game.eliminatedThisQ = true;
    this.game.propsLeft.eliminate--;
    this.game.propsUsed.eliminate++;
    this.audio.play('prop');
    this.updateGameHud();
    this.toast(`✂️ 已排除 ${toElim.length} 个干扰字`);
  }

  skipQuestion() {
    if (this.game.locked) return;
    this.game.locked = true;
    this.stopTimer();
    this.audio.play('wrong');
    this.game.streak = 0;
    this.game.totalAnswered++;
    this.game.wrongIds.push(this.game.current.id);
    if (this.game.type === 'endless') this.game.lives--;
    this.updateGameHud();
    this.toast(`正解：${this.game.current.text}`);
    setTimeout(() => this.loadQuestion(this.game.index + 1), 650);
  }

  validateAnswer() {
    const q = this.game.current;
    const ok = (q.blanks || []).every(idx => this.game.filledSlots[idx]?.char === q.text[idx]);
    if (ok) this.handleCorrect();
    else this.handleWrong();
  }

  handleCorrect() {
    this.game.locked = true;
    this.stopTimer();
    this.audio.play('correct', this.game.streak);

    this.dom.slotsContainer.querySelectorAll('.char-slot').forEach(s => s.classList.add('correct'));

    const timeBonus = Math.round(this.game.timer * 4);
    const streakBonus = this.game.streak * 12;
    const earned = 100 + timeBonus + streakBonus;

    this.game.score += earned;
    this.game.streak++;
    if (this.game.streak > this.game.maxStreak) this.game.maxStreak = this.game.streak;
    this.game.correctCount++;
    this.game.totalAnswered++;
    this.game.correctIds.push(this.game.current.id);

    this.updateGameHud();

    setTimeout(() => this.loadQuestion(this.game.index + 1), 560);
  }

  handleWrong() {
    this.audio.play('wrong');
    this.game.streak = 0;

    const blanks = this.game.current.blanks || [];
    blanks.forEach(idx => {
      const el = this.dom.slotsContainer.querySelector(`.char-slot[data-slot-idx="${idx}"]`);
      if (el) el.classList.add('wrong');
    });

    const cfg = this.getActiveQuestionConfig();
    if (cfg.inferno) {
      this.game.timer = Math.max(0, this.game.timer - 2);
      this.updateTimerDisplay();
    }

    if (this.game.type === 'endless') {
      this.game.lives--;
      this.updateGameHud();
      if (this.game.lives <= 0) {
        this.game.locked = true;
        this.stopTimer();
        this.game.totalAnswered++;
        this.game.wrongIds.push(this.game.current.id);
        this.toast(`红心耗尽 · 正解：${this.game.current.text}`);
        setTimeout(() => this.finishGame(), 700);
        return;
      }
    }

    this.updateGameHud();
    setTimeout(() => {
      blanks.forEach(idx => {
        const el = this.dom.slotsContainer.querySelector(`.char-slot[data-slot-idx="${idx}"]`);
        if (el) el.classList.remove('wrong');
        this.removeOptionFromSlot(idx, false);
      });
    }, 430);
  }

  startTimer() {
    this.stopTimer();
    const cfg = this.getActiveQuestionConfig();
    this.game.timer = cfg.timeLimit;
    this.game.timerMax = cfg.timeLimit;
    this.updateTimerDisplay();

    this.game.timerInterval = setInterval(() => {
      this.game.timer -= 0.1;
      if (this.game.timer <= 0) {
        this.game.timer = 0;
        this.updateTimerDisplay();
        this.handleTimeout();
      } else {
        this.updateTimerDisplay();
      }
    }, 100);
  }

  stopTimer() {
    if (this.game.timerInterval) {
      clearInterval(this.game.timerInterval);
      this.game.timerInterval = null;
    }
  }

  updateTimerDisplay() {
    const rounded = Math.ceil(this.game.timer);
    this.dom.timerDisplay.textContent = `${rounded}s`;
    const ratio = Math.max(0, Math.min(1, this.game.timer / this.game.timerMax));
    this.dom.timeBarFill.style.width = `${ratio * 100}%`;

    if (ratio <= 0.25) {
      this.dom.timerDisplay.className = 'metric-val timer-val danger';
      this.dom.timeBarFill.className = 'progress-fill danger';
    } else if (ratio <= 0.5) {
      this.dom.timerDisplay.className = 'metric-val timer-val warning';
      this.dom.timeBarFill.className = 'progress-fill warning';
    } else {
      this.dom.timerDisplay.className = 'metric-val timer-val';
      this.dom.timeBarFill.className = 'progress-fill';
    }
  }

  handleTimeout() {
    if (this.game.locked) return;
    this.game.locked = true;
    this.stopTimer();
    this.audio.play('wrong');
    this.game.streak = 0;
    this.game.totalAnswered++;
    this.game.wrongIds.push(this.game.current.id);
    if (this.game.type === 'endless') this.game.lives--;
    this.updateGameHud();

    this.dom.slotsContainer.querySelectorAll('.char-slot.blank').forEach(s => s.classList.add('wrong'));
    this.toast(`超时 · 正解：${this.game.current.text}`);
    setTimeout(() => this.loadQuestion(this.game.index + 1), 700);
  }

  updateGameHud() {
    this.dom.scoreDisplay.textContent = this.game.score;
    this.dom.streakBlock.classList.toggle('hidden', this.game.streak < 2);
    this.dom.streakDisplay.textContent = `⚡ ${this.game.streak}`;
    this.dom.livesDisplay.textContent = '❤️'.repeat(Math.max(0, this.game.lives)) + '🖤'.repeat(Math.max(0, 3 - this.game.lives));

    this.dom.propHintCount.textContent = this.game.propsLeft.hint;
    this.dom.propFreezeCount.textContent = this.game.propsLeft.freeze;
    this.dom.propEliminateCount.textContent = this.game.propsLeft.eliminate;
    this.dom.eliminateBtn.disabled = this.game.eliminatedThisQ || this.game.propsLeft.eliminate <= 0;
  }

  async finishGame() {
    this.stopTimer();
    this.audio.play('victory');

    const totalQ = Math.max(1, this.game.totalAnswered);
    const accuracy = Math.round((this.game.correctCount / totalQ) * 100);
    const elapsedSec = Math.max(1, Math.round((Date.now() - this.game.startTime) / 1000));
    const avgTime = (elapsedSec / totalQ).toFixed(1);

    this.dom.modalScore.textContent = this.game.score;
    this.dom.modalAccuracy.textContent = `${accuracy}%`;
    this.dom.modalStreak.textContent = `${this.game.maxStreak} 连胜`;
    this.dom.modalTimeAvg.textContent = `${avgTime}s`;

    let rankName = '初学笃行 · 秀才及第';
    if (accuracy >= 95 && this.game.score >= 1600) rankName = '文曲星宿 · 翰林院大学士';
    else if (accuracy >= 85) rankName = '博闻强识 · 词林硕学';
    else if (accuracy >= 70) rankName = '才思敏捷 · 举人解元';
    this.dom.modalRankName.textContent = rankName;

    this.dom.modalResultTitle.textContent = this.game.type === 'endless'
      ? `无尽飞花 · 闯过 ${this.game.correctCount} 关`
      : this.game.type === 'daily'
        ? '每日一战 · 雅集结业'
        : '研习结业';
    this.dom.modalResultSubtitle.textContent = `答对 ${this.game.correctCount} / ${totalQ} 题`;

    this.dom.modalXpEarned.textContent = '+0';
    this.dom.modalCoinsEarned.textContent = '+0';
    this.dom.modalAchievementsBox.classList.add('hidden');

    this.dom.resultDialog.showModal();

    try {
      const res = await this.api.post('/api/game/finish', {
        gameType: this.game.type,
        mode: this.game.mode,
        score: this.game.score,
        correctCount: this.game.correctCount,
        totalCount: totalQ,
        maxStreak: this.game.maxStreak,
        elapsedSec,
        correctIds: this.game.correctIds,
        wrongIds: this.game.wrongIds,
        propsUsed: this.game.propsUsed,
      });
      this.user = res.user;
      this.dom.modalXpEarned.textContent = `+${res.xpEarned}`;
      this.dom.modalCoinsEarned.textContent = `+${res.coinsEarned}`;
      if (res.newlyUnlocked && res.newlyUnlocked.length > 0) {
        this.dom.modalAchievementsBox.classList.remove('hidden');
        this.dom.modalAchievementsList.innerHTML = res.newlyUnlocked
          .map(a => `<span class="nu-pill">${a.icon} ${this.escapeHtml(a.name)} (+${a.reward}币)</span>`)
          .join('');
      }
      await this.refreshDailyInfo();
      this.renderAll();
    } catch (err) {
      this.toast('成绩同步失败：' + err.message);
    }
  }

  exitToHome() {
    this.stopTimer();
    this.dom.gameScreen.classList.remove('active');
    this.dom.homeScreen.classList.add('active');
    this.setRouteHash('/play');
    this.renderAll();
  }

  // ==========================================================================
  // Utilities
  // ==========================================================================
  toast(message) {
    const el = document.createElement('div');
    el.className = 'toast-item';
    el.textContent = message;
    this.dom.toastContainer.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.25s ease';
      setTimeout(() => el.remove(), 260);
    }, 2400);
  }

  shuffle(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
}

function initHanlinApp() {
  if (!window.hanlinApp) {
    window.hanlinApp = new HanlinApp();
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initHanlinApp);
} else {
  initHanlinApp();
}
