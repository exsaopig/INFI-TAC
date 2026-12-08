/**
 * GitHub Release auto-update checker & Android native APK update modal.
 * - Primary metadata source: GitHub Releases Latest API
 * - Domestic China CDN fallbacks: jsDelivr / Fastly jsDelivr / proxy raw version.json
 * - APK download routes: Domestic mirror proxies <-> GitHub official direct with automatic failover
 */

import { escapeHtml, renderMarkdown } from './markdown.js';
import { copyTextWithFeedback, openExternalLink } from './onboarding.js';
import {
  APP_VERSION,
  APP_VERSION_CODE,
  GITHUB_OWNER,
  GITHUB_REPO,
  GITHUB_RELEASES_URL,
} from '../version.js';

export const GITHUB_API_LATEST_URL = `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases/latest`;
export const JSDELIVR_MANIFEST_URL = `https://cdn.jsdelivr.net/gh/${GITHUB_OWNER}/${GITHUB_REPO}@main/version.json`;
export const FASTLY_MANIFEST_URL = `https://fastly.jsdelivr.net/gh/${GITHUB_OWNER}/${GITHUB_REPO}@main/version.json`;
export const GHPROXY_RAW_MANIFEST_URL = `https://gh-proxy.com/https://raw.githubusercontent.com/${GITHUB_OWNER}/${GITHUB_REPO}/main/version.json`;

export const APK_MIRROR_PREFIXES = [
  { label: '国内镜像 1 (gh-proxy)', prefix: 'https://gh-proxy.com/' },
  { label: '国内镜像 2 (ghfast)', prefix: 'https://ghfast.top/' },
  { label: '国内镜像 3 (ghproxy.net)', prefix: 'https://ghproxy.net/' },
];

const STORAGE_LAST_CHECK_KEY = 'infi_tac_update_last_check_v1';
const STORAGE_IGNORED_TAG_KEY = 'infi_tac_update_ignored_tag_v1';
const STORAGE_ROUTE_PREF_KEY = 'infi_tac_update_route_v1';
const AUTO_CHECK_COOLDOWN_MS = 6 * 60 * 60 * 1000; // 6 hours

export function normalizeVersion(raw) {
  return String(raw || '')
    .trim()
    .replace(/^[vV]/, '')
    .split(/[-+]/)[0]
    .trim();
}

