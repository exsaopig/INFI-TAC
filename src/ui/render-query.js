/**
 * Tab 3: PM-Redesigned Mobile Query Workspace with 3 focused 1-hand sub-views:
 *   1. 💬 战中快问 — Sticky bottom composer (zero scrolling to type!), quick colloquial chips, full DeepSeek Harness
 *   2. 🎛️ 单手快筛 — Pure 0ms offline multi-marker combination solver + nature diagnosis + extra possibilities
 *   3. 🔍 分队速搜 — Local vector similarity + bilingual trick/unit lookup across the enemy faction
 */

import { escapeHtml, renderMarkdown } from './markdown.js';
import { getFactionData } from '../data/db.js';
import { solveMarkerQuery, ZONE_LABELS } from '../engine/marker-solver.js';
import { searchFactionUnits } from '../harness/tools.js';
import { runHarnessTurn, formatLocalDeterministicAnswer } from '../harness/orchestrator.js';

const ZONES = [
  { id: 'dz', label: '0-12" 敌DZ' },
  { id: 'fd4', label: '12-16" 前布+4' },
  { id: 'fd8', label: '16-20" 前布+8' },
  { id: 'mid_own', label: '20-24" 渗透' },
  { id: 'outside_dz', label: '12-24" 部署区外' },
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
  { id: 'any', label: '不限单位' },
];

const SILHOUETTES = [
  { val: 1, label: 'S1' },
  { val: 2, label: 'S2' },
  { val: 3, label: 'S3' },
  { val: 4, label: 'S4' },
  { val: 5, label: 'S5' },
  { val: 6, label: 'S6' },
  { val: 7, label: 'S7' },
  { val: 8, label: 'S8' },
  { val: 0, label: 'S0' },
  { val: null, label: '不限' },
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
  { val: 'unknown', label: '看不出8"/不确定(默认)' },
  { val: 'clustered', label: '贴很近/扎堆(<8")' },
  { val: 'dispersed', label: '很分散(>8")' },
];

const SEARCH_SHORTCUTS = ['迷彩', '无拟态', '布雷', '诱饵', 'Madtrap', '中继器', '全息', '冒充', '隐藏部署', '空降', '尉官', '多光谱'];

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

