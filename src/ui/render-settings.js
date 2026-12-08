/**
 * Tab 5: BYOK DeepSeek API Settings, Data Status, Backup, and Mobile PWA Guide.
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
  const installed = getInstalledAppVersion();
  const hasNewVer = Boolean(updateState?.hasUpdate && updateState?.latestRelease);
  const checkingUpd = Boolean(updateState?.checking);

  container.innerHTML = `
    <div class="card">
      <div class="card-title">
        <span>🔑 DeepSeek 密钥配置（自带 Key · 仅存本机）</span>
        <span class="pill ${settings.apiKey?.trim() ? 'pill-green' : 'pill-muted'}">${settings.apiKey?.trim() ? '已配置' : '未配置'}</span>
      </div>
      <div class="muted" style="margin-bottom:8px">
        你的 API Key 只保存在本机设备里，由手机直连官方 DeepSeek 接口，不经过任何第三方中转服务器。
      </div>

      <div class="row" style="margin-bottom:8px">
        <button id="btn-open-ds-platform" type="button" class="btn-link-cta" style="flex:1">
          🌐 去 DeepSeek 开放平台创建 / 充值 Key ↗
        </button>
        <button id="btn-copy-ds-url" type="button" class="btn btn-sm" title="复制开放平台网址">📋 复制</button>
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

      <label class="row" style="margin-top:10px; font-size:12px; color:#e2e8f0; cursor:pointer">
        <input id="chk-red-team" type="checkbox" ${settings.redTeamAudit !== false ? 'checked' : ''} />
        <span>🛡️ 内置红队对抗审查（推荐开启 · 每次输出对照 N5.3 官库逐档复核并自动拦修漏洞）</span>
      </label>

      <div class="row" style="margin-top:10px">
        <button id="btn-save-settings" class="btn btn-primary" style="flex:1">保存配置</button>
        <button id="btn-test-api" class="btn">测试连通性</button>
      </div>
    </div>

    <div class="card">
      <div class="card-title">
        <span>📦 内置离线数据底座</span>
        <span class="pill pill-cyan">已离线就绪</span>
      </div>
      <div class="unit-meta">
        • 规则版本：<strong>${escapeHtml(meta?.edition || 'Infinity N5.3 + ITS Season 18')}</strong><br>
        • 数据日期：<strong>${escapeHtml(meta?.dataDate || '2026-12-08')}</strong>（已同步官方最新调分与 20 个 ITS18 任务）<br>
        • 已收录阵营/分队：<strong>${meta?.factions?.length || 46}</strong> 个（全阵营 + Legacy 分队，断网也能查）<br>
        • 智能识图与 PDF 直读：有 Key 时直连 DeepSeek 识图/PDF 精校入 N5.3 官库；断网/无 Key 自动回退离线解析
      </div>
    </div>

    <div class="card">
      <div class="card-title"><span>📖 新手与连接指南</span></div>
      <div class="muted" style="margin-bottom:8px">
        首次使用不知道怎么获取 DeepSeek API Key，或想快速看懂 3 步桌边用法？随时点下面重看：
      </div>
      <div class="row">
        <button id="btn-open-api-guide" type="button" class="btn" style="flex:1">🔑 API 连接指南</button>
        <button id="btn-open-usage-guide" type="button" class="btn" style="flex:1">⚡ 1分钟上手指南</button>
      </div>
    </div>

    <div class="card">
      <div class="card-title"><span>📱 运行模式说明</span></div>
      <div class="unit-meta" style="line-height:1.65">
        ${
          location.hostname === 'appassets.androidplatform.net'
            ? '<strong>当前为独立离线 Android APK 模式：</strong>所有 46 个正式阵营 N5.3 数据、ITS18 任务与 <code>pdf.js</code> 均已打包在本机 App 内，<strong>无需任何服务器</strong>；仅在主动向 DeepSeek 提问时由手机直连 <code>api.deepseek.com</code>。'
            : '<strong>iPhone (Safari)：</strong>用 Safari 打开部署后的网址 → 点底部中间「分享」图标 → 选择<strong>「添加到主屏幕」</strong>。<br><strong>Android (Chrome / Edge)：</strong>打开网址 → 菜单 → 选择<strong>「安装应用」/「添加到主屏幕」</strong>，或直接安装离线 APK。'
        }
      </div>
    </div>

    <div class="card">
      <div class="card-title"><span>🗂️ 对局数据管理</span></div>
      <div class="row">
        <button id="btn-reset-match" class="btn btn-danger" style="flex:1">清空当前对局（保留 API Key）</button>
      </div>
    </div>

    <div class="card">
      <div class="card-title">
        <span>ℹ️ 关于与版本更新</span>
        <span class="pill ${hasNewVer ? 'pill-amber' : 'pill-muted'}">${hasNewVer ? `有新版 ${escapeHtml(updateState.latestRelease.tag)}` : `v${escapeHtml(installed.version)}`}</span>
      </div>
      <div class="unit-meta" style="line-height:1.7">
        • 应用：<strong>INFI-TAC · Infinity N5.3 暗表与实战陪练</strong><br>
        • 当前版本：<strong>v${escapeHtml(installed.version)}</strong>（Build ${installed.versionCode} · 开源协议 MIT）<br>
        • 作者：<strong>森田</strong><br>
        • 联系邮箱：<strong id="btn-copy-email" style="color:var(--cyan); cursor:pointer; text-decoration:underline dotted" title="点击复制邮箱">1531349142@qq.com</strong> <span class="muted" style="font-size:11px">（点击复制）</span>
      </div>
      <div class="row" style="margin-top:9px">
        ${
          hasNewVer
            ? `<button id="btn-open-update" type="button" class="btn btn-primary" style="flex:1">🚀 升级到 ${escapeHtml(updateState.latestRelease.tag)}</button>`
            : `<button id="btn-check-update" type="button" class="btn" style="flex:1" ${checkingUpd ? 'disabled' : ''}>${checkingUpd ? '⏳ 正在检查更新...' : '🔄 检查新版本'}</button>`
        }
        <button id="btn-open-github" type="button" class="btn">GitHub ↗</button>
      </div>
    </div>
  `;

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
