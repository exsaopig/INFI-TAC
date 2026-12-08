/**
 * First-run Onboarding, DeepSeek API Quick-Connect Guide, and 1-Minute Tabletop Usage Guide.
 * Works identically in PWA browser and standalone Android APK WebView.
 */

import { escapeHtml } from './markdown.js';
import {
  DEFAULT_DEEPSEEK_BASE_URL,
  DEFAULT_DEEPSEEK_MODEL,
  testDeepSeekConnection,
} from '../harness/deepseek-client.js';

export const DEEPSEEK_PLATFORM_URL = 'https://platform.deepseek.com/api_keys';
export const STORAGE_ONBOARDED_KEY = 'infi_tac_onboarded_v1';

export function hasCompletedOnboarding() {
  try {
    return localStorage.getItem(STORAGE_ONBOARDED_KEY) === '1';
  } catch {
    return false;
  }
}

export function markOnboardingCompleted() {
  try {
    localStorage.setItem(STORAGE_ONBOARDED_KEY, '1');
  } catch {
    // ignore storage quota errors
  }
}

/**
 * Open an external URL in the device's system browser (Android WebView bridge or browser new tab).
 */
export function openExternalLink(url, app = null) {
  const clean = String(url || '').trim();
  if (!/^https?:\/\//i.test(clean)) return;
  try {
    if (window.AndroidOcr && typeof window.AndroidOcr.openExternalUrl === 'function') {
      window.AndroidOcr.openExternalUrl(clean);
      return;
    }
  } catch {
    // fallback below
  }
  const win = window.open(clean, '_blank', 'noopener,noreferrer');
  if (!win && app?.toast) {
    app.toast(`如未自动跳转，请用浏览器打开：${clean}`);
  }
}

export async function copyTextWithFeedback(text, app, okMsg = '已复制到剪贴板') {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      app?.toast?.(okMsg);
      return true;
    }
  } catch {
    // fallback below
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
    app?.toast?.(okMsg);
    return true;
  } catch {
    app?.toast?.(`请手动复制：${text}`);
    return false;
  }
}

/**
 * Render and display the onboarding / quick-guide modal.
 * @param {object} app
 * @param {{ initialTab?: 'api' | 'usage', isFirstRun?: boolean }} opts
 */
