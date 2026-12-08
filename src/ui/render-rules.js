/**
 * Tab 4: Instant Offline Infinity N5.3 Rules & ITS Season 18 (Overheat) Reference.
 */

import { escapeHtml } from './markdown.js';
import { compactKey } from '../engine/vector-search.js';

const CATEGORIES = ['全部', 'ITS 18 任务', 'N5.3更新', '部署几何', '暗表规则', '指挥系统', '隐蔽与标记', '部署技能', '额外可能性', '反制工具'];

export function renderRulesTab(container, app) {
  const { rules, its18, uiState } = app;
  const cat = uiState.rulesCategory || '全部';

  const buildResultsHtml = (rawSearch) => {
    const raw = String(rawSearch || '').trim();
    const qCompact = compactKey(raw);
    const qTokens = raw
      .split(/[\s,，/]+/)
      .map(compactKey)
      .filter(Boolean);

    // 100% space-, case-, diacritic-, and punctuation-insensitive matching
    const matchKw = (text) => {
      if (!qCompact) return true;
      const hay = compactKey(text);
      if (hay.includes(qCompact)) return true;
      return qTokens.length > 1 && qTokens.every((tok) => hay.includes(tok));
    };

    const filteredRules =
      cat === 'ITS 18 任务'
        ? []
        : (rules?.entries || []).filter((r) => {
            if (cat !== '全部' && r.category !== cat) return false;
            return matchKw(`${r.zhTitle} ${r.title} ${(r.tags || []).join(' ')} ${r.summary}`);
          });

    const filteredMissions =
      cat !== '全部' && cat !== 'ITS 18 任务'
        ? []
        : (its18?.missions || []).filter((m) =>
            matchKw(`${m.zhName} ${m.name} ${(m.keyRoles || []).join(' ')} ${m.summary}`)
          );

    return `
      ${
        filteredRules.length
          ? `<div class="section-label">N5.3 核心规则速查 (${filteredRules.length})</div>` +
            filteredRules
              .map(
                (r) => `
            <div class="card card-tight">
              <div class="card-title">
                <span>${escapeHtml(r.zhTitle || r.title)}</span>
                <span class="pill pill-cyan">${escapeHtml(r.category || 'N5.3')}</span>
              </div>
              <div style="font-size:12.5px; white-space:pre-line; color:#cbd5e1">${escapeHtml(r.summary)}</div>
            </div>
          `
              )
              .join('')
          : ''
      }

      ${
        filteredMissions.length
          ? `<div class="section-label">ITS Season 18: Overheat 任务池 (${filteredMissions.length}/20)</div>` +
            filteredMissions
              .map(
                (m) => `
            <div class="card card-tight">
              <div class="card-title">
                <span>${escapeHtml(m.zhName)} <span class="muted">${escapeHtml(m.name)}</span></span>
                <div class="row">
                  ${m.isNew ? '<span class="pill pill-amber">S18新</span>' : ''}
                  <span class="pill pill-muted">DZ ${escapeHtml(m.dz)} · 机密 ${m.classifieds}</span>
                </div>
              </div>
              <div style="font-size:12.5px; color:#cbd5e1">${escapeHtml(m.summary)}</div>
              <div class="row-wrap" style="margin-top:6px">
                ${(m.keyRoles || []).map((k) => `<span class="pill pill-cyan">${escapeHtml(k)}</span>`).join('')}
              </div>
            </div>
          `
              )
              .join('')
          : ''
      }

      ${
        !filteredRules.length && !filteredMissions.length
          ? '<div class="card muted" style="text-align:center">未找到匹配的规则或任务条目。</div>'
          : ''
      }
    `;
  };

  container.innerHTML = `
    <div class="card card-tight">
      <input id="rules-search" class="input" placeholder="秒搜 N5.3 规则或 ITS 18 任务（支持无空格/大小写不敏感，如 doublebind, minelayer）..." value="${escapeHtml(uiState.rulesSearch || '')}" />
      <div class="chip-group" style="margin-top:8px; margin-bottom:0">
        ${CATEGORIES.map(
          (c) => `<button class="chip ${cat === c ? 'active' : ''}" data-rcat="${escapeHtml(c)}">${escapeHtml(c)}</button>`
        ).join('')}
      </div>
    </div>
    <div id="rules-results-container">${buildResultsHtml(uiState.rulesSearch || '')}</div>
  `;

  const searchEl = container.querySelector('#rules-search');
  const resultsEl = container.querySelector('#rules-results-container');
  if (searchEl && resultsEl) {
    let isComposing = false;
    const refreshOnly = () => {
      uiState.rulesSearch = searchEl.value;
      resultsEl.innerHTML = buildResultsHtml(searchEl.value);
    };
    searchEl.addEventListener('compositionstart', () => {
      isComposing = true;
    });
    searchEl.addEventListener('compositionend', () => {
      isComposing = false;
      refreshOnly();
    });
    searchEl.addEventListener('input', () => {
      if (!isComposing) refreshOnly();
    });
  }

  container.querySelectorAll('[data-rcat]').forEach((b) =>
    b.addEventListener('click', () => {
      uiState.rulesCategory = b.dataset.rcat;
      app.render();
    })
  );
}
