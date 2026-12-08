/**
 * Tab 3: High-Readability Mobile Query Workspace with 3 focused 1-hand sub-views:
 *   1. 战中快问 — Sticky bottom composer, 1-tap example prompt cards, structured AI Markdown answers
 *   2. 单手快筛 — Progressive-disclosure filter panel (results immediately visible above the fold!)
 *                + decluttered candidate cards with tabular loadout rows & tap-to-inspect popover
 *   3. 分队速搜 — Local vector similarity + 1-row quick trick rail + structured option rows
 */

import { escapeHtml, renderMarkdown } from './markdown.js';
import { getFactionData } from '../data/db.js';
import { solveMarkerQuery, ZONE_LABELS } from '../engine/marker-solver.js';
import { searchFactionUnits } from '../harness/tools.js';
import { runHarnessTurn, formatLocalDeterministicAnswer } from '../harness/orchestrator.js';
import { showUnitInspectPopover } from './render-intel.js';

const ZONES = [
  { id: 'dz', label: '0-12" 敌DZ' },
  { id: 'fd4', label: '12-16" 前+4' },
  { id: 'fd8', label: '16-20" 前+8' },
  { id: 'mid_own', label: '20-24" 渗透' },
  { id: 'outside_dz', label: '12-24" 外区' },
  { id: 'enemy_half', label: '>24" 过线' },
  { id: 'any', label: '全场' },
  { id: 'airborne', label: '空降/侧翼' },
];

const MARKER_TYPES = [
  { id: 'camo', label: '迷彩 Camo' },
  { id: 'decoy', label: '诱饵 Decoy' },
  { id: 'perimeter', label: '警戒/部署物' },
  { id: 'hd', label: '隐藏 HD' },
  { id: 'holo', label: '全息 Holo' },
  { id: 'imp', label: '冒充 IMP' },
  { id: 'any', label: '不限' },
];

const SILHOUETTES = [
  { val: 2, label: 'S2' },
  { val: 1, label: 'S1' },
  { val: null, label: '不限' },
  { val: 3, label: 'S3' },
  { val: 4, label: 'S4' },
  { val: 5, label: 'S5' },
  { val: 6, label: 'S6' },
  { val: 7, label: 'S7' },
  { val: 8, label: 'S8' },
  { val: 0, label: 'S0' },
];

const MIMETISMS = [
  { val: null, label: '不限' },
  { val: 0, label: '无拟态(0)·排雷' },
  { val: -3, label: '拟态-3·含雷' },
  { val: -6, label: '拟态-6·排雷' },
];

const CLUSTERS = [
  { val: 1, label: '1标' },
  { val: 2, label: '2标' },
  { val: 3, label: '3标' },
  { val: 4, label: '4标' },
  { val: 5, label: '5标' },
  { val: 6, label: '6标' },
  { val: 8, label: '8标' },
  { val: 10, label: '10标' },
  { val: 12, label: '12标' },
];

const PROXIMITIES = [
  { val: 'unknown', label: '看不出8"(默认)' },
  { val: 'clustered', label: '扎堆(<8")' },
  { val: 'dispersed', label: '分散(>8")' },
];

const SEARCH_SHORTCUTS = ['迷彩', '无拟态', '布雷', '诱饵', 'Madtrap', '中继器', '全息', '冒充', '隐藏部署', '空降', '尉官', '多光谱'];

const CHAT_EXAMPLES = [
  '他迷彩有三个，两个是前8，然后有13个令',
  '12-16 有四个迷彩标，最可能是啥组合？',
  '压中线俩迷彩标，会不会是本体带雷或诱饵？',
  '结合敌方暗表，最坐实的尉官是谁？有没有 CoC / 全息风险？',
];

const TOOL_HUMAN_LABELS = {
  solve_marker_or_zone: '排雷/区域推演',
  analyze_enemy_lieutenants: '尉官排查',
  set_enemy_table_orders: '同步桌面令数',
  record_enemy_reveal: '登记翻开暗棋',
  get_match_overview: '读取对局账本',
  get_faction_tactical_index: '检索分队暗棋',
  lookup_faction_unit: '查单位资料',
  search_n5_rules_and_its18: '查 N5.3 规则',
  search_infinity_wiki_live: '查官方 Wiki',
  auto_continue: '补全剩余内容',
  red_team_audit: '红队对抗审查',
};
const humanToolName = (name) => TOOL_HUMAN_LABELS[name] || name;

/**
 * Distill unit tags + threat badges into at most 4 high-signal, non-redundant inline tags.
 */
function buildConciseCandidateTags(u) {
  const out = [];
  const seen = new Set();
  const push = (label, cls = '') => {
    const key = label.toLowerCase();
    if (seen.has(key) || out.length >= 5) return;
    seen.add(key);
    out.push(`<span class="tag ${cls}">${escapeHtml(label)}</span>`);
  };

  if (u.maxMarkersPerCopy > 1) push(`最多${u.maxMarkersPerCopy}标`, 'tag-green');

  for (const b of u.threatBadges || []) {
    if (b.includes('尉官')) push(b, 'tag-red');
    else if (/^雷\(/.test(b)) {
      const mineShort = b.replace(/^雷\([^)]*\):\s*/, '埋雷: ');
      push(mineShort, 'tag-amber');
    } else if (/Mimetism|拟态/i.test(b)) {
      push(b.replace(/^Mimetism\s*/i, '拟态'), 'tag-cyan');
    } else if (/Hacker/i.test(b)) {
      push('黑客', 'tag-cyan');
    }
  }

  for (const t of u.tags || []) {
    if (/^HD$/i.test(t)) push('HD 隐藏', 'tag-red');
    else if (/^Infiltration$/i.test(t)) push('渗透', 'tag-cyan');
    else if (/^FD\+/i.test(t)) push(t, 'tag-cyan');
    else if (/^Camo/i.test(t)) push(t, 'tag-amber');
    else if (/^Decoy/i.test(t)) push(t, 'tag-cyan');
    else if (/^Holo/i.test(t)) push(t, 'tag-cyan');
    else if (/^IMP/i.test(t)) push(t, 'tag-red');
    else if (/^Minelayer$/i.test(t) && ![...seen].some((k) => k.startsWith('埋雷'))) push('可埋雷', 'tag-amber');
  }

  return out.join('');
}