export function openOnboardingModal(app, { initialTab = 'api', isFirstRun = false } = {}) {
  const root = document.getElementById('modal-root');
  if (!root) return;

  let activeSub = initialTab === 'usage' ? 'usage' : 'api';
  let statusMsg = '';
  let statusKind = ''; // 'ok' | 'err' | ''
  let showKey = false;
  let draftKey = app.settings.apiKey || '';

  const close = () => {
    markOnboardingCompleted();
    root.classList.add('hidden');
    root.innerHTML = '';
  };

  const paint = () => {
    const hasKey = Boolean(app.settings.apiKey?.trim());

    const apiTabHtml = `
      <div class="muted" style="margin-bottom:9px; line-height:1.5">
        不填 Key 也能<strong>免费离线</strong>导表、算暗表预算、排查尉官和单手排雷；填入你自己的 DeepSeek Key 后，可解锁 <strong>PDF/截图 AI 精校 + 口语自由快问 + 红队审查</strong>（密钥仅存本机，手机直连官方）。
      </div>

      <div class="guide-step">
        <div class="guide-num">1</div>
        <div class="guide-content">
          <strong>打开 DeepSeek 开放平台并登录</strong><br>
          手机浏览器登录后在左侧进「API keys」，充几块钱即可用很久（一般每场实战仅几分钱）。
          <div class="row" style="margin-top:7px">
            <button type="button" id="ob-open-deepseek" class="btn-link-cta" style="flex:1">
              🌐 去 DeepSeek 开放平台创建 Key ↗
            </button>
            <button type="button" id="ob-copy-url" class="btn btn-sm" title="复制网址">📋 复制</button>
          </div>
          <div class="muted" style="font-size:10.5px; margin-top:4px; word-break:break-all">
            官方网址：<code>${DEEPSEEK_PLATFORM_URL}</code>
          </div>
        </div>
      </div>

      <div class="guide-step">
        <div class="guide-num">2</div>
        <div class="guide-content">
          <strong>点击「创建 API key」并复制密钥</strong><br>
          名称随便填（如 <code>infi</code>），创建后会生成一串 <code>sk-</code> 开头的密钥，点复制立即保存下来。
        </div>
      </div>

      <div class="guide-step">
        <div class="guide-num">3</div>
        <div class="guide-content">
          <strong>粘贴到下方并测试连通性</strong>
          <div class="row" style="margin-top:6px">
            <input id="ob-key-input" type="${showKey ? 'text' : 'password'}" class="input" placeholder="粘贴 sk-... 密钥" value="${escapeHtml(draftKey)}" autocomplete="off" />
            <button type="button" id="ob-toggle-key" class="btn btn-sm">${showKey ? '隐藏' : '显示'}</button>
          </div>
          ${
            statusMsg
              ? `<div class="alert ${statusKind === 'ok' ? 'alert-info' : 'alert-high'}" style="margin-top:7px; margin-bottom:0; padding:6px 8px">${escapeHtml(statusMsg)}</div>`
              : ''
          }
          <div class="row" style="margin-top:8px">
            <button type="button" id="ob-save-test" class="btn btn-primary" style="flex:1">保存并测试连通性</button>
            <button type="button" id="ob-goto-usage" class="btn btn-sm">看使用指南 →</button>
          </div>
        </div>
      </div>

      <div class="row" style="margin-top:10px">
        <button type="button" id="ob-skip" class="btn" style="flex:1">
          ${hasKey ? '完成，开始使用' : '先跳过，直接离线体验'}
        </button>
      </div>
    `;

    const usageTabHtml = `
      <div class="muted" style="margin-bottom:9px; line-height:1.5">
        <strong>INFI-TAC</strong> 专为 Infinity N5.3 桌边实战设计：用确定性官方单位库帮你秒算暗表账本与迷彩/地雷/尉官，3 步打完一场：
      </div>

      <div class="guide-step">
        <div class="guide-num">1</div>
        <div class="guide-content">
          <strong>📄 导表：导入对手暗表（Courtesy List）</strong><br>
          在底部「导表」页直接选对手的 <strong>PDF / 截图</strong>，或粘贴官方 <strong>Army Code / 文本</strong>；也可切到「我方军表」顺手导入自己军表，系统会自动筛出你表里的反隐工具（MSV / Sensor / 直觉模板）。
        </div>
      </div>

      <div class="guide-step">
        <div class="guide-num">2</div>
        <div class="guide-content">
          <strong>🎯 情报：秒看预算、尉官与令池账本</strong><br>
          切到「情报」页直接看敌方剩余隐藏 PTS / SWC、明暗尉官排查与指挥链/全息预警。<br>
          • <strong>先手 T1</strong>：看不到对手令池，直接按暗表剩余预算和场上标记查；<br>
          • <strong>后手看到对手摆令后</strong>：填入实测主令 / 尉官令 / TA 令，自动锁定 Strategos 或双尉官令！
        </div>
      </div>

      <div class="guide-step">
        <div class="guide-num">3</div>
        <div class="guide-content">
          <strong>⚡ 快问：单手排雷 + 口语追问 + 战中翻牌</strong><br>
          • <strong>🎛️ 单手快筛（0延迟离线）</strong>：点选部署区 + 标记数量 + 剪影/拟态，秒出多标组合（同时保留「布雷/诱饵」与「多独立迷彩真身扎堆」对照）；<br>
          • <strong>💬 战中快问（连 DeepSeek）</strong>：像问搭子一样直接打字，例如：<br>
          <span class="muted">“前布+4有4个S2迷彩标扎堆，看不出是雷还是放一起”<br>“刚才翻出个鬼狼带雷，帮我记上再算剩余暗棋”</span><br>
          • 点页面右上角徽章可在 <strong>快速思考 / ✦ 深度推演</strong> 间一键切换。
        </div>
      </div>

      <div class="guide-step">
        <div class="guide-num">📘</div>
        <div class="guide-content">
          <strong>📘 规则速查 & ⚙️ 设置</strong><br>
          「规则」页离线收录 N5.3 核心速查与全部 20 个 ITS18 任务；随时可在「设置」页重新打开本指南或修改 API Key。
        </div>
      </div>

      <div class="row" style="margin-top:10px">
        ${
          !hasKey
            ? '<button type="button" id="ob-back-api" class="btn" style="flex:1">← 去配置 DeepSeek API</button>'
            : ''
        }
        <button type="button" id="ob-done" class="btn btn-primary" style="flex:1">我知道了，开始实战！</button>
      </div>
    `;

    root.innerHTML = `
      <div class="modal-sheet">
        <div class="modal-header">
          <div class="modal-title">${isFirstRun ? '👋 欢迎使用 INFI-TAC · N5.3 实战助手' : '📖 新手与 API 连接指南'}</div>
          <button type="button" id="ob-close" class="modal-close" aria-label="关闭">✕</button>
        </div>
        <div class="modal-body">
          <div class="seg-bar" style="margin-bottom:10px">
            <button type="button" class="seg-btn ${activeSub === 'api' ? 'active' : ''}" data-ob-tab="api">🔑 连接 DeepSeek API</button>
            <button type="button" class="seg-btn ${activeSub === 'usage' ? 'active' : ''}" data-ob-tab="usage">⚡ 1分钟上手指南</button>
          </div>
          ${activeSub === 'api' ? apiTabHtml : usageTabHtml}
        </div>
      </div>
    `;

    root.classList.remove('hidden');

    root.querySelector('#ob-close')?.addEventListener('click', close);
    root.onclick = (ev) => {
      if (ev.target === root) close();
    };

    root.querySelectorAll('[data-ob-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const inp = root.querySelector('#ob-key-input');
        if (inp) draftKey = inp.value;
        activeSub = btn.dataset.obTab;
        paint();
      });
    });

    root.querySelector('#ob-open-deepseek')?.addEventListener('click', () => {
      openExternalLink(DEEPSEEK_PLATFORM_URL, app);
    });
    root.querySelector('#ob-copy-url')?.addEventListener('click', () => {
      copyTextWithFeedback(DEEPSEEK_PLATFORM_URL, app, '已复制 DeepSeek 开放平台网址');
    });
    root.querySelector('#ob-toggle-key')?.addEventListener('click', () => {
      const inp = root.querySelector('#ob-key-input');
      if (inp) draftKey = inp.value;
      showKey = !showKey;
      paint();
    });
    root.querySelector('#ob-goto-usage')?.addEventListener('click', () => {
      const inp = root.querySelector('#ob-key-input');
      if (inp) draftKey = inp.value;
      activeSub = 'usage';
      paint();
    });
    root.querySelector('#ob-back-api')?.addEventListener('click', () => {
      activeSub = 'api';
      paint();
    });
    root.querySelector('#ob-skip')?.addEventListener('click', close);
    root.querySelector('#ob-done')?.addEventListener('click', close);

    root.querySelector('#ob-save-test')?.addEventListener('click', async (ev) => {
      const inp = root.querySelector('#ob-key-input');
      draftKey = (inp?.value || '').trim();
      if (!draftKey) {
        statusKind = 'err';
        statusMsg = '请先粘贴你的 DeepSeek API Key（sk- 开头），或点下方「先跳过，直接离线体验」。';
        paint();
        return;
      }
      app.settings.apiKey = draftKey;
      app.settings.model = DEFAULT_DEEPSEEK_MODEL;
      app.settings.baseUrl = app.settings.baseUrl || DEFAULT_DEEPSEEK_BASE_URL;
      app.saveSettings();
      app.updateTopbar();

      const btn = ev.currentTarget;
      btn.disabled = true;
      btn.textContent = '正在测试连通性...';
      try {
        const res = await testDeepSeekConnection(app.settings);
        markOnboardingCompleted();
        statusKind = 'ok';
        statusMsg = `✅ 连接成功！（回复：${res.reply}）密钥已保存在本机，随时可用！`;
        app.toast('DeepSeek API 连通成功！');
        if (app.activeTab === 'settings' || app.activeTab === 'import') {
          app.render();
        }
        paint();
      } catch (err) {
        statusKind = 'err';
        statusMsg = `连接失败：${err.message}（请核对密钥是否复制完整、账号内是否有余额）`;
        paint();
      }
    });
  };

  paint();
}
