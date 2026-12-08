/**
 * Tab 4: High-Readability Offline Infinity N5.3 Rules & ITS Season 18 (Overheat) Reference.
 * Features dedicated Rules vs ITS18 segmented switcher, single-row category rail,
 * and structured numbered rule clauses with bold lead-in terms.
 */

import { escapeHtml } from './markdown.js';
import { compactKey } from '../engine/vector-search.js';

const RULE_CATEGORIES = ['全部', 'N5.3更新', '部署几何', '暗表规则', '指挥系统', '隐蔽与标记', '部署技能', '额外可能性', '反制工具'];

/**
 * Turn dense multi-line rule summaries ("1) Key: body\n2) Key: body") into clean scannable list rows
 * with numbered chips and bold lead-in terms before the first colon.
 */
function formatRuleSummaryHtml(summary) {
  const lines = String(summary || '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  if (!lines.length) return '';

  const formatLeadIn = (text) => {
    const colonIdx = text.search(/[：:]/);
    if (colonIdx > 0 && colonIdx <= 26) {
      const head = text.slice(0, colonIdx + 1);
      const rest = text.slice(colonIdx + 1).trim();
      return `<strong>${escapeHtml(head)}</strong> ${escapeHtml(rest)}`;
    }
    return escapeHtml(text);
  };

  const numberedLines = lines.filter((l) => /^\d+[.)、]\s*/.test(l));
  if (numberedLines.length >= 2) {
    return `<ul class="rule-list">${lines
      .map((l) => {
        const m = l.match(/^(\d+)[.)、]\s*(.+)$/);
        if (m) {
          return `<li class="rule-item"><span class="rule-num">${escapeHtml(m[1])}</span><div class="rule-item-text">${formatLeadIn(m[2])}</div></li>`;
        }
        return `<li class="rule-item"><div class="rule-item-text">${formatLeadIn(l)}</div></li>`;
      })
      .join('')}</ul>`;
  }

  return `<div class="text-body" style="white-space:pre-line">${lines.map(formatLeadIn).join('<br>')}</div>`;
}