/**
 * Filter option-level tags so we only highlight differentiating role traits (Lt, Minelayer, Hacker, HD)
 * instead of repeating unit-wide tags on every loadout line.
 */
function pickDiffOptionTags(o, unitTags) {
  const baseSet = new Set((unitTags || []).map((t) => String(t).toLowerCase()));
  const raw = [...new Set([...(o.tags || []), ...(o.isLt ? ['Lt'] : [])])];
  const keep = raw.filter((t) => {
    const low = t.toLowerCase();
    if (low === 'lt' || low === 'minelayer' || low === 'hacker' || low === 'coc') return true;
    return !baseSet.has(low);
  });
  return keep.slice(0, 3);
}

function renderDeterministicResultHtml(res) {
  if (!res || res.status !== 'ok') return '';

  const diagHtml = res.natureDiagnosis
    ? `
      <div class="alert alert-info" style="margin-bottom:10px">
        <div style="font-weight:800; color:var(--cyan); margin-bottom:4px">标记定性诊断</div>
        <div>${renderMarkdown(res.natureDiagnosis.verdict)}</div>
        <div class="tag-row">
          ${(res.natureDiagnosis.presentMechs || []).map((m) => `<span class="tag tag-amber">有: ${escapeHtml(m)}</span>`).join('')}
          ${(res.natureDiagnosis.absentMechs || []).map((m) => `<span class="tag">无: ${escapeHtml(m)}</span>`).join('')}
        </div>
      </div>
    `
    : '';

  const combosHtml =
    res.multiMarkerCombos?.length > 0
      ? `
        <div class="section-label" style="margin-top:4px">${res.query.clusterCount} 个标记最可能组合 (${res.multiMarkerCombos.length})</div>
        ${res.multiMarkerCombos
          .slice(0, 4)
          .map((c) => {
            const cls = c.likelihood === 'high' ? 'alert-high' : c.likelihood === 'medium' ? 'alert-warn' : 'alert-info';
            const badge =
              c.likelihood === 'high'
                ? '<span class="pill pill-red">高概率</span>'
                : c.likelihood === 'medium'
                  ? '<span class="pill pill-amber">可能</span>'
                  : '<span class="pill pill-muted">备选</span>';
            return `
              <div class="alert ${cls}">
                <div class="row-between" style="align-items:flex-start; gap:6px">
                  <div class="row-wrap" style="align-items:center">
                    ${badge}
                    <strong style="font-size:13.5px">${escapeHtml(c.composition)}</strong>
                  </div>
                  <span class="pill pill-cyan">${c.totalPts}pt / ${c.totalSwc}</span>
                </div>
                <div class="text-body" style="margin-top:5px">${escapeHtml(c.headline)}</div>
              </div>
            `;
          })
          .join('')}
      `
      : '';

  const directHtml = res.directCandidates.length
    ? res.directCandidates
        .map(
          (u) => `
        <div class="unit-item">
          <div class="row-between" style="align-items:flex-start">
            <div style="min-width:0; flex:1">
              <div class="unit-name">
                <button type="button" class="unit-inspect-link" data-q-inspect="${u.unitId}">${escapeHtml(u.unitName)}<span class="unit-inspect-hint"> ▾</span></button>
              </div>
              <div class="unit-subname">${escapeHtml(u.type)} · S${u.s ?? '-'} · AVA余${u.avaRemaining}</div>
            </div>
            <span class="pill pill-amber">${u.ptsRange} PT / ${u.swcRange}</span>
          </div>
          <div class="tag-row">${buildConciseCandidateTags(u)}</div>
          ${
            u.options?.length
              ? `<div class="loadout-list">${u.options
                  .slice(0, 4)
                  .map((o) => {
                    const diffTags = pickDiffOptionTags(o, u.tags);
                    return `
                      <div class="loadout-row">
                        <span class="loadout-price">${o.pts}pt / ${o.swc}</span>
                        <div class="loadout-body">
                          ${diffTags.length ? `<span class="loadout-role-tags">[${escapeHtml(diffTags.join(' · '))}] </span>` : ''}
                          ${escapeHtml((o.weapons || []).slice(0, 3).join(' · ') || o.optionName || '基础配置')}
                        </div>
                      </div>
                    `;
                  })
                  .join('')}</div>`
              : `<div class="unit-weapons">武器：${escapeHtml(u.keyWeapons.join(' · '))}</div>`
          }
        </div>
      `
        )
        .join('')
    : '<div class="alert alert-warn">在当前区域、剪影和剩余预算硬约束下<strong>无直接符合的本体单位</strong> → 请重点看上方「标记定性」与下方「额外可能性」！</div>';

  const adjacentHtml = res.adjacentZoneCandidates?.length
    ? `
      <div class="alert alert-info" style="margin-top:10px">
        <strong>${escapeHtml(res.adjacentZoneNote)}</strong>
        <div class="text-body" style="margin-top:5px">
          ${res.adjacentZoneCandidates
            .map((u) => `• <strong>${escapeHtml(u.unitName)}</strong> (${u.ptsRange}pt / ${u.swcRange}swc · ${escapeHtml(u.tags.slice(0, 3).join(' / '))})`)
            .join('<br>')}
        </div>
      </div>
    `
    : res.adjacentZoneNote
      ? `<div class="muted" style="margin-top:8px">${escapeHtml(res.adjacentZoneNote)}</div>`
      : '';

  const overHtml = res.overBudgetCandidates?.length
    ? `
      <details style="margin-top:8px">
        <summary>超当前估算预算/AVA 但该分队存在 (${res.overBudgetCandidates.length})</summary>
        <div class="muted" style="margin-top:5px">
          ${res.overBudgetCandidates.map((u) => `${escapeHtml(u.unitName)} (${u.ptsRange}pt/${u.swcRange}swc)`).join(' · ')}
        </div>
      </details>
    `
    : '';

  const extraHtml = res.extraPossibilities.length
    ? res.extraPossibilities
        .map((ep) => {
          const cls = ep.priority === 'high' ? 'alert-high' : ep.priority === 'medium' ? 'alert-warn' : 'alert-info';
          return `
            <div class="alert ${cls}">
              <strong>${escapeHtml(ep.category)}</strong>
              <div style="margin-top:2px">${escapeHtml(ep.headline)}</div>
              <div class="text-body" style="margin-top:5px">
                ${ep.items.slice(0, 6).map((it) => `• ${escapeHtml(it)}`).join('<br>')}
              </div>
            </div>
          `;
        })
        .join('')
    : '<div class="muted">该分队在此区域无额外地雷/全息/诱饵/冒充选项。</div>';

  const countersHtml = res.myCounters?.length
    ? `
      <div class="section-label">我方军表可用反制工具</div>
      ${res.myCounters
        .map(
          (c) => `
        <div class="unit-item">
          <div class="unit-name">${escapeHtml(c.unitName)} <span class="muted">WIP ${c.wip ?? '-'}</span></div>
          <div class="unit-weapons">${escapeHtml(c.tools.join(' · '))}</div>
        </div>
      `
        )
        .join('')}
    `
    : '';

  const mimBadge =
    res.query.mimetism === 0
      ? ' · 无拟态(0)'
      : res.query.mimetism === -3
        ? ' · 拟态-3'
        : res.query.mimetism === -6
          ? ' · 拟态-6'
          : '';

  return `
    <div class="card">
      <div class="card-title">
        <span>${escapeHtml(res.factionName)} · ${escapeHtml(res.query.zoneLabel)}${mimBadge}${res.query.clusterCount > 1 ? ` · ${res.query.clusterCount}标` : ''}</span>
        ${
          res.budget
            ? `<span class="pill pill-amber">余 ${res.budget.remainingPtsMin}-${res.budget.remainingPtsMax} PT / ${res.budget.remainingSwcMax}</span>`
            : '<span class="pill pill-muted">未限预算</span>'
        }
      </div>

      ${diagHtml}
      ${combosHtml}

      <div class="section-label">合法本体候选 (${res.directCandidates.length}) <span class="muted" style="font-weight:500">点击名字看全配置</span></div>
      ${directHtml}
      ${adjacentHtml}
      ${overHtml}

      <div class="section-label">额外可能性（地雷 / 诱饵 / 全息 / 冒充）</div>
      ${extraHtml}

      ${countersHtml}
    </div>
  `;
}