export function compareSemver(a, b) {
  const pa = normalizeVersion(a)
    .split('.')
    .map((n) => Number.parseInt(n, 10) || 0);
  const pb = normalizeVersion(b)
    .split('.')
    .map((n) => Number.parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const va = pa[i] || 0;
    const vb = pb[i] || 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  return 0;
}

export function isRemoteNewer(current, remote) {
  if (!remote || !remote.version) return false;
  const cmp = compareSemver(remote.version, current?.version || APP_VERSION);
  if (cmp > 0) return true;
  if (cmp < 0) return false;
  const curCode = Number(current?.versionCode || 0);
  const remCode = Number(remote.versionCode || 0);
  return remCode > 0 && curCode > 0 && remCode > curCode;
}

export function extractSha256FromNotes(notes) {
  const m = String(notes || '').match(/SHA-?256\s*[:：]\s*`?([0-9a-fA-F]{64})`?/i);
  return m ? m[1].toLowerCase() : '';
}

export function parseGitHubRelease(json) {
  if (!json || typeof json !== 'object') return null;
  if (json.draft || json.prerelease) return null;
  const tag = String(json.tag_name || '').trim();
  const version = normalizeVersion(tag);
  if (!version) return null;

  const assets = Array.isArray(json.assets) ? json.assets : [];
  const apkAsset =
    assets.find((a) => /\.apk$/i.test(String(a?.name || '')) && /INFI-TAC/i.test(String(a?.name || ''))) ||
    assets.find((a) => /\.apk$/i.test(String(a?.name || '')));

  const notes = String(json.body || '').trim();
  return {
    version,
    versionCode: 0,
    tag: tag || `v${version}`,
    publishedAt: String(json.published_at || ''),
    apkName: apkAsset?.name || 'INFI-TAC-N5.3.apk',
    apkSize: Number(apkAsset?.size || 0),
    apkSha256: extractSha256FromNotes(notes),
    downloadUrl: String(apkAsset?.browser_download_url || ''),
    releaseUrl: String(json.html_url || GITHUB_RELEASES_URL),
    notes,
    source: 'GitHub 官方 API',
  };
}

export function parseVersionManifest(json, sourceLabel = '国内 CDN 镜像') {
  if (!json || typeof json !== 'object') return null;
  const version = normalizeVersion(json.version || json.tag);
  if (!version) return null;
  const tag = String(json.tag || `v${version}`).trim();
  const notes = String(json.notes || '').trim();
  const sha = String(json.apkSha256 || extractSha256FromNotes(notes) || '').trim().toLowerCase();
  return {
    version,
    versionCode: Number(json.versionCode || 0),
    tag,
    publishedAt: String(json.publishedAt || ''),
    apkName: String(json.apkName || 'INFI-TAC-N5.3.apk'),
    apkSize: Number(json.apkSize || 0),
    apkSha256: /^[0-9a-f]{64}$/.test(sha) ? sha : '',
    downloadUrl: String(json.downloadUrl || ''),
    releaseUrl: String(json.releaseUrl || `${GITHUB_RELEASES_URL}/tag/${tag}`),
    notes,
    source: sourceLabel,
  };
}

export function buildDownloadCandidates(downloadUrl, preferMirror = true) {
  const direct = String(downloadUrl || '').trim();
  if (!/^https?:\/\//i.test(direct)) return [];
  const mirrors = APK_MIRROR_PREFIXES.map((m) => ({
    label: m.label,
    url: `${m.prefix}${direct}`,
  }));
  const official = { label: 'GitHub 官方直连', url: direct };
  return preferMirror ? [...mirrors, official] : [official, ...mirrors];
}

export function formatBytes(bytes) {
  const n = Number(bytes || 0);
  if (!Number.isFinite(n) || n <= 0) return '未知大小';
  if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  if (n >= 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${n} B`;
}

export function formatSpeed(bps) {
  const n = Number(bps || 0);
  if (!Number.isFinite(n) || n <= 0) return '';
  if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB/s`;
  return `${(n / 1024).toFixed(0)} KB/s`;
}

async function fetchJsonWithTimeout(url, { fetchImpl = fetch, timeoutMs = 6000, headers = {} } = {}) {
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
  try {
    const resp = await fetchImpl(url, {
      method: 'GET',
      headers,
      cache: 'no-store',
      signal: ctrl?.signal,
    });
    if (!resp || !resp.ok) {
      throw new Error(`HTTP ${resp?.status || 'ERR'}`);
    }
    return await resp.json();
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Check GitHub latest release with automatic domestic CDN manifest fallbacks.
 */
export async function checkForAppUpdate({
  currentVersion = APP_VERSION,
  currentVersionCode = APP_VERSION_CODE,
  fetchImpl = globalThis.fetch,
  timeoutMs = 6500,
} = {}) {
  const cacheBust = Math.floor(Date.now() / 300000); // 5-min bucket
  const sources = [
    {
      url: GITHUB_API_LATEST_URL,
      headers: { Accept: 'application/vnd.github+json' },
      parse: (j) => parseGitHubRelease(j),
      label: 'GitHub 官方 API',
    },
    {
      url: `${JSDELIVR_MANIFEST_URL}?t=${cacheBust}`,
      headers: { Accept: 'application/json' },
      parse: (j) => parseVersionManifest(j, 'jsDelivr 国内镜像'),
      label: 'jsDelivr 国内镜像',
    },
    {
      url: `${FASTLY_MANIFEST_URL}?t=${cacheBust}`,
      headers: { Accept: 'application/json' },
      parse: (j) => parseVersionManifest(j, 'Fastly 国内镜像'),
      label: 'Fastly 国内镜像',
    },
    {
      url: `${GHPROXY_RAW_MANIFEST_URL}?t=${cacheBust}`,
      headers: { Accept: 'application/json' },
      parse: (j) => parseVersionManifest(j, 'gh-proxy 镜像'),
      label: 'gh-proxy 镜像',
    },
  ];

  const errors = [];
  for (const src of sources) {
    try {
      const json = await fetchJsonWithTimeout(src.url, {
        fetchImpl,
        timeoutMs,
        headers: src.headers,
      });
      const parsed = src.parse(json);
      if (parsed && parsed.version) {
        const current = { version: currentVersion, versionCode: currentVersionCode };
        return {
          ok: true,
          current,
          latest: parsed,
          hasUpdate: isRemoteNewer(current, parsed),
        };
      }
      errors.push(`${src.label}: 未包含有效版本信息`);
    } catch (err) {
      errors.push(`${src.label}: ${err?.name === 'AbortError' ? '连接超时' : err?.message || '请求失败'}`);
    }
  }

  return {
    ok: false,
    error: errors[0] || '无法连接到更新服务器',
    details: errors,
  };
}

export function isAndroidUpdaterAvailable() {
  try {
    return Boolean(
      typeof window !== 'undefined' &&
        window.AndroidUpdater &&
        typeof window.AndroidUpdater.isAvailable === 'function' &&
        window.AndroidUpdater.isAvailable()
    );
  } catch {
    return false;
  }
}

export function getInstalledAppVersion() {
  try {
    if (isAndroidUpdaterAvailable() && typeof window.AndroidUpdater.getVersionInfo === 'function') {
      const parsed = JSON.parse(window.AndroidUpdater.getVersionInfo() || '{}');
      if (parsed.versionName) {
        return {
          version: normalizeVersion(parsed.versionName) || APP_VERSION,
          versionCode: Number(parsed.versionCode || APP_VERSION_CODE),
          native: true,
        };
      }
    }
  } catch {
    // fallback to bundled version
  }
  return {
    version: APP_VERSION,
    versionCode: APP_VERSION_CODE,
    native: false,
  };
}

function getStorage(key, fallback = '') {
  try {
    const v = localStorage.getItem(key);
    return v == null ? fallback : v;
  } catch {
    return fallback;
  }
}

function setStorage(key, val) {
  try {
    if (val == null || val === '') localStorage.removeItem(key);
    else localStorage.setItem(key, String(val));
  } catch {
    // ignore storage errors
  }
}

export function shouldAutoCheckUpdate(nowMs = Date.now()) {
  const last = Number(getStorage(STORAGE_LAST_CHECK_KEY, '0')) || 0;
  return nowMs - last >= AUTO_CHECK_COOLDOWN_MS;
}

export function markUpdateChecked(nowMs = Date.now()) {
  setStorage(STORAGE_LAST_CHECK_KEY, String(nowMs));
}

export function getIgnoredUpdateTag() {
  return getStorage(STORAGE_IGNORED_TAG_KEY, '');
}

export function setIgnoredUpdateTag(tag) {
  setStorage(STORAGE_IGNORED_TAG_KEY, tag || '');
}

export function getPreferredRoute() {
  return getStorage(STORAGE_ROUTE_PREF_KEY, 'mirror') === 'direct' ? 'direct' : 'mirror';
}

export function setPreferredRoute(route) {
  setStorage(STORAGE_ROUTE_PREF_KEY, route === 'direct' ? 'direct' : 'mirror');
}

/**
 * Silent startup update check (Android APK mode only, 6h cooldown, zero interruption on failure).
 */
export function maybeAutoCheckUpdate(app) {
  if (!isAndroidUpdaterAvailable()) return;
  if (!shouldAutoCheckUpdate()) return;

  setTimeout(async () => {
    // Do not interrupt if onboarding modal is currently displayed
    const obRoot = document.getElementById('modal-root');
    if (obRoot && !obRoot.classList.contains('hidden')) return;

    const current = getInstalledAppVersion();
    const res = await checkForAppUpdate({
      currentVersion: current.version,
      currentVersionCode: current.versionCode,
    });
    if (!res.ok) return;

    markUpdateChecked();
    app.updateState = {
      ...app.updateState,
      checking: false,
      latestRelease: res.latest,
      hasUpdate: res.hasUpdate,
      lastCheckedAt: Date.now(),
    };
    app.updateSettingsBadge?.();

    if (res.hasUpdate && res.latest.tag !== getIgnoredUpdateTag()) {
      openUpdateModal(app, res.latest);
    }
  }, 2400);
}

/**
 * Manual update check triggered by user in Settings tab.
 */
export async function manualCheckUpdate(app) {
  if (app.updateState?.checking) return;
  app.updateState = { ...app.updateState, checking: true };
  if (app.activeTab === 'settings') app.render();

  const current = getInstalledAppVersion();
  const res = await checkForAppUpdate({
    currentVersion: current.version,
    currentVersionCode: current.versionCode,
  });

  app.updateState = {
    ...app.updateState,
    checking: false,
    latestRelease: res.ok ? res.latest : app.updateState?.latestRelease || null,
    hasUpdate: res.ok ? res.hasUpdate : Boolean(app.updateState?.hasUpdate),
    lastCheckedAt: Date.now(),
  };
  app.updateSettingsBadge?.();
  if (app.activeTab === 'settings') app.render();

  if (!res.ok) {
    app.toast(`检查更新失败：${res.error}`);
    return;
  }

  markUpdateChecked();
  if (res.hasUpdate) {
    openUpdateModal(app, res.latest);
  } else {
    app.toast(`✅ 当前已是最新版本（v${current.version}）`);
  }
}

/**
 * Display the release update modal with route selector, live native download progress, and install trigger.
 */
export function openUpdateModal(app, release) {
  const root = document.getElementById('update-modal-root') || document.getElementById('modal-root');
  if (!root || !release) return;

  const current = getInstalledAppVersion();
  const nativeCapable = isAndroidUpdaterAvailable();
  let route = getPreferredRoute(); // 'mirror' | 'direct'
  let dlState = 'idle'; // 'idle' | 'connecting' | 'downloading' | 'downloaded' | 'need_install_permission' | 'permission_denied' | 'installing' | 'error'
  let percent = 0;
  let downloadedBytes = 0;
  let totalBytes = release.apkSize || 0;
  let speedBps = 0;
  let statusText = '';
  let sourceLabel = '';
  let hasReadyApk = false;

  const cleanupListener = () => {
    if (window.__onAppUpdateEvent === onNativeEvent) {
      window.__onAppUpdateEvent = null;
    }
  };

  const close = () => {
    if (dlState === 'connecting' || dlState === 'downloading') {
      try {
        window.AndroidUpdater?.cancelUpdateDownload?.();
      } catch {
        // ignore
      }
    }
    cleanupListener();
    root.classList.add('hidden');
    root.innerHTML = '';
  };

  const onNativeEvent = (ev) => {
    if (!ev || typeof ev !== 'object') return;
    const st = String(ev.state || '');
    if (st === 'connecting') {
      dlState = 'connecting';
      sourceLabel = ev.sourceLabel || '';
      statusText = ev.message || '正在连接下载节点...';
    } else if (st === 'downloading') {
      dlState = 'downloading';
      percent = typeof ev.percent === 'number' ? ev.percent : percent;
      downloadedBytes = Number(ev.downloadedBytes || 0);
      totalBytes = Number(ev.totalBytes || release.apkSize || 0);
      speedBps = Number(ev.speedBps || 0);
      sourceLabel = ev.sourceLabel || sourceLabel;
      statusText = `正在通过 ${sourceLabel || '节点'} 下载...`;
    } else if (st === 'downloaded') {
      dlState = 'downloaded';
      hasReadyApk = true;
      percent = 100;
      statusText = ev.message || '下载校验完成，正在唤起安装...';
    } else if (st === 'need_install_permission') {
      dlState = 'need_install_permission';
      hasReadyApk = true;
      statusText = ev.message || '请在系统设置中允许安装未知应用';
    } else if (st === 'permission_denied') {
      dlState = 'permission_denied';
      hasReadyApk = true;
      statusText = ev.message || '尚未授予安装权限，请开启后重试';
    } else if (st === 'installing') {
      dlState = 'installing';
      hasReadyApk = true;
      statusText = ev.message || '已打开系统安装器，请确认更新';
    } else if (st === 'cancelled') {
      dlState = 'idle';
      statusText = '';
    } else if (st === 'error') {
      dlState = 'error';
      statusText = ev.message || '下载失败，请切换线路或使用浏览器下载';
    }
    paint();
  };

  window.__onAppUpdateEvent = onNativeEvent;

  const paint = () => {
    const isBusy = dlState === 'connecting' || dlState === 'downloading';
    const notesHtml = release.notes
      ? renderMarkdown(release.notes)
      : '<p class="muted">本次发布包含体验优化与问题修复。</p>';

    const pctSafe = Math.max(0, Math.min(100, percent >= 0 ? percent : 0));
    const speedStr = formatSpeed(speedBps);
    const bytesStr =
      downloadedBytes > 0
        ? `${formatBytes(downloadedBytes)}${totalBytes > 0 ? ` / ${formatBytes(totalBytes)}` : ''}`
        : totalBytes > 0
          ? formatBytes(totalBytes)
          : '';

    const progressBlock = isBusy
      ? `
        <div class="update-progress-box">
          <div class="row-between" style="font-size:11.5px; margin-bottom:5px">
            <span style="color:var(--cyan); font-weight:700">${escapeHtml(statusText || '准备下载...')}</span>
            <span class="muted">${percent >= 0 ? `${pctSafe}%` : '...'}</span>
          </div>
          <div class="update-progress-track">
            <div class="update-progress-fill" style="width:${percent >= 0 ? pctSafe : 35}%"></div>
          </div>
          <div class="row-between muted" style="font-size:11px; margin-top:5px">
            <span>${escapeHtml(bytesStr)}</span>
            <span>${escapeHtml(speedStr)}</span>
          </div>
        </div>
      `
      : statusText
        ? `<div class="alert ${dlState === 'error' || dlState === 'permission_denied' ? 'alert-high' : 'alert-info'}" style="margin:8px 0 0; padding:7px 9px; font-size:12px">${escapeHtml(statusText)}</div>`
        : '';

    const primaryActionHtml = (() => {
      if (!nativeCapable || !release.downloadUrl) {
        return `<button type="button" id="upd-open-browser" class="btn btn-primary" style="flex:1">🌐 前往 GitHub 下载最新 APK ↗</button>`;
      }
      if (isBusy) {
        return `<button type="button" id="upd-cancel" class="btn btn-danger" style="flex:1">取消下载</button>`;
      }
      if (hasReadyApk && (dlState === 'installing' || dlState === 'need_install_permission' || dlState === 'permission_denied' || dlState === 'downloaded')) {
        return `<button type="button" id="upd-retry-install" class="btn btn-primary" style="flex:1">📦 重新拉起系统安装器</button>`;
      }
      return `<button type="button" id="upd-start-dl" class="btn btn-primary" style="flex:1">⬇️ 立即下载并更新（${escapeHtml(formatBytes(release.apkSize))}）</button>`;
    })();

    const routeSelectorHtml =
      nativeCapable && release.downloadUrl
        ? `
          <div class="section-label" style="margin-top:8px">下载路线（失败时自动切换备用线路）</div>
          <div class="seg-bar" style="margin-bottom:8px">
            <button type="button" class="seg-btn ${route === 'mirror' ? 'active' : ''}" data-upd-route="mirror" ${isBusy ? 'disabled' : ''}>🚀 国内镜像加速</button>
            <button type="button" class="seg-btn ${route === 'direct' ? 'active' : ''}" data-upd-route="direct" ${isBusy ? 'disabled' : ''}>🌐 GitHub 直连</button>
          </div>
        `
        : '';

    root.innerHTML = `
      <div class="modal-sheet">
        <div class="modal-header">
          <div class="modal-title">🚀 发现新版本 ${escapeHtml(release.tag)}</div>
          <button type="button" id="upd-close" class="modal-close" aria-label="关闭">✕</button>
        </div>
        <div class="modal-body">
          <div class="row-wrap" style="margin-bottom:8px">
            <span class="pill pill-muted">当前 v${escapeHtml(current.version)}</span>
            <span style="color:var(--text-dim); font-size:12px">→</span>
            <span class="pill pill-cyan">最新 v${escapeHtml(release.version)}</span>
            ${release.apkSize > 0 ? `<span class="pill pill-muted">${escapeHtml(formatBytes(release.apkSize))}</span>` : ''}
            <span class="pill pill-green">${escapeHtml(release.source || 'GitHub')}</span>
          </div>

          <div class="section-label" style="margin-top:4px">更新内容</div>
          <div class="update-notes-box md-body">${notesHtml}</div>

          ${routeSelectorHtml}
          ${progressBlock}

          <div class="row" style="margin-top:10px">
            ${primaryActionHtml}
          </div>

          <div class="row" style="margin-top:7px">
            <button type="button" id="upd-browser-fallback" class="btn btn-sm" style="flex:1">🌐 浏览器打开 Release</button>
            <button type="button" id="upd-copy-link" class="btn btn-sm" title="复制下载链接">📋 复制链接</button>
            <button type="button" id="upd-ignore" class="btn btn-sm">忽略此版本</button>
          </div>
        </div>
      </div>
    `;

    root.classList.remove('hidden');

    root.querySelector('#upd-close')?.addEventListener('click', close);
    root.onclick = (ev) => {
      if (ev.target === root && !isBusy) close();
    };

    root.querySelectorAll('[data-upd-route]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (isBusy) return;
        route = btn.dataset.updRoute === 'direct' ? 'direct' : 'mirror';
        setPreferredRoute(route);
        paint();
      });
    });

    root.querySelector('#upd-start-dl')?.addEventListener('click', () => {
      const candidates = buildDownloadCandidates(release.downloadUrl, route === 'mirror');
      if (!candidates.length) {
        app.toast('该版本未附带 APK 下载链接，请打开浏览器查看');
        return;
      }
      dlState = 'connecting';
      percent = 0;
      downloadedBytes = 0;
      speedBps = 0;
      hasReadyApk = false;
      statusText = '正在初始化下载...';
      paint();
      try {
        window.AndroidUpdater.startUpdateDownload(
          JSON.stringify(candidates),
          release.tag,
          release.apkSize || -1,
          release.apkSha256 || ''
        );
      } catch (err) {
        dlState = 'error';
        statusText = `无法启动下载：${err?.message || err}`;
        paint();
      }
    });

    root.querySelector('#upd-cancel')?.addEventListener('click', () => {
      try {
        window.AndroidUpdater?.cancelUpdateDownload?.();
      } catch {
        // ignore
      }
    });

    root.querySelector('#upd-retry-install')?.addEventListener('click', () => {
      try {
        window.AndroidUpdater?.retryInstall?.();
      } catch (err) {
        app.toast(`拉起安装失败：${err?.message || err}`);
      }
    });

    const openReleaseInBrowser = () => {
      const target =
        route === 'mirror' && release.downloadUrl
          ? buildDownloadCandidates(release.downloadUrl, true)[0]?.url || release.releaseUrl
          : release.releaseUrl || release.downloadUrl;
      openExternalLink(target, app);
    };

    root.querySelector('#upd-open-browser')?.addEventListener('click', openReleaseInBrowser);
    root.querySelector('#upd-browser-fallback')?.addEventListener('click', () => {
      openExternalLink(release.releaseUrl || release.downloadUrl, app);
    });

    root.querySelector('#upd-copy-link')?.addEventListener('click', () => {
      const link = release.downloadUrl || release.releaseUrl;
      copyTextWithFeedback(link, app, '已复制 APK 下载链接');
    });

    root.querySelector('#upd-ignore')?.addEventListener('click', () => {
      setIgnoredUpdateTag(release.tag);
      app.toast(`已忽略 ${release.tag} 提醒（随时可在设置中手动检查）`);
      close();
    });
  };

  paint();
}
