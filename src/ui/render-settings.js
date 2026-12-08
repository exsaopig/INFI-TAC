/**
 * Tab 5: Appearance Theme, BYOK DeepSeek API Settings, Offline Data Status, and App Updates.
 */

import { escapeHtml } from './markdown.js';
import {
  DEEPSEEK_PLATFORM_URL,
  copyTextWithFeedback,
} from './onboarding.js';
import {
  getInstalledAppVersion,
  manualCheckUpdate,
  openUpdateModal,
} from './updater.js';
import { GITHUB_REPO_URL } from '../version.js';
import {
  DEEPSEEK_EFFORTS,
  DEFAULT_DEEPSEEK_BASE_URL,
  DEFAULT_DEEPSEEK_MODEL,
  testDeepSeekConnection,
} from '../harness/deepseek-client.js';

export function renderSettingsTab(container, app) {
  const { settings, meta, uiState, updateState } = app;
  const curEffort = settings.reasoningEffort === 'high' ? 'high' : 'low';
  const curTheme = app.theme === 'light' ? 'light' : 'dark';
  const installed = getInstalledAppVersion();
  const hasNewVer = Boolean(updateState?.hasUpdate && updateState?.latestRelease);
  const checkingUpd = Boolean(updateState?.checking);

  container.innerHTML = `
    <div class="card">
      <div class="card-title">
        <span>显示主题与可读性</span>
        <span class="pill pill-cyan">${curTheme === 'light' ? '浅色高对比' : '深色战术'}</span>
      </div>
      <div class="muted" style="margin-bottom:10px">
        在光线较强的桌游店对战时，可一键切换为「浅色高对比」模式，大幅减少反光与阅读疲劳。
      </div>
      <div class="seg-bar" style="margin-bottom:0">
        <button type="button" class="seg-btn ${curTheme === 'dark' ? 'active' : ''}" data-set-theme="dark">深色战术模式</button>
        <button type="button" class="seg-btn ${curTheme === 'light' ? 'active' : ''}" data-set-theme="light">浅色高对比模式</button>
      </div>
    </div>

    <div class="card">
      <div class="card-title">
        <span>DeepSeek 密钥配置（仅存本机）</span>
        <span class="pill ${settings.apiKey?.trim() ? 'pill-green' : 'pill-muted'}">${settings.apiKey?.trim() ? '已配置' : '未配置'}</span>
      </div>
      <div class="muted" style="margin-bottom:10px">
        你的 API Key 仅保存在本机设备里，由手机直连官方 DeepSeek 接口，不经过任何第三方中转服务器。
      </div>

      <div class="row" style="margin-bottom:10px">
        <button id="btn-open-ds-platform" type="button" class="btn-link-cta" style="flex:1">
          前往 DeepSeek 开放平台 ↗
        </button>
        <button id="btn-copy-ds-url" type="button" class="btn btn-sm" title="复制开放平台网址">复制链接</button>
      </div>

      <div class="section-label" style="margin-top:4px">DeepSeek API Key</div>
      <div class="row">
        <input id="inp-api-key" type="${uiState.showKey ? 'text' : 'password'}" class="input" placeholder="sk-..." value="${escapeHtml(settings.apiKey || '')}" autocomplete="off" />
        <button id="btn-toggle-key" class="btn btn-sm">${uiState.showKey ? '隐藏' : '显示'}</button>
      </div>

      <div class="section-label">思考深度（点右上角徽章可在战中一键切换）</div>
      <select id="sel-effort" class="select">
        ${DEEPSEEK_EFFORTS.map(
          (ef) => `<option value="${ef.id}" ${curEffort === ef.id ? 'selected' : ''}>${escapeHtml(ef.label)}</option>`
        ).join('')}
      </select>

      <div class="section-label">接口地址（默认官方直连，一般不用改）</div>
      <input id="inp-base-url" class="input" value="${escapeHtml(settings.baseUrl || DEFAULT_DEEPSEEK_BASE_URL)}" />

      <label class="row" style="margin-top:12px; font-size:13px; color:var(--text-secondary); cursor:pointer; align-items:flex-start">
        <input id="chk-red-team" type="checkbox" style="margin-top:3px" ${settings.redTeamAudit !== false ? 'checked' : ''} />
        <span>内置红队对抗审查（推荐开启 · 每次输出对照 N5.3 官库逐档复核并自动拦修漏洞）</span>
      </label>

      <div class="row" style="margin-top:12px">
        <button id="btn-save-settings" class="btn btn-primary" style="flex:1">保存配置</button>
        <button id="btn-test-api" class="btn">测试连通性</button>
      </div>
    </div>

    <div class="card">
      <div class="card-title">
        <span>内置离线数据底座</span>
        <span class="pill pill-green">离线就绪</span>
      </div>
      <div class="text-body">
        • 规则版本：<strong style="color:var(--text-strong)">${escapeHtml(meta?.edition || 'Infinity N5.3 + ITS Season 18')}</strong><br>
        • 数据日期：<strong style="color:var(--text-strong)">${escapeHtml(meta?.dataDate || '2026-12-08')}</strong>（已同步最新调分与 20 个 ITS18 任务）<br>
        • 已收录阵营/分队：<strong style="color:var(--text-strong)">${meta?.factions?.length || 46}</strong> 个（全阵营 + Legacy，断网也能查）<br>
        • 识图与 PDF 直读：有 Key 时直连 DeepSeek 识图精校；无 Key 自动回退离线解析
      </div>
    </div>

    <div class="card">
      <div class="card-title"><span>新手与连接指南</span></div>
      <div class="muted" style="margin-bottom:10px">
        首次使用不知道怎么获取 DeepSeek API Key，或想快速看懂 3 步桌边用法，随时重看：
      </div>
      <div class="row">
        <button id="btn-open-api-guide" type="button" class="btn" style="flex:1">API 连接指南</button>
        <button id="btn-open-usage-guide" type="button" class="btn" style="flex:1">1 分钟上手指南</button>
      </div>
    </div>

    <div class="card">
      <div class="card-title"><span>运行模式说明</span></div>
      <div class="text-body">
        ${
          location.hostname === 'appassets.androidplatform.net'
            ? '<strong style="color:var(--text-strong)">当前为独立离线 Android APK 模式：</strong>全部 46 阵营 N5.3 数据、ITS18 任务与 <code>pdf.js</code> 均已打包在本机内，无需服务器；仅主动提问时直连 <code>api.deepseek.com</code>。'
            : '<strong style="color:var(--text-strong)">iPhone (Safari)：</strong>打开网址 → 底部「分享」→「添加到主屏幕」。<br><strong style="color:var(--text-strong)">Android (Chrome / Edge)：</strong>菜单 →「安装应用」，或直接安装离线 APK。'
        }
      </div>
    </div>

    <div class="card">
      <div class="card-title"><span>对局数据管理</span></div>
      <button id="btn-reset-match" class="btn btn-danger btn-block">清空当前对局（保留 API Key 与外观）</button>
    </div>

    <div class="card">
      <div class="card-title">
        <span>关于与版本更新</span>
        <span class="pill ${hasNewVer ? 'pill-amber' : 'pill-muted'}">${hasNewVer ? `有新版 ${escapeHtml(updateState.latestRelease.tag)}` : `v${escapeHtml(installed.version)}`}</span>
      </div>
      <div class="text-body">
        • 应用：<strong style="color:var(--text-strong)">INFI-TAC · Infinity N5.3 暗表与实战陪练</strong><br>
        • 版本：<strong style="color:var(--text-strong)">v${escapeHtml(installed.version)}</strong>（Build ${installed.versionCode} · MIT）<br>
        • 作者：<strong style="color:var(--text-strong)">森田</strong><br>
        • 邮箱：<strong id="btn-copy-email" style="color:var(--cyan); cursor:pointer; text-decoration:underline dotted" title="点击复制邮箱">1531349142@qq.com</strong> <span class="muted">（点击复制）</span>
      </div>
      <div class="row" style="margin-top:10px">
        ${
          hasNewVer
            ? `<button id="btn-open-update" type="button" class="btn btn-primary" style="flex:1">升级到 ${escapeHtml(updateState.latestRelease.tag)}</button>`
            : `<button id="btn-check-update" type="button" class="btn" style="flex:1" ${checkingUpd ? 'disabled' : ''}>${checkingUpd ? '正在检查更新...' : '检查新版本'}</button>`
        }
        <button id="btn-open-github" type="button" class="btn">GitHub ↗</button>
      </div>
    </div>
  `;

  container.querySelectorAll('[data-set-theme]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.setTheme;
      app.applyTheme(next);
      app.toast(next === 'light' ? '已切换：浅色高对比模式' : '已切换：深色战术模式');
      app.render();
    });
  });

  container.querySelector('#btn-open-ds-platform')?.addEventListener('click', () => {
    app.openExternalUrl(DEEPSEEK_PLATFORM_URL);
  });

  container.querySelector('#btn-copy-ds-url')?.addEventListener('click', () => {
    copyTextWithFeedback(DEEPSEEK_PLATFORM_URL, app, '已复制 DeepSeek 开放平台网址');
  });

  container.querySelector('#btn-open-api-guide')?.addEventListener('click', () => {
    app.openGuide('api', false);
  });

  container.querySelector('#btn-open-usage-guide')?.addEventListener('click', () => {
    app.openGuide('usage', false);
  });

  container.querySelector('#btn-toggle-key').addEventListener('click', () => {
    uiState.showKey = !uiState.showKey;
    app.render();
  });

  const saveFromInputs = () => {
    settings.apiKey = container.querySelector('#inp-api-key').value.trim();
    settings.model = DEFAULT_DEEPSEEK_MODEL;
    settings.reasoningEffort = container.querySelector('#sel-effort').value === 'high' ? 'high' : 'low';
    settings.baseUrl = container.querySelector('#inp-base-url').value.trim() || DEFAULT_DEEPSEEK_BASE_URL;
    settings.redTeamAudit = container.querySelector('#chk-red-team')?.checked !== false;
    app.saveSettings();
    app.updateTopbar();
  };

  container.querySelector('#btn-save-settings').addEventListener('click', () => {
    saveFromInputs();
    app.toast('DeepSeek 配置已保存到本机');
    app.render();
  });

  container.querySelector('#btn-test-api').addEventListener('click', async (ev) => {
    saveFromInputs();
    const btn = ev.currentTarget;
    btn.disabled = true;
    btn.textContent = '测试中...';
    try {
      const res = await testDeepSeekConnection(settings);
      app.toast(`连通成功！回复: ${res.reply}`);
    } catch (err) {
      app.toast(`连接失败：${err.message}`);
    } finally {
      btn.disabled = false;
      btn.textContent = '测试连通性';
    }
  });

  container.querySelector('#btn-reset-match').addEventListener('click', () => {
    app.resetMatch();
    app.toast('已清空当前对局军表与对话记录');
    app.render();
  });

  container.querySelector('#btn-check-update')?.addEventListener('click', () => {
    manualCheckUpdate(app);
  });

  container.querySelector('#btn-open-update')?.addEventListener('click', () => {
    if (app.updateState?.latestRelease) {
      openUpdateModal(app, app.updateState.latestRelease);
    } else {
      manualCheckUpdate(app);
    }
  });

  container.querySelector('#btn-open-github')?.addEventListener('click', () => {
    app.openExternalUrl(GITHUB_REPO_URL);
  });

  container.querySelector('#btn-copy-email')?.addEventListener('click', () => {
    copyTextWithFeedback('1531349142@qq.com', app, '已复制联系邮箱：1531349142@qq.com');
  });
}