export async function renderQueryTab(container, app) {
  const { state, uiState, settings } = app;
  const q = uiState.quickQuery;
  const subTab = uiState.querySubTab || 'chat'; // 'chat' | 'filter' | 'search'
  const hasEnemy = Boolean(state.enemyList?.factionId);

  const subBarHtml = `
    <div class="seg-bar seg-3">
      <button class="seg-btn ${subTab === 'chat' ? 'active' : ''}" data-qsub="chat">战中快问</button>
      <button class="seg-btn ${subTab === 'filter' ? 'active' : ''}" data-qsub="filter">单手快筛</button>
      <button class="seg-btn ${subTab === 'search' ? 'active' : ''}" data-qsub="search">分队速搜</button>
    </div>
  `;

  if (!hasEnemy) {
    container.innerHTML = `
      ${subBarHtml}
      <div class="card" style="text-align:center; padding:32px 16px">
        <div style="font-weight:800; font-size:16px; color:var(--text-strong); margin-bottom:6px">请先导入敌方暗表或选定阵营</div>
        <div class="muted" style="margin-bottom:16px">导入敌方暗表或选定分队后，就能在这里直接口语排雷、拆解多标组合与速查单位。</div>
        <button class="btn btn-primary" id="btn-q-goto-import">前往导表 / 选阵营</button>
      </div>
    `;
    container.querySelectorAll('[data-qsub]').forEach((b) =>
      b.addEventListener('click', () => {
        uiState.querySubTab = b.dataset.qsub;
        app.render();
      })
    );
    container.querySelector('#btn-q-goto-import')?.addEventListener('click', () => app.switchTab('import'));
    return;
  }

  const enemyFactionData = await getFactionData(state.enemyList.factionId);

  const bindUnitInspect = (root, budgetObj = null) => {
    root.querySelectorAll('[data-q-inspect]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const uid = Number(btn.dataset.qInspect);
        if (Number.isFinite(uid)) {
          showUnitInspectPopover({
            app,
            factionData: enemyFactionData,
            targetList: state.enemyList,
            budget: budgetObj,
            unitId: uid,
            bucketKey: 'camo',
            viewMode: 'enemy',
          });
        }
      });
    });
  };

  // Helper to update ONLY the live streaming bubble DOM without wiping layout/scroll
  const paintLiveBubble = () => {
    const statusEl = document.getElementById('live-status-text');
    const bodyEl = document.getElementById('live-stream-body');
    const pane = document.getElementById('chat-scroll-pane');
    const sec = uiState.sendingStartedAt ? Math.max(0, Math.floor((Date.now() - uiState.sendingStartedAt) / 1000)) : 0;
    const toolsBadge = uiState.liveToolsDone?.length ? ` · 已核对 ${uiState.liveToolsDone.length} 项` : '';
    if (statusEl) {
      statusEl.textContent = `${uiState.sendingStatus || '推理中...'}${toolsBadge} (${sec}s)`;
    }
    if (bodyEl && uiState.liveStreamContent) {
      const stickBottom = !pane || pane.scrollHeight - pane.scrollTop - pane.clientHeight < 90;
      bodyEl.innerHTML = renderMarkdown(uiState.liveStreamContent);
      if (pane && stickBottom) pane.scrollTop = pane.scrollHeight;
    }
  };

  // Shared sendQuestion helper (switches to 'chat' view if triggered from 'filter')
  const sendQuestion = async (text) => {
    const clean = String(text || '').trim();
    if (!clean || uiState.isSending) return;
    uiState.querySubTab = 'chat';
    uiState.chatMessages.push({ role: 'user', content: clean });
    uiState.chatDraft = '';
    uiState.isSending = true;
    uiState.sendingStartedAt = Date.now();
    uiState.liveStreamContent = '';
    uiState.liveToolsDone = [];
    uiState.activeAbortCtrl = new AbortController();
    const persona = app.getAiPersona();
    uiState.sendingStatus = settings.apiKey?.trim() ? `正在${persona.connectVerb}...` : '离线引擎推演中...';
    app.render();

    let lastDeltaPaint = 0;
    const tickTimer = setInterval(paintLiveBubble, 1000);

    try {
      const historyForApi = uiState.chatMessages
        .slice(0, -1)
        .filter((m) => m.mode !== 'error' && !m.stopped)
        .map((m) => ({
          role: m.role,
          content: m.content,
        }));
      const res = await runHarnessTurn({
        userText: clean,
        history: historyForApi,
        settings: app.settings,
        matchState: state,
        signal: uiState.activeAbortCtrl.signal,
        onStateMutated: () => {
          app.saveState();
          app.updateTopbar();
        },
        onToolEvent: (ev) => {
          const pNow = app.getAiPersona();
          if (ev.phase === 'model_start') {
            uiState.sendingStatus =
              ev.effort === 'high' ? `${pNow.icon} ${pNow.name} 深度推演中...` : `${pNow.icon} ${pNow.name} 快速思考中...`;
          } else if (ev.phase === 'model_generating') {
            uiState.liveStreamContent = '';
            uiState.sendingStatus = `数据核对完毕，${pNow.name} 正在整理回复...`;
          } else if (ev.phase === 'start') {
            uiState.sendingStatus =
              ev.name === 'red_team_audit'
                ? '红队对抗审查中（逐档真值核验）...'
                : ev.name === 'auto_continue'
                  ? '正在补全剩余要点...'
                  : `正在${humanToolName(ev.name)}...`;
          } else if (ev.phase === 'end') {
            uiState.liveToolsDone = [...(uiState.liveToolsDone || []), ev.name];
            uiState.sendingStatus =
              ev.name === 'red_team_audit'
                ? ev.fixedCount > 0
                  ? `红队拦修 ${ev.fixedCount} 处漏洞完毕`
                  : '红队核验通过'
                : `${pNow.name} 正在汇总结论...`;
          }
          paintLiveBubble();
        },
        onStreamDelta: (delta) => {
          const pNow = app.getAiPersona();
          if (delta.content) {
            uiState.liveStreamContent = delta.content;
            uiState.sendingStatus = `${pNow.icon} ${pNow.name} 正在回复`;
          } else if (delta.hasToolCalls) {
            const tn = delta.toolNames?.length ? `（${delta.toolNames.map(humanToolName).join(' / ')}）` : '';
            uiState.sendingStatus = `${pNow.name} 正在核对数据${tn}...`;
          } else if (delta.reasoning) {
            uiState.sendingStatus = `${pNow.name} 思考中（已推演 ${delta.reasoning.length} 字）`;
          }
          const now = Date.now();
          if (now - lastDeltaPaint >= 80) {
            lastDeltaPaint = now;
            paintLiveBubble();
          }
        },
      });
      uiState.chatMessages.push({
        role: 'assistant',
        content: res.answer,
        mode: res.mode,
        model: res.model,
        reasoningEffort: res.reasoningEffort,
        toolTrace: res.toolTrace,
        redTeamAudit: res.redTeamAudit || null,
      });
    } catch (err) {
      const partial = (uiState.liveStreamContent || '').trim();
      if (err?.name === 'AbortError') {
        uiState.chatMessages.push({
          role: 'assistant',
          content: partial ? `${partial}\n\n*（已手动停止）*` : '已手动停止本次推演。',
          mode: 'deepseek_harness',
          model: app.settings?.model,
          stopped: true,
          toolTrace: [],
        });
      } else {
        uiState.chatMessages.push({
          role: 'assistant',
          content:
            (partial ? `${partial}\n\n---\n` : '') +
            `请求失败：${err.message}\n\n可先点重试，或切到顶部「单手快筛」看离线即时排雷结果。`,
          mode: 'error',
          toolTrace: [],
        });
      }
    } finally {
      clearInterval(tickTimer);
      uiState.isSending = false;
      uiState.sendingStatus = '';
      uiState.sendingStartedAt = 0;
      uiState.liveStreamContent = '';
      uiState.liveToolsDone = [];
      uiState.activeAbortCtrl = null;
      app.render();
      const pane = document.getElementById('chat-scroll-pane');
      if (pane) pane.scrollTop = pane.scrollHeight;
    }
  };

  // === SUB-VIEW 1: 战中快问 ===
  if (subTab === 'chat') {
    const chatHtml = (uiState.chatMessages || [])
      .map((m) => {
        if (m.role === 'user') {
          return `<div class="msg msg-user">${escapeHtml(m.content)}</div>`;
        }
        const traces = (m.toolTrace || [])
          .map((t) => {
            if (t.name === 'red_team_audit') {
              if (t.fixedCount > 0) {
                return `<span class="tag tag-amber">红队拦修 ${t.fixedCount} 处</span>`;
              }
              return '<span class="tag tag-green">红队核验通过</span>';
            }
            return `<span class="tag">${escapeHtml(humanToolName(t.name))}</span>`;
          })
          .join('');
        const rtDetailsHtml =
          m.redTeamAudit?.fixedCount > 0 && m.redTeamAudit?.issues?.length
            ? `<details style="margin-top:8px"><summary style="color:var(--amber)">查看红队自动拦修的 ${m.redTeamAudit.issues.length} 处细节</summary><div class="text-body" style="margin-top:5px">${m.redTeamAudit.issues.map((it) => `• ${escapeHtml(it)}`).join('<br>')}</div></details>`
            : '';
        const pNow = app.getAiPersona();
        const modeBadge =
          m.mode === 'deepseek_harness'
            ? `<span class="trace-pill">${pNow.icon} ${escapeHtml(pNow.name)}${m.reasoningEffort === 'high' ? ' ✦' : ''}</span>`
            : '<span class="trace-pill">离线确定性引擎</span>';
        return `
          <div class="msg msg-ai">
            <div class="trace-bar">${modeBadge}${traces}</div>
            ${renderMarkdown(m.content)}
            ${rtDetailsHtml}
          </div>
        `;
      })
      .join('');

    const personaNow = app.getAiPersona();

    container.innerHTML = `
      <div class="chat-shell">
        ${subBarHtml}
        <div class="row-between" style="margin-bottom:6px">
          <div class="chip-rail" style="flex:1">
            <button class="chip" data-quick-prompt="请分析敌方这套暗表，给出一选尉官、暗棋组合和开局最要防的点。">分析暗表</button>
            <button class="chip" data-quick-prompt="敌方12-16有四个迷彩标，最可能是啥组合？">12-16四迷彩</button>
            <button class="chip" data-quick-prompt="敌方中线俩迷彩标，是本体带雷还是诱饵？">中线俩标</button>
            <button class="chip" data-quick-prompt="结合目前敌方暗表，对手最可能的尉官是谁？有没有CoC或全息风险？">谁是尉官</button>
          </div>
          ${uiState.chatMessages?.length ? '<button id="btn-clear-chat" class="btn btn-xs btn-ghost">清空</button>' : ''}
        </div>

        <div id="chat-scroll-pane" class="chat-scroll-pane">
          <div class="chat-stream">
            ${
              chatHtml ||
              `<div class="card card-tight">
                <div class="row-between" style="margin-bottom:6px">
                  <strong style="font-size:14px; color:var(--text-strong)">当前敌方：${escapeHtml(enemyFactionData.name)}</strong>
                  <span class="pill ${personaNow.deployed ? 'pill-cyan' : 'pill-muted'}">${personaNow.deployed ? `${personaNow.name}${personaNow.isReasoner ? ' · 深度' : ''}` : '离线引擎'}</span>
                </div>
                <div class="muted">像问桌边搭子一样直接打字，或点下方示例立刻提问：</div>
                <div class="prompt-card-list">
                  ${CHAT_EXAMPLES.map(
                    (ex) => `
                    <button type="button" class="prompt-card-btn" data-quick-prompt="${escapeHtml(ex)}">
                      <span>「${escapeHtml(ex)}」</span>
                      <span style="color:var(--cyan); font-weight:800">→</span>
                    </button>
                  `
                  ).join('')}
                </div>
              </div>`
            }
            ${
              uiState.isSending
                ? `<div class="msg msg-ai" id="live-stream-msg">
                    <div class="trace-bar"><span class="trace-pill" id="live-status-text">⏳ ${escapeHtml(uiState.sendingStatus || '推理中...')}</span></div>
                    <div id="live-stream-body">${uiState.liveStreamContent ? renderMarkdown(uiState.liveStreamContent) : '<span class="muted">正在核对官库数据并推理...（随时可点右下角停止）</span>'}</div>
                  </div>`
                : ''
            }
          </div>
        </div>

        <div class="composer-fixed">
          <input id="chat-input" class="input" placeholder="口语问：12-16四个迷彩标 / 刚翻出XX..." value="${escapeHtml(uiState.chatDraft || '')}" ${uiState.isSending ? 'disabled' : ''} />
          ${
            uiState.isSending
              ? '<button id="btn-stop-chat" class="btn btn-danger">停止</button>'
              : '<button id="btn-send-chat" class="btn btn-primary">发送</button>'
          }
        </div>
      </div>
    `;

    container.querySelectorAll('[data-qsub]').forEach((b) =>
      b.addEventListener('click', () => {
        uiState.querySubTab = b.dataset.qsub;
        app.render();
      })
    );
    container.querySelectorAll('[data-quick-prompt]').forEach((b) =>
      b.addEventListener('click', () => sendQuestion(b.dataset.quickPrompt))
    );
    const chatInput = container.querySelector('#chat-input');
    chatInput?.addEventListener('input', () => {
      uiState.chatDraft = chatInput.value;
    });
    chatInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        sendQuestion(chatInput.value);
      }
    });
    container.querySelector('#btn-send-chat')?.addEventListener('click', () => sendQuestion(chatInput?.value));
    container.querySelector('#btn-stop-chat')?.addEventListener('click', () => {
      if (uiState.activeAbortCtrl) uiState.activeAbortCtrl.abort();
    });
    container.querySelector('#btn-clear-chat')?.addEventListener('click', () => {
      uiState.chatMessages = [];
      app.render();
    });
    const pane = document.getElementById('chat-scroll-pane');
    if (pane) pane.scrollTop = pane.scrollHeight;
    if (uiState.pendingAutoPrompt && !uiState.isSending) {
      const autoQ = uiState.pendingAutoPrompt;
      uiState.pendingAutoPrompt = '';
      sendQuestion(autoQ);
    }
    return;
  }

  // === SUB-VIEW 2: 单手快筛 (Progressive Disclosure -> Results Visible Above the Fold!) ===
  if (subTab === 'filter') {
    const instantResult = solveMarkerQuery({
      enemyFactionData,
      enemyList: state.enemyList,
      enemyRevealed: state.enemyRevealed,
      observedOrders: state.enemyObservedOrders,
      myList: state.myList,
      zone: q.zone,
      markerType: q.zone === 'airborne' ? 'airborne' : q.markerType,
      silhouette: q.silhouette,
      mimetism: q.mimetism ?? null,
      clusterCount: q.clusterCount,
      proximityMode: q.proximityMode || 'unknown',
      respectBudget: q.respectBudget,
    });

    const advOpen = Boolean(uiState.filterAdvancedOpen);
    const sSummary = q.silhouette != null ? `S${q.silhouette}` : '剪影不限';
    const mimSummary =
      q.mimetism === 0 ? '无拟态(0)' : q.mimetism === -3 ? '拟态-3' : q.mimetism === -6 ? '拟态-6' : '拟态不限';
    const proxSummary =
      q.clusterCount >= 2
        ? q.proximityMode === 'clustered'
          ? ' · 扎堆<8"'
          : q.proximityMode === 'dispersed'
            ? ' · 分散>8"'
            : ' · 距不确定'
        : '';
    const budgetSummary = q.respectBudget ? '按预算' : '不限预算';

    container.innerHTML = `
      ${subBarHtml}
      <div class="card card-tight">
        <div class="section-label" style="margin-top:0">部署区域</div>
        <div class="chip-rail">
          ${ZONES.map((z) => `<button class="chip ${q.zone === z.id ? 'active' : ''}" data-q-zone="${z.id}">${escapeHtml(z.label)}</button>`).join('')}
        </div>

        <div class="section-label" style="margin-top:8px">标记类型${q.zone === 'airborne' ? '（空降区自动锁定空降）' : ''}</div>
        <div class="chip-rail" style="${q.zone === 'airborne' ? 'opacity:0.45; pointer-events:none' : ''}">
          ${MARKER_TYPES.map((m) => `<button class="chip ${q.markerType === m.id ? 'active' : ''}" data-q-mtype="${m.id}">${escapeHtml(m.label)}</button>`).join('')}
        </div>

        <div class="section-label" style="margin-top:8px">标记数量（点 2~12 自动拆组合）</div>
        <div class="chip-rail">
          ${CLUSTERS.map((c) => `<button class="chip ${q.clusterCount === c.val ? 'active-amber' : ''}" data-q-cluster="${c.val}">${c.label}</button>`).join('')}
        </div>

        <button type="button" id="btn-toggle-filter-adv" class="filter-summary-bar">
          <span>细化：<strong>${escapeHtml(sSummary)}</strong> · ${escapeHtml(mimSummary)}${escapeHtml(proxSummary)} · ${escapeHtml(budgetSummary)}</span>
          <span style="color:var(--cyan); font-weight:800">${advOpen ? '收起 ▴' : '调整 ▾'}</span>
        </button>

        ${
          advOpen
            ? `<div class="filter-drawer">
                <div class="section-label" style="margin-top:0">
                  <span>剪影大小</span>
                  <label class="row" style="font-size:12px; color:var(--text-secondary); cursor:pointer; font-weight:600">
                    <input id="chk-budget" type="checkbox" ${q.respectBudget ? 'checked' : ''} />
                    按剩余预算过滤
                  </label>
                </div>
                <div class="chip-group">
                  ${SILHOUETTES.map((s) => `<button class="chip ${q.silhouette === s.val ? 'active-amber' : ''}" data-q-s="${s.val ?? 'null'}">${s.label}</button>`).join('')}
                </div>

                ${
                  q.zone !== 'airborne' && q.markerType !== 'perimeter'
                    ? `<div class="section-label">Discover 拟态修正（地雷固定 -3）</div>
                       <div class="chip-group">
                         ${MIMETISMS.map((m) => `<button class="chip ${(q.mimetism ?? null) === m.val ? 'active-amber' : ''}" data-q-mim="${m.val === null ? 'null' : m.val}">${escapeHtml(m.label)}</button>`).join('')}
                       </div>`
                    : ''
                }

                ${
                  q.clusterCount >= 2
                    ? `<div class="section-label">标间距（实桌未测量默认选看不出 8"）</div>
                       <div class="chip-group" style="margin-bottom:2px">
                         ${PROXIMITIES.map((p) => `<button class="chip ${(q.proximityMode || 'unknown') === p.val ? 'active' : ''}" data-q-prox="${p.val}">${escapeHtml(p.label)}</button>`).join('')}
                       </div>`
                    : ''
                }
              </div>`
            : ''
        }

        <div class="row" style="margin-top:10px">
          <button id="btn-ask-selected-ai" class="btn btn-tinted btn-sm btn-block">
            ${settings.apiKey?.trim() ? '把这组条件交给 AI 深度分析 →' : '生成离线快查简报到对话页 →'}
          </button>
        </div>
      </div>

      ${renderDeterministicResultHtml(instantResult)}
    `;

    bindUnitInspect(container, instantResult.budget || null);

    container.querySelectorAll('[data-qsub]').forEach((b) =>
      b.addEventListener('click', () => {
        uiState.querySubTab = b.dataset.qsub;
        app.render();
      })
    );
    container.querySelector('#btn-toggle-filter-adv')?.addEventListener('click', () => {
      uiState.filterAdvancedOpen = !uiState.filterAdvancedOpen;
      app.render();
    });
    container.querySelectorAll('[data-q-zone]').forEach((b) =>
      b.addEventListener('click', () => {
        q.zone = b.dataset.qZone;
        if (q.zone === 'airborne') {
          q.silhouette = null;
          q.mimetism = null;
        }
        app.render();
      })
    );
    container.querySelectorAll('[data-q-mtype]').forEach((b) =>
      b.addEventListener('click', () => {
        q.markerType = b.dataset.qMtype;
        if (q.markerType === 'perimeter') {
          q.mimetism = null;
          q.silhouette = 1;
        }
        app.render();
      })
    );
    container.querySelectorAll('[data-q-mim]').forEach((b) =>
      b.addEventListener('click', () => {
        q.mimetism = b.dataset.qMim === 'null' ? null : Number(b.dataset.qMim);
        app.render();
      })
    );
    container.querySelectorAll('[data-q-s]').forEach((b) =>
      b.addEventListener('click', () => {
        q.silhouette = b.dataset.qS === 'null' ? null : Number(b.dataset.qS);
        app.render();
      })
    );
    container.querySelectorAll('[data-q-cluster]').forEach((b) =>
      b.addEventListener('click', () => {
        q.clusterCount = Number(b.dataset.qCluster);
        app.render();
      })
    );
    container.querySelectorAll('[data-q-prox]').forEach((b) =>
      b.addEventListener('click', () => {
        q.proximityMode = b.dataset.qProx;
        app.render();
      })
    );
    container.querySelector('#chk-budget')?.addEventListener('change', (e) => {
      q.respectBudget = e.target.checked;
      app.render();
    });
    container.querySelector('#btn-ask-selected-ai')?.addEventListener('click', () => {
      const zLabel = ZONE_LABELS[q.zone] || q.zone;
      const sLabel = q.silhouette != null ? `S${q.silhouette}` : '剪影不限';
      const mimLabel =
        q.mimetism === 0 ? '无拟态(0)' : q.mimetism === -3 ? '拟态-3' : q.mimetism === -6 ? '拟态-6' : '';
      const cLabel = q.clusterCount > 1 ? `${q.clusterCount}个` : '1个';
      const mLabel =
        q.zone === 'airborne'
          ? '空降/伞兵威胁'
          : q.markerType === 'camo'
            ? '迷彩标'
            : q.markerType === 'decoy'
              ? '诱饵 Decoy 标记/假模型'
              : q.markerType === 'perimeter'
                ? '明面警戒/部署物（如 Madtrap/Koala/中继器）'
                : q.markerType === 'hd'
                  ? '疑似隐藏部署(HD)'
                  : q.markerType === 'holo'
                    ? '全息标'
                    : q.markerType === 'imp'
                      ? '冒充标(IMP)'
                      : '单位';
      const proxLabel =
        q.clusterCount >= 2
          ? q.proximityMode === 'clustered'
            ? '（明显贴得很近/扎堆 <8"，可能是雷/诱饵也可能是多只独立迷彩扎堆）'
            : q.proximityMode === 'dispersed'
              ? '（很分散肯定不在彼此 8" 内）'
              : '（桌上看不出哪两标在彼此 8" 内，分不清是不是专门配对的雷/诱饵）'
          : '';
      const promptText = `在【${zLabel}】发现 ${cLabel} ${sLabel}${mimLabel ? ' ' + mimLabel : ''} ${mLabel}${proxLabel}，请结合敌方暗表、AVA、拟态排雷规则与剩余预算，先给出「🎯 一选」最可能暗牌/组合拆解，再列次选与额外可能性。`;
      if (!settings.apiKey?.trim()) {
        uiState.querySubTab = 'chat';
        uiState.chatMessages.push({ role: 'user', content: promptText });
        uiState.chatMessages.push({
          role: 'assistant',
          content: formatLocalDeterministicAnswer('solve_marker_or_zone', instantResult),
          mode: 'local_deterministic',
          toolTrace: [{ name: 'solve_marker_or_zone', args: instantResult.query, ok: true }],
        });
        app.render();
        const pane = document.getElementById('chat-scroll-pane');
        if (pane) pane.scrollTop = pane.scrollHeight;
        return;
      }
      sendQuestion(promptText);
    });
    return;
  }

  // === SUB-VIEW 3: 分队速搜 (Structured Loadout Rows & 1-Row Quick Trick Rail) ===
  const renderSearchResultsHtml = async (rawKw) => {
    const cleanKw = String(rawKw || '').trim();
    if (!cleanKw) {
      return '<div class="card card-tight muted">点上方快捷标签（如「诱饵」「布雷」「隐藏部署」「无拟态」）或输入任意中英文关键词（不区分空格/大小写/音标），零延迟查敌方分队是否有这种单位及 AVA。</div>';
    }
    const searchHits = await searchFactionUnits(enemyFactionData, cleanKw);
    return `<div class="card">
      <div class="card-title">
        <span>匹配结果：${searchHits.length} 类单位</span>
        ${searchHits.length === 0 ? '<span class="pill pill-green">本分队无此项</span>' : '<span class="muted" style="font-weight:500">点击名字看面板</span>'}
      </div>
      ${
        searchHits.length
          ? searchHits
              .slice(0, 15)
              .map(
                (u) => `
              <div class="unit-item">
                <div class="row-between" style="align-items:flex-start">
                  <div style="min-width:0; flex:1">
                    <div class="unit-name">
                      <button type="button" class="unit-inspect-link" data-q-inspect="${u.unitId}">${escapeHtml(u.unitName)}<span class="unit-inspect-hint"> ▾</span></button>
                    </div>
                    <div class="unit-subname">${escapeHtml(u.type)} · AVA ${u.ava} · S${u.stats?.s ?? '-'}</div>
                  </div>
                  ${u.maxMarkersPerCopy > 1 ? `<span class="pill pill-green">最多${u.maxMarkersPerCopy}标</span>` : ''}
                </div>
                ${
                  u.markerRoles?.length
                    ? `<div class="tag-row">${u.markerRoles.slice(0, 5).map((r) => `<span class="tag tag-amber">${escapeHtml(r)}</span>`).join('')}</div>`
                    : ''
                }
                <div class="loadout-list">
                  ${u.options
                    .slice(0, 5)
                    .map((o) => {
                      const rTags = o.roleTags?.length
                        ? o.roleTags.slice(0, 3).join(' · ')
                        : [o.isLt ? 'Lt' : '', o.isMinelayer ? '布雷' : ''].filter(Boolean).join(' · ');
                      return `
                        <div class="loadout-row">
                          <span class="loadout-price">${o.pts}pt / ${o.swc}</span>
                          <div class="loadout-body">
                            <span class="loadout-opt-title">${escapeHtml(o.optionName)}</span>
                            ${rTags ? ` <span class="loadout-role-tags">(${escapeHtml(rTags)})</span>` : ''}
                            <div class="muted" style="font-size:12px">${escapeHtml((o.weapons || []).slice(0, 3).join(' · '))}</div>
                          </div>
                        </div>
                      `;
                    })
                    .join('')}
                </div>
              </div>
            `
              )
              .join('')
          : `<div class="muted">${escapeHtml(enemyFactionData.name)} 中没有匹配「${escapeHtml(cleanKw)}」的单位（可直接排除该类机制）。</div>`
      }
    </div>`;
  };

  const kw = uiState.factionSearchKw || '';
  const initialResultsHtml = await renderSearchResultsHtml(kw);

  container.innerHTML = `
    ${subBarHtml}
    <div class="card card-tight">
      <div class="card-title" style="margin-bottom:8px">
        <span>${escapeHtml(enemyFactionData.name)} 单位速查</span>
        <button id="btn-clear-fsearch" class="btn btn-xs btn-ghost" style="${kw ? '' : 'display:none'}">清除</button>
      </div>
      <input id="inp-faction-search" class="input" placeholder="中英模糊搜：leigong / 无拟态 / 布雷 / 诱饵 / msv..." value="${escapeHtml(kw)}" />
      <div class="chip-rail" style="margin-top:8px">
        ${SEARCH_SHORTCUTS.map(
          (k) => `<button class="chip ${kw === k ? 'active' : ''}" data-fsearch="${escapeHtml(k)}">${escapeHtml(k)}</button>`
        ).join('')}
      </div>
    </div>
    <div id="fsearch-results">${initialResultsHtml}</div>
  `;

  bindUnitInspect(container, null);

  container.querySelectorAll('[data-qsub]').forEach((b) =>
    b.addEventListener('click', () => {
      uiState.querySubTab = b.dataset.qsub;
      app.render();
    })
  );
  const fSearchInput = container.querySelector('#inp-faction-search');
  const fSearchResults = container.querySelector('#fsearch-results');
  const fClearBtn = container.querySelector('#btn-clear-fsearch');
  if (fSearchInput && fSearchResults) {
    let isComposing = false;
    let searchSeq = 0;
    const refreshSearchOnly = async () => {
      const val = fSearchInput.value;
      uiState.factionSearchKw = val;
      if (fClearBtn) fClearBtn.style.display = val ? '' : 'none';
      const seq = ++searchSeq;
      const html = await renderSearchResultsHtml(val);
      if (seq === searchSeq) {
        fSearchResults.innerHTML = html;
        bindUnitInspect(fSearchResults, null);
      }
    };
    fSearchInput.addEventListener('compositionstart', () => {
      isComposing = true;
    });
    fSearchInput.addEventListener('compositionend', () => {
      isComposing = false;
      refreshSearchOnly();
    });
    fSearchInput.addEventListener('input', () => {
      if (!isComposing) refreshSearchOnly();
    });
  }
  container.querySelectorAll('[data-fsearch]').forEach((b) =>
    b.addEventListener('click', () => {
      uiState.factionSearchKw = uiState.factionSearchKw === b.dataset.fsearch ? '' : b.dataset.fsearch;
      app.render();
    })
  );
  fClearBtn?.addEventListener('click', () => {
    uiState.factionSearchKw = '';
    app.render();
  });
}