export function renderRulesTab(container, app) {
  const { rules, its18, uiState, state } = app;
  const section = uiState.rulesSection || 'rules'; // 'rules' | 'missions'
  const cat = uiState.rulesCategory || '全部';
  const hasEnemy = Boolean(state.enemyList?.factionId);

  const buildResultsHtml = (rawSearch) => {
    const raw = String(rawSearch || '').trim();
    const qCompact = compactKey(raw);
    const qTokens = raw
      .split(/[\s,，/]+/)
      .map(compactKey)
      .filter(Boolean);

    const matchKw = (text) => {
      if (!qCompact) return true;
      const hay = compactKey(text);
      if (hay.includes(qCompact)) return true;
      return qTokens.length > 1 && qTokens.every((tok) => hay.includes(tok));
    };

    // When user actively types a search keyword, search BOTH rules and missions so nothing is missed!
    const showRules = Boolean(qCompact) || section === 'rules';
    const showMissions = Boolean(qCompact) || section === 'missions';

    const filteredRules = !showRules
      ? []
      : (rules?.entries || []).filter((r) => {
          if (!qCompact && cat !== '全部' && r.category !== cat) return false;
          return matchKw(`${r.zhTitle} ${r.title} ${(r.tags || []).join(' ')} ${r.summary}`);
        });

    const filteredMissions = !showMissions
      ? []
      : (its18?.missions || []).filter((m) =>
          matchKw(`${m.zhName} ${m.name} ${(m.keyRoles || []).join(' ')} ${m.summary}`)
        );

    return `
      ${
        filteredRules.length
          ? `<div class="section-label"><span>N5.3 核心规则速查</span><span>${filteredRules.length} 条</span></div>` +
            filteredRules
              .map(
                (r) => `
            <div class="card">
              <div class="card-title">
                <span>${escapeHtml(r.zhTitle || r.title)}</span>
                <span class="pill pill-cyan">${escapeHtml(r.category || 'N5.3')}</span>
              </div>
              ${formatRuleSummaryHtml(r.summary)}
              ${
                hasEnemy
                  ? `<div class="row" style="margin-top:10px; justify-content:flex-end">
                      <button type="button" class="btn btn-xs btn-ghost" data-ask-rule="${escapeHtml(r.zhTitle || r.title)}">结合当前暗表追问 →</button>
                    </div>`
                  : ''
              }
            </div>
          `
              )
              .join('')
          : ''
      }

      ${
        filteredMissions.length
          ? `<div class="section-label"><span>ITS Season 18: Overheat 任务池</span><span>${filteredMissions.length} / 20</span></div>` +
            filteredMissions
              .map(
                (m) => `
            <div class="card">
              <div class="card-title" style="align-items:flex-start">
                <div>
                  <div>${escapeHtml(m.zhName)}</div>
                  <div class="unit-subname">${escapeHtml(m.name)}</div>
                </div>
                <div class="row" style="gap:5px; flex-shrink:0">
                  ${m.isNew ? '<span class="pill pill-amber">S18新</span>' : ''}
                  <span class="pill pill-muted">DZ ${escapeHtml(m.dz)} · 机密 ${m.classifieds}</span>
                </div>
              </div>
              <div class="text-body">${escapeHtml(m.summary)}</div>
              <div class="tag-row" style="margin-top:8px">
                ${(m.keyRoles || []).map((k) => `<span class="tag tag-cyan">${escapeHtml(k)}</span>`).join('')}
              </div>
            </div>
          `
              )
              .join('')
          : ''
      }

      ${
        !filteredRules.length && !filteredMissions.length
          ? '<div class="card muted" style="text-align:center; padding:24px">未找到匹配的规则或任务条目。</div>'
          : ''
      }
    `;
  };

  container.innerHTML = `
    <div class="seg-bar">
      <button class="seg-btn ${section === 'rules' ? 'active' : ''}" data-rsec="rules">N5.3 核心规则</button>
      <button class="seg-btn ${section === 'missions' ? 'active' : ''}" data-rsec="missions">ITS 18 任务池 (20)</button>
    </div>

    <div class="card card-tight">
      <input id="rules-search" class="input" placeholder="秒搜 N5.3 规则或 ITS 18 任务（如 doublebind / minelayer / 拟态）..." value="${escapeHtml(uiState.rulesSearch || '')}" />
      ${
        section === 'rules'
          ? `<div class="chip-rail" style="margin-top:8px">
              ${RULE_CATEGORIES.map(
                (c) => `<button class="chip ${cat === c ? 'active' : ''}" data-rcat="${escapeHtml(c)}">${escapeHtml(c)}</button>`
              ).join('')}
            </div>`
          : ''
      }
    </div>
    <div id="rules-results-container">${buildResultsHtml(uiState.rulesSearch || '')}</div>
  `;

  const bindRuleActions = (root) => {
    root.querySelectorAll('[data-ask-rule]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const title = btn.dataset.askRule || '';
        uiState.querySubTab = 'chat';
        uiState.chatDraft = `结合当前对局，帮我用人话解释一下「${title}」实战中要注意哪些关键坑？`;
        app.switchTab('query');
      });
    });
  };
  bindRuleActions(container);

  const searchEl = container.querySelector('#rules-search');
  const resultsEl = container.querySelector('#rules-results-container');
  if (searchEl && resultsEl) {
    let isComposing = false;
    const refreshOnly = () => {
      uiState.rulesSearch = searchEl.value;
      resultsEl.innerHTML = buildResultsHtml(searchEl.value);
      bindRuleActions(resultsEl);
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

  container.querySelectorAll('[data-rsec]').forEach((b) =>
    b.addEventListener('click', () => {
      uiState.rulesSection = b.dataset.rsec;
      app.render();
    })
  );

  container.querySelectorAll('[data-rcat]').forEach((b) =>
    b.addEventListener('click', () => {
      uiState.rulesCategory = b.dataset.rcat;
      app.render();
    })
  );
}
