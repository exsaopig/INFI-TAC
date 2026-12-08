/**
 * INFI-TAC PWA main entry point.
 */

import { getMeta, getRules, getIts18 } from './data/db.js';
import { createInitialMatchState } from './engine/match-state.js';
import {
  DEFAULT_DEEPSEEK_BASE_URL,
  DEFAULT_DEEPSEEK_MODEL,
  normalizeDeepSeekSettings,
} from './harness/deepseek-client.js';
import { renderImportTab } from './ui/render-import.js';
import { renderIntelTab } from './ui/render-intel.js';
import { renderQueryTab } from './ui/render-query.js';
import { renderRulesTab } from './ui/render-rules.js';
import { renderSettingsTab } from './ui/render-settings.js';
import {
  hasCompletedOnboarding,
  openOnboardingModal,
  openExternalLink,
} from './ui/onboarding.js';
import { maybeAutoCheckUpdate } from './ui/updater.js';

const STORAGE_SETTINGS_KEY = 'infi_tac_settings_v1';
const STORAGE_MATCH_KEY = 'infi_tac_match_v1';
const STORAGE_THEME_KEY = 'infi_tac_theme_v1';

function loadThemePref() {
  try {
    return localStorage.getItem(STORAGE_THEME_KEY) === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

function loadJsonStorage(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? { ...fallback, ...JSON.parse(raw) } : fallback;
  } catch {
    return fallback;
  }
}

const app = {
  meta: null,
  rules: null,
  its18: null,
  activeTab: 'import',
  theme: loadThemePref(),
  updateState: {
    checking: false,
    hasUpdate: false,
    latestRelease: null,
    lastCheckedAt: 0,
  },
  settings: normalizeDeepSeekSettings(
    loadJsonStorage(STORAGE_SETTINGS_KEY, {
      apiKey: '',
      model: DEFAULT_DEEPSEEK_MODEL,
      reasoningEffort: 'low',
      baseUrl: DEFAULT_DEEPSEEK_BASE_URL,
    })
  ),
  state: loadJsonStorage(STORAGE_MATCH_KEY, createInitialMatchState()),
  uiState: {
    importSide: 'enemy',
    enemyDraft: '',
    myDraft: '',
    overrideFactionId: '',
    maxPointsOverride: 300,
    intelMode: 'enemy',
    intelSubTab: 'overview',
    ordersDrawerOpen: false,
    revealSearch: '',
    filterAdvancedOpen: false,
    quickQuery: {
      zone: 'fd8',
      markerType: 'camo',
      silhouette: 2,
      mimetism: null,
      clusterCount: 1,
      respectBudget: true,
    },
    querySubTab: 'chat',
    factionSearchKw: '',
    ocrStatus: '',
    chatMessages: [],
    chatDraft: '',
    isSending: false,
    sendingStatus: '',
    rulesSection: 'rules',
    rulesCategory: '全部',
    rulesSearch: '',
    showKey: false,
  },

  applyTheme(theme) {
    const next = theme === 'light' ? 'light' : 'dark';
    this.theme = next;
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem(STORAGE_THEME_KEY, next);
    } catch {
      // ignore
    }
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', next === 'light' ? '#ffffff' : '#090e1a');
    const btn = document.getElementById('theme-toggle-btn');
    if (btn) {
      btn.title = next === 'light' ? '当前浅色高对比 · 点击切回深色战术' : '当前深色战术 · 点击切换浅色高对比';
      btn.innerHTML =
        next === 'light'
          ? '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path></svg>'
          : '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"></circle><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"></path></svg>';
    }
  },

  saveSettings() {
    try {
      localStorage.setItem(STORAGE_SETTINGS_KEY, JSON.stringify(this.settings));
    } catch {
      // ignore quota error
    }
  },

  saveState() {
    try {
      localStorage.setItem(STORAGE_MATCH_KEY, JSON.stringify(this.state));
    } catch {
      // ignore quota error
    }
  },

  resetMatch() {
    this.state = createInitialMatchState();
    this.uiState.chatMessages = [];
    this.uiState.chatDraft = '';
    this.uiState.pendingAutoPrompt = '';
    this.uiState.revealSearch = '';
    this.uiState.factionSearchKw = '';
    this.uiState.enemyDraft = '';
    this.uiState.myDraft = '';
    this.uiState.overrideFactionId = '';
    this.uiState.intelMode = 'enemy';
    this.uiState.intelSubTab = 'overview';
    this.uiState.ordersDrawerOpen = false;
    this.saveState();
    this.updateTopbar();
  },

  /**
   * Start a completely clean enemy match (replaces enemy dark list & wipes all previous-game
   * reveals, table orders, markers, and DeepSeek chat history — never merges/overlays!).
   * Preserves user's own list (myList) and API settings.
   */
  startNewEnemyMatch(parsedEnemyList = null, rawDraft = '') {
    if (this.uiState.activeAbortCtrl) {
      try {
        this.uiState.activeAbortCtrl.abort();
      } catch {
        // ignore
      }
      this.uiState.activeAbortCtrl = null;
    }
    this.state.enemyList = parsedEnemyList;
    this.state.enemyRevealed = [];
    this.state.enemyObservedOrders = {
      total: null,
      g1: null,
      g2: null,
      irregular: null,
      ltOrders: null,
      tacAware: null,
      impetuous: null,
      note: '',
    };
    this.state.tableMarkers = [];
    this.uiState.enemyDraft = rawDraft;
    this.uiState.overrideFactionId = '';
    this.uiState.chatMessages = [];
    this.uiState.chatDraft = '';
    this.uiState.pendingAutoPrompt = '';
    this.uiState.revealSearch = '';
    this.uiState.factionSearchKw = '';
    this.uiState.intelMode = 'enemy';
    this.uiState.intelSubTab = 'overview';
    this.uiState.ordersDrawerOpen = false;
    this.uiState.quickQuery = {
      zone: 'fd8',
      markerType: 'camo',
      silhouette: 2,
      mimetism: null,
      clusterCount: 1,
      respectBudget: true,
    };
    this.saveState();
    this.updateTopbar();
  },

  openGuide(initialTab = 'api', isFirstRun = false) {
    openOnboardingModal(this, { initialTab, isFirstRun });
  },

  openExternalUrl(url) {
    openExternalLink(url, this);
  },

  toastTimer: null,
  toast(msg) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => el.classList.add('hidden'), 3200);
  },

  /**
   * Resolve lore-authentic Infinity AI persona from current matchup & deployment state:
   *  - No API key -> "AI 未部署"
   *  - My side = Combined Army (parent 601) -> "EI · 智脑"
   *  - My side = Nomads (501) or Tohaa (801), OR (my side != ALEPH & enemy = ALEPH 701) -> "Nomad · 蛛网"
   *  - Default / Human Sphere / ALEPH mirror -> "ALEPH · 玛雅"
   */
  getAiPersona() {
    const deployed = Boolean(this.settings.apiKey?.trim());
    const effort = this.settings.reasoningEffort === 'high' ? 'high' : 'low';
    const isHighEffort = effort === 'high';
    if (!deployed) {
      return {
        id: 'offline',
        deployed: false,
        effort: 'low',
        isHighEffort: false,
        isReasoner: false,
        name: 'AI 未部署',
        shortLabel: 'AI 未部署',
        pillClass: 'pill-muted',
        icon: '⚡',
        color: '#94a3b8',
        connectVerb: '本地确定性引擎',
      };
    }

    const parentOf = (fid) => {
      if (!fid) return null;
      const hit = this.meta?.factions?.find((f) => f.id === Number(fid));
      return hit?.parent ?? Number(fid);
    };
    const myP = parentOf(this.state.myList?.factionId);
    const enP = parentOf(this.state.enemyList?.factionId);

    if (myP === 601) {
      return {
        id: 'ei',
        deployed: true,
        effort,
        isHighEffort,
        isReasoner: isHighEffort,
        name: 'EI 进化智脑',
        shortLabel: isHighEffort ? 'EI · 智脑 ✦' : 'EI · 智脑',
        pillClass: 'pill-ei',
        icon: '🟣',
        color: '#d8b4fe',
        connectVerb: '接入 EI 进化智脑',
      };
    }
    if (myP === 501 || myP === 801 || (myP !== 701 && enP === 701)) {
      return {
        id: 'nomad',
        deployed: true,
        effort,
        isHighEffort,
        isReasoner: isHighEffort,
        name: 'Nomad 蛛网脚本',
        shortLabel: isHighEffort ? 'Nomad · 蛛网 ✦' : 'Nomad · 蛛网',
        pillClass: 'pill-nomad',
        icon: '🔻',
        color: '#fca5a5',
        connectVerb: '挂载 Nomad 蛛网脚本',
      };
    }
    return {
      id: 'aleph',
      deployed: true,
      effort,
      isHighEffort,
      isReasoner: isHighEffort,
      name: 'ALEPH 玛雅网络',
      shortLabel: isHighEffort ? 'ALEPH · 玛雅 ✦' : 'ALEPH · 玛雅',
      pillClass: 'pill-aleph',
      icon: '🔷',
      color: '#38bdf8',
      connectVerb: '接入 ALEPH 玛雅网络',
    };
  },

  updateTopbar() {
    const sub = document.getElementById('topbar-sub');
    const pill = document.getElementById('api-status-pill');
    if (sub) {
      const parts = [];
      if (this.state.enemyList) {
        parts.push(`敌: ${this.state.enemyList.factionName}`);
        const oo = this.state.enemyObservedOrders;
        if (oo?.total != null) parts.push(`${oo.total}主令`);
        if (oo?.ltOrders != null) parts.push(`${oo.ltOrders}尉`);
        if (oo?.tacAware != null) parts.push(`TA${oo.tacAware}`);
        if (oo?.impetuous != null) parts.push(`鲁${oo.impetuous}`);
      } else {
        parts.push('未导入敌方暗表');
      }
      if (this.state.myList) parts.push(`我: ${this.state.myList.factionName}`);
      if (this.state.missionName) parts.push(this.state.missionName);
      sub.textContent = parts.join(' · ');
    }
    if (pill) {
      const p = this.getAiPersona();
      pill.textContent = p.shortLabel;
      pill.className = `pill pill-btn ${p.pillClass}`;
      pill.title = p.deployed
        ? `${p.name}（${p.isHighEffort ? '✦ 深度推演' : '快速思考'}）· 点击切换`
        : '尚未配置 API Key · 点击前往设置';
    }
  },

  switchTab(tab) {
    this.activeTab = tab;
    document.querySelectorAll('.nav-btn').forEach((b) => {
      const isAct = b.dataset.tab === tab;
      b.classList.toggle('active', isAct);
      b.setAttribute('aria-selected', isAct ? 'true' : 'false');
    });
    const mv = document.getElementById('main-view');
    if (mv) mv.scrollTop = 0;
    this.render();
  },

  updateSettingsBadge() {
    const dot = document.getElementById('nav-settings-dot');
    if (dot) {
      dot.classList.toggle('hidden', !this.updateState?.hasUpdate);
    }
  },

  async render() {
    const container = document.getElementById('main-view');
    if (!container) return;
    try {
      if (this.activeTab === 'import') {
        renderImportTab(container, this);
      } else if (this.activeTab === 'intel') {
        await renderIntelTab(container, this);
      } else if (this.activeTab === 'query') {
        await renderQueryTab(container, this);
      } else if (this.activeTab === 'rules') {
        renderRulesTab(container, this);
      } else if (this.activeTab === 'settings') {
        renderSettingsTab(container, this);
      }
    } catch (err) {
      container.innerHTML = `<div class="card alert alert-high">渲染异常：${err.message}</div>`;
      console.error(err);
    }
  },

  async init() {
    // Register offline Service Worker (skip inside standalone Android APK which serves offline from assets)
    if (
      'serviceWorker' in navigator &&
      location.protocol !== 'file:' &&
      location.hostname !== 'appassets.androidplatform.net'
    ) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }

    this.applyTheme(this.theme);

    document.getElementById('theme-toggle-btn')?.addEventListener('click', () => {
      const next = this.theme === 'light' ? 'dark' : 'light';
      this.applyTheme(next);
      this.toast(next === 'light' ? '已切换：浅色高对比模式（适合强光桌游店）' : '已切换：深色战术模式');
      if (this.activeTab === 'settings') this.render();
    });

    document.querySelectorAll('.nav-btn').forEach((btn) => {
      btn.addEventListener('click', () => this.switchTab(btn.dataset.tab));
    });

    document.getElementById('api-status-pill')?.addEventListener('click', () => {
      if (!this.settings.apiKey?.trim()) {
        this.openGuide('api', false);
        return;
      }
      this.settings.model = DEFAULT_DEEPSEEK_MODEL;
      this.settings.reasoningEffort = this.settings.reasoningEffort === 'high' ? 'low' : 'high';
      this.saveSettings();
      this.updateTopbar();
      const p = this.getAiPersona();
      this.toast(
        `${p.icon} ${p.name}：已切至${p.isHighEffort ? ' ✦ 深度推演' : ' 快速思考'}`
      );
      if (this.activeTab === 'settings' || this.activeTab === 'query') this.render();
    });

    const [meta, rules, its18] = await Promise.all([getMeta(), getRules(), getIts18()]);
    this.meta = meta;
    this.rules = rules;
    this.its18 = its18;

    // Never pre-lock overrideFactionId to the previous game's faction,
    // so every newly imported list auto-detects cleanly as a fresh match!
    this.uiState.overrideFactionId = '';

    this.updateTopbar();
    await this.render();

    // Auto-show first-run API & Quick Usage Guide once when no API key is configured yet
    if (!this.settings.apiKey?.trim() && !hasCompletedOnboarding()) {
      this.openGuide('api', true);
    } else {
      // Silent GitHub Release update check on Android APK startup (6h cooldown, zero interruption)
      maybeAutoCheckUpdate(this);
    }
  },
};

app.init().catch((err) => {
  const mv = document.getElementById('main-view');
  if (mv) {
    mv.innerHTML = `<div class="card alert alert-high">初始化失败：${err.message}</div>`;
  }
});