function renderDeterministicResultHtml(res) {
  if (!res || res.status !== 'ok') return '';

  const diagHtml = res.natureDiagnosis
    ? `
      <div class="alert alert-info" style="margin-bottom:8px">
        <div style="font-weight:700; color:var(--cyan); margin-bottom:3px">🎯 标记定性诊断</div>
        <div>${renderMarkdown(res.natureDiagnosis.verdict)}</div>
        <div class="row-wrap" style="margin-top:5px">
          ${(res.natureDiagnosis.presentMechs || []).map((m) => `<span class="pill pill-amber">本区有: ${escapeHtml(m)}</span>`).join('')}
          ${(res.natureDiagnosis.absentMechs || []).map((m) => `<span class="pill pill-muted">无: ${escapeHtml(m)}</span>`).join('')}
        </div>
      </div>
    `
    : '';

  const combosHtml =
    res.multiMarkerCombos?.length > 0
      ? `
        <div class="section-label" style="margin-top:2px">🧩 ${res.query.clusterCount} 个标记最可能组合拆解 (${res.multiMarkerCombos.length})</div>
        ${res.multiMarkerCombos
          .slice(0, 4)
          .map((c) => {
            const cls = c.likelihood === 'high' ? 'alert-high' : c.likelihood === 'medium' ? 'alert-warn' : 'alert-info';
            const badge = c.likelihood === 'high' ? '🔴 高概率' : c.likelihood === 'medium' ? '🟡 可能' : '⚪ 备选';
            return `
              <div class="alert ${cls}">
                <div class="row-between">
                  <strong>${badge} · ${escapeHtml(c.composition)}</strong>
                  <span class="pill pill-cyan">${c.totalPts}pt / ${c.totalSwc}swc</span>
                </div>
                <div style="margin-top:3px; color:#e2e8f0; font-weight:600">${escapeHtml(c.headline)}</div>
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
          <div class="row-between">
            <div class="unit-name">${escapeHtml(u.unitName)} <span class="muted">${escapeHtml(u.type)} · S${u.s ?? '-'} · AVA余${u.avaRemaining}</span></div>
            <span class="pill pill-cyan">${u.ptsRange}pt / ${u.swcRange}swc</span>
          </div>
          <div class="row-wrap" style="margin-top:4px">
            ${u.maxMarkersPerCopy > 1 ? `<span class="pill pill-green">单体最多${u.maxMarkersPerCopy}标</span>` : ''}
            ${u.tags.map((t) => `<span class="pill pill-muted">${escapeHtml(t)}</span>`).join('')}
            ${u.threatBadges.map((b) => `<span class="pill ${b.includes('尉官') ? 'pill-red' : 'pill-amber'}">${escapeHtml(b)}</span>`).join('')}
          </div>
          ${
            u.options?.length
              ? `<div class="unit-meta" style="margin-top:4px; line-height:1.45">${u.options
                  .slice(0, 5)
                  .map((o) => {
                    const oTags = [...new Set([...(o.tags || []), ...(o.isLt ? ['Lt'] : [])])];
                    return `• <strong>${o.pts}pt/${o.swc}swc</strong>${oTags.length ? ` <span class="muted">[${escapeHtml(oTags.join(', '))}]</span>` : ''} · ${escapeHtml((o.weapons || []).slice(0, 3).join(', '))}`;
                  })
                  .join('<br>')}</div>`
              : `<div class="unit-weapons">武器: ${escapeHtml(u.keyWeapons.join(', '))}</div>`
          }
        </div>
      `
        )
        .join('')
    : '<div class="alert alert-warn">在当前区域、剪影和剩余预算硬约束下<strong>无直接符合的本体单位</strong> → 请重点看「标记定性」与「额外可能性」！</div>';

  const adjacentHtml = res.adjacentZoneCandidates?.length
    ? `
      <div class="alert alert-info" style="margin-top:8px">
        <strong>📏 ${escapeHtml(res.adjacentZoneNote)}</strong><br>
        ${res.adjacentZoneCandidates
          .map((u) => `• <strong>${escapeHtml(u.unitName)}</strong> (${u.ptsRange}pt/${u.swcRange}swc, ${escapeHtml(u.tags.join('/'))})`)
          .join('<br>')}
      </div>
    `
    : res.adjacentZoneNote
      ? `<div class="muted" style="margin-top:6px">📏 ${escapeHtml(res.adjacentZoneNote)}</div>`
      : '';

  const overHtml = res.overBudgetCandidates?.length
    ? `
      <details style="margin-top:6px">
        <summary>超当前估算预算/AVA 但该分队存在 (${res.overBudgetCandidates.length})</summary>
        <div class="muted" style="margin-top:4px">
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
              <strong>${ep.priority === 'high' ? '🔴 ' : ep.priority === 'medium' ? '🟡 ' : '⚪ '}${escapeHtml(ep.category)}</strong>
              <div>${escapeHtml(ep.headline)}</div>
              <div style="margin-top:4px; color:#cbd5e1">
                ${ep.items.slice(0, 6).map((it) => `• ${escapeHtml(it)}`).join('<br>')}
              </div>
            </div>
          `;
        })
        .join('')
    : '<div class="muted">该分队在此区域无额外地雷/全息/诱饵/冒充选项。</div>';

  const countersHtml = res.myCounters?.length
    ? `
      <div class="section-label">③ 我方军表可用反制工具</div>
      ${res.myCounters
        .map(
          (c) => `
        <div class="unit-item">
          <div class="unit-name">${escapeHtml(c.unitName)} <span class="muted">WIP ${c.wip ?? '-'}</span></div>
          <div class="unit-meta">${escapeHtml(c.tools.join(' · '))}</div>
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
        ? ' · 拟态-3(含雷)'
        : res.query.mimetism === -6
          ? ' · 拟态-6'
          : '';

  return `
    <div class="card">
      <div class="card-title">
        <span>⚡ ${escapeHtml(res.factionName)} · ${escapeHtml(res.query.zoneLabel)}${mimBadge}${res.query.clusterCount > 1 ? ` · ${res.query.clusterCount}标` : ''}</span>
        ${
          res.budget
            ? `<span class="pill pill-amber">余 ${res.budget.remainingPtsMin}-${res.budget.remainingPtsMax}pt / ${res.budget.remainingSwcMax}swc</span>`
            : '<span class="pill pill-muted">未限预算</span>'
        }
      </div>

      ${diagHtml}
      ${combosHtml}

      <div class="section-label">① 单个合法候选单位 (${res.directCandidates.length})</div>
      ${directHtml}
      ${adjacentHtml}
      ${overHtml}

      <div class="section-label">② 额外可能性（本分队真实机制）</div>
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
      <button class="seg-btn ${subTab === 'chat' ? 'active' : ''}" data-qsub="chat">💬 战中快问</button>
      <button class="seg-btn ${subTab === 'filter' ? 'active' : ''}" data-qsub="filter">🎛️ 单手快筛</button>
      <button class="seg-btn ${subTab === 'search' ? 'active' : ''}" data-qsub="search">🔍 分队速搜</button>
    </div>
  `;

  if (!hasEnemy) {
    container.innerHTML = `
      ${subBarHtml}
      <div class="card" style="text-align:center; padding:26px 14px">
        <div style="font-weight:700; font-size:15px; margin-bottom:6px">请先在「导表」页导入敌方暗表或选定阵营</div>
        <div class="muted" style="margin-bottom:14px">导入敌方暗表或选定分队后，就能在这里直接口语提问排雷、拆解多标记组合，以及速查全分队单位。</div>
        <button class="btn btn-primary" id="btn-q-goto-import">去导表 / 选阵营</button>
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

  // Helper to update ONLY the live streaming bubble DOM without wiping layout/scroll
  const paintLiveBubble = () => {
    const statusEl = document.getElementById('live-status-text');
    const bodyEl = document.getElementById('live-stream-body');
    const pane = document.getElementById('chat-scroll-pane');
    const sec = uiState.sendingStartedAt ? Math.max(0, Math.floor((Date.now() - uiState.sendingStartedAt) / 1000)) : 0;
    const toolsBadge = uiState.liveToolsDone?.length
      ? ` · 已核对 ${uiState.liveToolsDone.length} 项数据`
      : '';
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
    uiState.sendingStatus = settings.apiKey?.trim()
      ? `正在${persona.connectVerb}...`
      : '离线引擎推演中...';
    app.render();

    let lastDeltaPaint = 0;
    const tickTimer = setInterval(paintLiveBubble, 1000);

    try {
      // Exclude failed error bubbles & stopped stubs from API history so model context stays clean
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
            uiState.sendingStatus = `✍️ 数据核对完毕，${pNow.name} 正在整理回复...`;
          } else if (ev.phase === 'start') {
            uiState.sendingStatus =
              ev.name === 'red_team_audit'
                ? '🛡️ 红队对抗审查中（逐档真值与规则核验）...'
                : ev.name === 'auto_continue'
                  ? '✍️ 正在补全剩余要点...'
                  : `⚙️ 正在${humanToolName(ev.name)}...`;
          } else if (ev.phase === 'end') {
            uiState.liveToolsDone = [...(uiState.liveToolsDone || []), ev.name];
            uiState.sendingStatus =
              ev.name === 'red_team_audit'
                ? ev.fixedCount > 0
                  ? `🛡️ 红队拦修 ${ev.fixedCount} 处漏洞完毕`
                  : '🛡️ 红队核验通过'
                : `✍️ ${pNow.name} 正在汇总结论...`;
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
            uiState.sendingStatus = `⚙️ ${pNow.name} 正在核对数据${tn}...`;
          } else if (delta.reasoning) {
            uiState.sendingStatus = `🧠 ${pNow.name} 思考中（已推演 ${delta.reasoning.length} 字）`;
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
          content: partial ? `${partial}\n\n*（已手动停止）*` : '⏹ 已手动停止本次推演。',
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
            `⚠️ 请求失败：${err.message}\n\n可先点重试，或切到顶部「🎛️ 单手快筛」看离线即时排雷结果。`,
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

  // === SUB-VIEW 1: 💬 战中快问 (Sticky bottom input, zero scrolling needed!) ===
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
                return `<span class="trace-pill" style="color:#f59e0b;border-color:rgba(245,158,11,0.45)">🛡️ 红队拦修 ${t.fixedCount} 处</span>`;
              }
              return `<span class="trace-pill" style="color:#34d399;border-color:rgba(52,211,153,0.45)">🛡️ 红队核验通过</span>`;
            }
            return `<span class="trace-pill">⚙ ${escapeHtml(humanToolName(t.name))}</span>`;
          })
          .join('');
        const rtDetailsHtml =
          m.redTeamAudit?.fixedCount > 0 && m.redTeamAudit?.issues?.length
            ? `<details style="margin-top:8px; font-size:11px; color:var(--text-dim)"><summary style="cursor:pointer; color:#f59e0b">🛡️ 查看红队自动拦截并修正的 ${m.redTeamAudit.issues.length} 处细节</summary><div style="margin-top:4px; line-height:1.5">${m.redTeamAudit.issues.map((it) => `• ${escapeHtml(it)}`).join('<br>')}</div></details>`
            : '';
        const pNow = app.getAiPersona();
        const modeBadge =
          m.mode === 'deepseek_harness'
            ? `<span class="trace-pill" style="color:${pNow.color};border-color:${pNow.color}66">${pNow.icon} ${escapeHtml(pNow.name)}${m.reasoningEffort === 'high' ? ' ✦' : ''}</span>`
            : '<span class="trace-pill">⚡ 离线引擎</span>';
        return `
          <div class="msg msg-ai">
            <div class="trace-bar">${modeBadge}${traces}</div>
            ${renderMarkdown(m.content)}
            ${rtDetailsHtml}
          </div>
        `;
      })
      .join('');

    container.innerHTML = `
      <div class="chat-shell">
        ${subBarHtml}
        <div class="row-between" style="margin-bottom:6px">
          <div class="chip-group" style="margin:0; flex:1">
            <button class="chip" data-quick-prompt="请分析敌方这套暗表，给出一选尉官、暗棋组合和开局最要防的点。">分析敌方暗表</button>
            <button class="chip" data-quick-prompt="敌方12-16有四个迷彩标，最可能是啥组合？">12-16四迷彩？</button>
            <button class="chip" data-quick-prompt="敌方中线俩迷彩标，是本体带雷还是诱饵？">中线俩标？</button>
            <button class="chip" data-quick-prompt="结合目前敌方暗表，对手最可能的尉官是谁？有没有CoC或全息风险？">敌方谁是尉官？</button>
          </div>
          ${uiState.chatMessages?.length ? '<button id="btn-clear-chat" class="btn btn-sm">清空</button>' : ''}
        </div>

        <div id="chat-scroll-pane" class="chat-scroll-pane">
          <div class="chat-stream">
            ${
              chatHtml ||
              `<div class="card card-tight muted">
                <strong>当前敌方：${escapeHtml(enemyFactionData.name)}</strong>（${(() => {
                  const p = app.getAiPersona();
                  return p.deployed ? `${p.icon} ${escapeHtml(p.name)}${p.isReasoner ? ' · ✦深度' : ''}` : 'AI 未部署 · 本地离线引擎';
                })()}）<br><br>
                直接用口语提问即可，例如：<br>
                • 「他迷彩有三个，两个是前8，然后有13个令」<br>
                • 「12-16 有四个迷彩标，是啥东西」<br>
                • 「压中线俩豆，会不会是诱饵或地雷」<br>
                • 「刚翻出来一个 Guilang 布雷，还剩多少分」
              </div>`
            }
            ${
              uiState.isSending
                ? `<div class="msg msg-ai" id="live-stream-msg">
                    <div class="trace-bar"><span class="trace-pill" style="color:#38bdf8;border-color:rgba(56,189,248,0.4)" id="live-status-text">⏳ ${escapeHtml(uiState.sendingStatus || '推理中...')}</span></div>
                    <div id="live-stream-body">${uiState.liveStreamContent ? renderMarkdown(uiState.liveStreamContent) : '<span class="muted">正在思考，马上出结果...（随时可点右下角停止）</span>'}</div>
                  </div>`
                : ''
            }
          </div>
        </div>

        <div class="composer-fixed">
          <input id="chat-input" class="input" placeholder="直接口语问：12-16四个迷彩标 / 翻出XX..." value="${escapeHtml(uiState.chatDraft || '')}" ${uiState.isSending ? 'disabled' : ''} />
          ${
            uiState.isSending
              ? '<button id="btn-stop-chat" class="btn btn-danger">⏹ 停止</button>'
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

  // === SUB-VIEW 2: 🎛️ 单手快筛 (Pure 0ms Offline Combo Calculator) ===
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

    container.innerHTML = `
      ${subBarHtml}
      <div class="card card-tight">
        <div class="card-title">
          <span>🎛️ 离线多标记速算</span>
          <label class="row" style="font-size:11px; color:var(--text-dim); cursor:pointer">
            <input id="chk-budget" type="checkbox" ${q.respectBudget ? 'checked' : ''} />
            按剩余预算过滤
          </label>
        </div>

        <div class="section-label" style="margin-top:2px">部署区域</div>
        <div class="chip-group">
          ${ZONES.map((z) => `<button class="chip ${q.zone === z.id ? 'active' : ''}" data-q-zone="${z.id}">${escapeHtml(z.label)}</button>`).join('')}
        </div>

        <div class="section-label">标记 / 威胁类型${q.zone === 'airborne' ? '（空降区已自动切为空降/伞兵）' : ''}</div>
        <div class="chip-group" style="${q.zone === 'airborne' ? 'opacity:0.45; pointer-events:none' : ''}">
          ${MARKER_TYPES.map((m) => `<button class="chip ${q.markerType === m.id ? 'active' : ''}" data-q-mtype="${m.id}">${escapeHtml(m.label)}</button>`).join('')}
        </div>

        <div class="section-label">Discover 拟态修正（地雷固定自带 -3${q.markerType === 'perimeter' ? ' · 警戒/部署物为明面无拟态' : ''}）</div>
        <div class="chip-group" style="${q.zone === 'airborne' || q.markerType === 'perimeter' ? 'opacity:0.45; pointer-events:none' : ''}">
          ${MIMETISMS.map((m) => `<button class="chip ${(q.mimetism ?? null) === m.val ? 'active-amber' : ''}" data-q-mim="${m.val === null ? 'null' : m.val}">${escapeHtml(m.label)}</button>`).join('')}
        </div>

        <div class="section-label">标记数量（点 2~12 自动拆解本体+雷/诱饵组合）</div>
        <div class="chip-group">
          ${CLUSTERS.map((c) => `<button class="chip ${q.clusterCount === c.val ? 'active-amber' : ''}" data-q-cluster="${c.val}">${c.label}</button>`).join('')}
        </div>

        <div class="section-label">标间距（实桌未测量默认选「看不出 8"」）</div>
        <div class="chip-group" style="${q.clusterCount < 2 ? 'opacity:0.45; pointer-events:none' : ''}">
          ${PROXIMITIES.map((p) => `<button class="chip ${(q.proximityMode || 'unknown') === p.val ? 'active' : ''}" data-q-prox="${p.val}">${escapeHtml(p.label)}</button>`).join('')}
        </div>

        <div class="row-wrap" style="align-items:center">
          <span class="section-label" style="margin:0 4px 0 0">剪影</span>
          ${SILHOUETTES.map((s) => `<button class="chip ${q.silhouette === s.val ? 'active-amber' : ''}" data-q-s="${s.val ?? 'null'}">${s.label}</button>`).join('')}
        </div>

        <div class="row" style="margin-top:10px">
          <button id="btn-ask-selected-ai" class="btn btn-primary btn-sm" style="flex:1">
            ${settings.apiKey?.trim() ? '🤖 把这组条件交给 AI 深度分析' : '⚡ 生成离线快查简报到对话页'}
          </button>
        </div>
      </div>

      ${renderDeterministicResultHtml(instantResult)}
    `;

    container.querySelectorAll('[data-qsub]').forEach((b) =>
      b.addEventListener('click', () => {
        uiState.querySubTab = b.dataset.qsub;
        app.render();
      })
    );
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
          ? (q.proximityMode === 'clustered'
              ? '（明显贴得很近/扎堆 <8"，可能是雷/诱饵也可能是多只独立迷彩扎堆）'
              : q.proximityMode === 'dispersed'
                ? '（很分散肯定不在彼此 8" 内）'
                : '（桌上看不出哪两标在彼此 8" 内，分不清是不是专门配对的雷/诱饵）')
          : '';
      const promptText = `在【${zLabel}】发现 ${cLabel} ${sLabel}${mimLabel ? ' ' + mimLabel : ''} ${mLabel}${proxLabel}，请结合敌方暗表、AVA、拟态排雷规则与剩余预算，先给出「🎯 一选」最可能暗牌/组合拆解，再列次选与额外可能性。`;
      if (!settings.apiKey?.trim()) {
        // Offline mode: push exact deterministic result directly without lossy regex re-parsing!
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

  // === SUB-VIEW 3: 🔍 分队速搜 (Local Vector Search + 1-Tap Trick Chips, IME-safe!) ===
  const renderSearchResultsHtml = async (rawKw) => {
    const cleanKw = String(rawKw || '').trim();
    if (!cleanKw) {
      return '<div class="card card-tight muted">点上方快捷标签（如「诱饵」「布雷」「隐藏部署」「无拟态」）或输入任意中英文关键词（不区分空格/大小写/音标），零延迟查看敌方分队到底有没有这种阴间单位、AVA 是多少、最多能铺几个标。</div>';
    }
    const searchHits = await searchFactionUnits(enemyFactionData, cleanKw);
    return `<div class="card card-tight">
      <div class="card-title">
        <span>匹配结果：${searchHits.length} 类单位</span>
        ${searchHits.length === 0 ? '<span class="pill pill-green">本分队无此项</span>' : ''}
      </div>
      ${
        searchHits.length
          ? searchHits
              .slice(0, 15)
              .map(
                (u) => `
              <div class="unit-item">
                <div class="row-between">
                  <div class="unit-name">${escapeHtml(u.unitName)} <span class="muted">${escapeHtml(u.type)} · AVA ${u.ava} · S${u.stats?.s ?? '-'}</span></div>
                  ${u.maxMarkersPerCopy > 1 ? `<span class="pill pill-green">最多${u.maxMarkersPerCopy}标</span>` : ''}
                </div>
                ${
                  u.markerRoles?.length
                    ? `<div class="row-wrap" style="margin-top:3px">${u.markerRoles.map((r) => `<span class="pill pill-amber">${escapeHtml(r)}</span>`).join('')}</div>`
                    : ''
                }
                <div class="unit-meta" style="margin-top:3px">
                  ${u.options
                    .slice(0, 6)
                    .map((o) => {
                      const rTags = o.roleTags?.length
                        ? ` <span class="muted">(${escapeHtml(o.roleTags.join(', '))})</span>`
                        : `${o.isLt ? ', Lt' : ''}${o.isMinelayer ? ', 布雷' : ''}`;
                      return `${escapeHtml(o.optionName)} (<strong>${o.pts}pt/${o.swc}swc</strong>)${rTags} [${escapeHtml(o.weapons.slice(0, 3).join(', '))}]`;
                    })
                    .join('<br>')}
                </div>
              </div>
            `
              )
              .join('')
          : `<div class="muted">${escapeHtml(enemyFactionData.name)} 中没有匹配「${escapeHtml(cleanKw)}」的单位（可直接排除该类机制！）。</div>`
      }
    </div>`;
  };

  const kw = uiState.factionSearchKw || '';
  const initialResultsHtml = await renderSearchResultsHtml(kw);

  container.innerHTML = `
    ${subBarHtml}
    <div class="card card-tight">
      <div class="card-title">
        <span>🔍 ${escapeHtml(enemyFactionData.name)} 单位速查</span>
        <button id="btn-clear-fsearch" class="btn btn-sm" style="${kw ? '' : 'display:none'}">清除</button>
      </div>
      <input id="inp-faction-search" class="input" placeholder="中英模糊搜（无视空格/大小写/音标）：leigong / 无拟态 / 布雷 / 诱饵 / msv..." value="${escapeHtml(kw)}" />
      <div class="chip-group" style="margin-top:8px; margin-bottom:2px">
        ${SEARCH_SHORTCUTS.map(
          (k) => `<button class="chip ${kw === k ? 'active' : ''}" data-fsearch="${escapeHtml(k)}">${escapeHtml(k)}</button>`
        ).join('')}
      </div>
    </div>
    <div id="fsearch-results">${initialResultsHtml}</div>
  `;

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
      if (seq === searchSeq) fSearchResults.innerHTML = html;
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
