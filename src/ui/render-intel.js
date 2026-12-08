/**
 * Tab 2: Deterministic Intel Dashboard — Sticky Live Budget Ribbon,
 * 3 focused sub-views (Overview & Lt / Hidden Threat Radar / Live Reveal Tracker),
 * scannable structured radar rows, and reusable Unit Quick-Inspect Popover.
 */

import { escapeHtml, splitBilingualUnitName } from './markdown.js';
import { getFactionData, flattenFactionOptions } from '../data/db.js';
import { getOptionAvaRemaining, isDeploymentPhaseCombatJump } from '../engine/match-state.js';
import { analyzeLieutenants } from '../engine/lt-analyzer.js';
import { buildFactionTacticalIndex, searchFactionUnits } from '../harness/tools.js';

const BUCKET_META = {
  hd: { label: '隐藏部署 (HD)', match: (o) => Boolean(o.flags?.hiddenDeploy) },
  camo: { label: '迷彩 / 渗透', match: (o) => Boolean(o.flags?.camo || o.flags?.seedEmbryo || o.flags?.infiltration) },
  minelayer: { label: '布雷手 (Minelayer)', match: (o) => Boolean(o.flags?.minelayer) },
  decoys: { label: '诱饵 / 全息', match: (o) => Boolean(o.flags?.decoy > 0 || o.flags?.holoprojector || o.flags?.holomask) },
  imp: { label: '冒充刺客 (IMP)', match: (o) => Boolean(o.flags?.impersonation) },
  deployment_drop: {
    label: '部署阶段空投桩 (T1产令)',
    match: (o) => isDeploymentPhaseCombatJump(o.flags, o.unitId),
  },
  airborne: {
    label: '空降 / 伞兵 (AD)',
    match: (o) => Boolean((o.flags?.combatJump && !isDeploymentPhaseCombatJump(o.flags, o.unitId)) || o.flags?.parachutist),
  },
  hidden_lt: { label: '暗面隐蔽尉官', match: (o) => Boolean(o.flags?.lt) },
  visible_lt: { label: '明面候选尉官', match: (o) => Boolean(o.flags?.lt) },
};

/**
 * Distill verbose engine trait strings into crisp, non-wrapping semantic tags for radar rows.
 */
function formatRadarTagHtml(rawTag) {
  const t = String(rawTag || '').trim();
  if (!t) return '';
  if (/^HD$/i.test(t)) return '<span class="tag tag-red">HD 隐藏</span>';
  if (/^IMP/i.test(t) || /Impersonat/i.test(t)) return `<span class="tag tag-red">${escapeHtml(t)}</span>`;
  if (/^Minelayer\((.+)\)$/i.test(t)) {
    const inner = t.replace(/^Minelayer\((.+)\)$/i, '$1');
    const shortMine = inner.split('·')[0].trim();
    return `<span class="tag tag-amber">开局埋雷 · ${escapeHtml(shortMine)}</span>`;
  }
  if (/^Minelayer/i.test(t)) return '<span class="tag tag-amber">开局埋雷</span>';
  if (/^Camo/i.test(t)) return `<span class="tag tag-amber">${escapeHtml(t)}</span>`;
  if (/^Mim-?\d/i.test(t) || /^无拟态/.test(t)) return `<span class="tag tag-cyan">${escapeHtml(t)}</span>`;
  if (/^(FD\+|Infiltration|Sup\.?\s*Infil|Inf\.?\s*Infil)/i.test(t)) {
    const label = t === 'Infiltration' ? '渗透 24"' : t;
    return `<span class="tag tag-cyan">${escapeHtml(label)}</span>`;
  }
  if (/Decoy|Holo/i.test(t)) return `<span class="tag tag-cyan">${escapeHtml(t)}</span>`;
  if (/Combat Jump|Parachutist/i.test(t)) return `<span class="tag tag-green">${escapeHtml(t)}</span>`;
  return `<span class="tag">${escapeHtml(t)}</span>`;
}

/**
 * Reusable Unit Quick-Inspect Bottom Sheet / Modal (used by Intel Radar, Lt list, and Query Filter/Search).
 */
export function showUnitInspectPopover({
  app,
  factionData,
  targetList,
  budget,
  unitId,
  groupId = null,
  bucketKey = '',
  viewMode = 'enemy',
}) {
  document.getElementById('unit-inspect-popover')?.remove();
  const allFactionOpts = flattenFactionOptions(factionData, {
    includeMercs: false,
    includeSpecOps: false,
    includeTeamOps: true,
  });
  let uOpts = allFactionOpts.filter((o) => o.unitId === unitId);
  if (groupId != null && Number.isFinite(groupId)) {
    const gFiltered = uOpts.filter((o) => o.groupId === groupId);
    if (gFiltered.length) uOpts = gFiltered;
  }
  if (!uOpts.length) return;

  const rep = uOpts[0];
  const st = rep.stats || {};
  const bMeta = BUCKET_META[bucketKey] || null;
  const isVisibleMode = bucketKey === 'visible_lt' || !budget;
  const avaRem = budget ? getOptionAvaRemaining(rep, budget, true) : rep.ava;
  const avaDisp = rep.ava != null && Number(rep.ava) >= 200 ? 'Total' : String(rep.ava ?? '-');
  const displayName =
    groupId != null && budget?.multiGroupUnitIds?.has?.(unitId) && rep.optionName && rep.optionName !== rep.unitName
      ? `${rep.unitName} · ${rep.optionName}`
      : rep.unitName;

  const alreadyOnTable = (targetList?.entries || []).some(
    (e) => !e.isPeripheralCompanion && e.unitId === unitId
  );

  const isAffordable = (o) =>
    isVisibleMode ||
    (alreadyOnTable && (bucketKey === 'minelayer' || bucketKey === 'decoys')) ||
    (o.pts <= budget.remainingPtsMax && o.swc <= budget.remainingSwcMax + 0.01);

  const legalOpts = uOpts.filter(isAffordable);
  const overBudgetOpts = uOpts.filter((o) => !isAffordable(o));

  legalOpts.sort((a, bOpt) => {
    const am = bMeta ? (bMeta.match(a) ? 0 : 1) : 0;
    const bm = bMeta ? (bMeta.match(bOpt) ? 0 : 1) : 0;
    return am - bm || a.pts - bOpt.pts || a.swc - bOpt.swc;
  });
  overBudgetOpts.sort((a, bOpt) => a.pts - bOpt.pts || a.swc - bOpt.swc);

  const formatOptBadges = (o) => {
    const f = o.flags || {};
    const tags = [];
    if (f.lt) tags.push(`<span class="tag tag-red">${f.ltExtra ? `Lt (${escapeHtml(f.ltExtra)})` : 'Lt 尉官'}</span>`);
    if (f.coc) tags.push('<span class="tag tag-red">CoC</span>');
    if (f.hiddenDeploy) tags.push('<span class="tag tag-red">HD 桌下</span>');
    if (f.camo) tags.push(`<span class="tag tag-amber">${f.camoOneUse ? 'Camo(1Use)' : 'Camo'}</span>`);
    if (f.seedEmbryo) tags.push('<span class="tag tag-amber">Hatching·S2标</span>');
    if (f.camo || f.seedEmbryo || f.hiddenDeploy) {
      if ((f.mimetism || 0) <= -6) tags.push('<span class="tag tag-cyan">Mim -6</span>');
      else if ((f.mimetism || 0) <= -3) tags.push('<span class="tag tag-cyan">Mim -3</span>');
      else tags.push('<span class="tag tag-green">无拟态(0)</span>');
    }
    if (f.minelayer) {
      const mc = f.minelayerCount || 1;
      const mlTxt = mc > 1 ? `Minelayer(${mc})` : 'Minelayer';
      tags.push(`<span class="tag tag-amber">${mlTxt}${f.mines?.length ? ' · 开局埋雷(-3)' : ''}</span>`);
    } else if ((o.weapons || []).some((w) => /\bmine\b|\bmines\b|cybermine/i.test(w))) {
      tags.push('<span class="tag">仅持雷武器·不可开局埋</span>');
    }
    if (f.decoy > 0) tags.push(`<span class="tag tag-cyan">Decoy(${f.decoy})</span>`);
    if (f.holoprojector) tags.push('<span class="tag tag-cyan">Holo 3标</span>');
    if (f.holomask) tags.push('<span class="tag tag-cyan">HoloMask</span>');
    if (f.impersonation) tags.push(`<span class="tag tag-red">${escapeHtml(f.impersonation)}</span>`);
    if (f.combatJump) tags.push('<span class="tag tag-cyan">Combat Jump</span>');
    else if (f.parachutist) tags.push('<span class="tag tag-cyan">Parachutist</span>');
    if (f.superiorInfil) tags.push('<span class="tag tag-cyan">Sup. Infil</span>');
    else if (f.inferiorInfil) tags.push('<span class="tag">Inf. Infil</span>');
    else if (f.infiltration) tags.push('<span class="tag tag-cyan">Infiltration</span>');
    if (f.fdInches > 0) tags.push(`<span class="tag tag-cyan">FD +${f.fdInches}"</span>`);
    if (f.tacticalAwareness) tags.push('<span class="tag tag-green">TA +1令</span>');
    if (f.irregular) tags.push('<span class="tag tag-amber">Irregular</span>');
    if (f.impetuous) tags.push('<span class="tag tag-amber">Impetuous</span>');
    if (f.hacker) tags.push('<span class="tag tag-cyan">Hacker</span>');
    else if (f.specialist) tags.push('<span class="tag tag-green">专家</span>');
    return tags.join('');
  };

  const renderOptCard = (o, { isOver = false } = {}) => {
    const roleMatch = Boolean(bMeta && bMeta.match(o));
    const extraSkills = [
      ...(o.optionSkills || []),
      ...(o.equip || []).filter((eq) => !(rep.baseEquip || []).includes(eq)),
    ];
    return `
      <div class="popover-opt-card ${isOver ? 'opt-over' : roleMatch ? 'opt-highlight' : ''}">
        <div class="row-between" style="gap:8px; align-items:flex-start">
          <div style="min-width:0; flex:1">
            <div style="font-size:13.5px; font-weight:800; color:var(--text-strong)">
              ${escapeHtml(o.optionName)}
              ${!isOver && roleMatch && bMeta ? `<span class="tag tag-cyan" style="margin-left:5px">${escapeHtml(bMeta.label)}</span>` : ''}
            </div>
            <div class="unit-weapons" style="margin-top:4px">
              <strong style="color:var(--text-strong)">武器：</strong>${escapeHtml((o.weapons || []).join('、') || '无')}
            </div>
            ${
              extraSkills.length
                ? `<div class="unit-meta" style="margin-top:3px"><strong>技能/装备：</strong>${escapeHtml(extraSkills.join(' · '))}</div>`
                : ''
            }
          </div>
          <div style="display:flex; flex-direction:column; align-items:flex-end; gap:6px; flex-shrink:0">
            <span class="pill ${isOver ? 'pill-muted' : 'pill-amber'}">${o.pts} PT / ${o.swc} SWC</span>
            ${
              viewMode === 'enemy' && !isVisibleMode
                ? `<button type="button" class="btn btn-xs btn-primary" data-pop-reveal="${o.unitId}:${o.groupId}:${o.optionId}">+ 登记翻开</button>`
                : ''
            }
          </div>
        </div>
        <div class="tag-row">${formatOptBadges(o)}</div>
      </div>
    `;
  };

  const statPairs = [
    ['MOV', st.mov ?? '-'],
    ['CC', st.cc ?? '-'],
    ['BS', st.bs ?? '-'],
    ['PH', st.ph ?? '-'],
    ['WIP', st.wip ?? '-'],
    ['ARM', st.arm ?? '-'],
    ['BTS', st.bts ?? '-'],
    [st.str ? 'STR' : 'W', st.w ?? '-'],
    ['S', rep.flags?.seedEmbryo ? '0(S2)' : (st.s ?? '-')],
  ];

  const backdrop = document.createElement('div');
  backdrop.id = 'unit-inspect-popover';
  backdrop.className = 'unit-popover-backdrop';
  backdrop.innerHTML = `
    <div class="unit-popover-sheet" role="dialog" aria-modal="true" aria-label="${escapeHtml(displayName)}">
      <div class="unit-popover-head">
        <div class="row-between" style="align-items:flex-start">
          <div style="min-width:0; flex:1">
            <div style="font-size:15.5px; font-weight:800; color:var(--text-strong)">${escapeHtml(displayName)}</div>
            <div class="muted" style="margin-top:2px">
              ${escapeHtml(rep.type || '')} · AVA ${escapeHtml(avaDisp)}${budget ? `（余 ${avaRem}）` : ''}
              ${!isVisibleMode && budget ? ` · 剩余上限 <strong style="color:var(--text-strong)">${budget.remainingPtsMax} PT / ${budget.remainingSwcMax} SWC</strong>` : ''}
            </div>
          </div>
          <button type="button" class="modal-close" id="btn-close-unit-pop" aria-label="关闭">✕</button>
        </div>
        <div class="stat-grid">
          ${statPairs.map(([k, v]) => `<div class="stat-cell"><div class="stat-k">${k}</div><div class="stat-v">${escapeHtml(String(v))}</div></div>`).join('')}
        </div>
        ${
          rep.baseSkills?.length || rep.baseEquip?.length
            ? `<div class="unit-meta" style="margin-top:8px">
                ${rep.baseSkills?.length ? `<strong style="color:var(--text-strong)">基础技能：</strong>${escapeHtml(rep.baseSkills.join(' · '))}` : ''}
                ${rep.baseSkills?.length && rep.baseEquip?.length ? '<br>' : ''}
                ${rep.baseEquip?.length ? `<strong style="color:var(--text-strong)">基础装备：</strong>${escapeHtml(rep.baseEquip.join(' · '))}` : ''}
              </div>`
            : ''
        }
      </div>
      <div class="unit-popover-body">
        <div class="section-label" style="margin-top:0">
          ${
            isVisibleMode
              ? `全部官方配置 (${legalOpts.length})`
              : `当前剩余预算内理论可选配置 (${legalOpts.length} / ${uOpts.length})`
          }
        </div>
        ${
          legalOpts.length
            ? legalOpts.map((o) => renderOptCard(o, { isOver: false })).join('')
            : `<div class="alert alert-warn">在当前估算剩余预算（≤${budget.remainingPtsMax} PT / ≤${budget.remainingSwcMax} SWC）下无可选配置；如明面分估算偏高，可展开下方超预算档查看。</div>`
        }
        ${
          overBudgetOpts.length
            ? `<details style="margin-top:8px">
                <summary>超出当前剩余预算 / SWC 的配置 (${overBudgetOpts.length})</summary>
                <div style="margin-top:6px">${overBudgetOpts.map((o) => renderOptCard(o, { isOver: true })).join('')}</div>
              </details>`
            : ''
        }
      </div>
    </div>
  `;

  const closePop = () => {
    backdrop.remove();
    document.removeEventListener('keydown', onEsc);
  };
  const onEsc = (e) => {
    if (e.key === 'Escape') closePop();
  };
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) closePop();
  });
  backdrop.querySelector('#btn-close-unit-pop')?.addEventListener('click', closePop);
  document.addEventListener('keydown', onEsc);

  backdrop.querySelectorAll('[data-pop-reveal]').forEach((rbtn) => {
    rbtn.addEventListener('click', () => {
      const [uid, gid, oid] = rbtn.dataset.popReveal.split(':').map(Number);
      const hit = allFactionOpts.find((o) => o.unitId === uid && o.groupId === gid && o.optionId === oid);
      if (!hit) return;
      const offTableAtStart = Boolean(
        (hit.flags?.combatJump && !isDeploymentPhaseCombatJump(hit.flags, hit.unitId)) ||
          hit.flags?.parachutist ||
          (hit.flags?.hiddenDeploy && !hit.flags?.camo)
      );
      app.state.enemyRevealed = [
        ...(app.state.enemyRevealed || []),
        {
          id: `rev_${Date.now()}`,
          unitId: hit.unitId,
          unitName: hit.unitName,
          groupId: hit.groupId,
          optionId: hit.optionId,
          optionName: `${hit.optionName} (${(hit.weapons || []).slice(0, 2).join(', ')})`,
          isFuzzy: false,
          status: 'confirmed',
          pts: hit.pts,
          ptsMin: hit.pts,
          ptsMax: hit.pts,
          swc: hit.swc,
          swcMin: hit.swc,
          swcMax: hit.swc,
          offTableAtStart,
          flags: hit.flags,
          note: '暗棋速查登记',
          timestamp: Date.now(),
        },
      ];
      closePop();
      app.saveState();
      app.toast(`已精确登记：${hit.unitName} (-${hit.pts} PT / -${hit.swc} SWC)`);
      app.render();
    });
  });

  document.body.appendChild(backdrop);
}

function renderRadarBucket(title, badgeCls, items, bucketKey) {
  if (!items || !items.length) return '';

  const renderRow = (u) => {
    const gidAttr = u.groupId != null ? String(u.groupId) : '';
    const tagsHtml = (u.tags || []).slice(0, 5).map(formatRadarTagHtml).filter(Boolean).join('');
    return `
      <button type="button" class="radar-row" data-inspect-unit="${u.unitId}:${gidAttr}" data-inspect-bucket="${escapeHtml(bucketKey)}">
        <div class="radar-row-top">
          <div class="radar-row-name">${escapeHtml(u.unitName)}</div>
          <div class="radar-row-cost">${escapeHtml(u.ptsRange)} PT · ${escapeHtml(u.swcRange)} SWC</div>
        </div>
        <div class="radar-row-sub">
          <div class="tag-row" style="margin-top:0; flex:1">
            <span class="tag">S${u.s ?? '-'} · AVA余${u.avaRemaining}</span>
            ${tagsHtml}
          </div>
          <span class="radar-row-chevron" aria-hidden="true">›</span>
        </div>
      </button>
    `;
  };

  const headRows = items.slice(0, 6).map(renderRow).join('');
  const extraRows =
    items.length > 6
      ? `<details style="margin-top:6px"><summary>展开其余 ${items.length - 6} 类单位</summary><div style="margin-top:6px">${items.slice(6).map(renderRow).join('')}</div></details>`
      : '';

  return `
    <div class="radar-bucket">
      <div class="radar-bucket-head">
        <span class="pill ${badgeCls}">${escapeHtml(title)}</span>
        <span class="muted">${items.length} 类</span>
      </div>
      ${headRows}
      ${extraRows}
    </div>
  `;
}

export async function renderIntelTab(container, app) {
  const { state, uiState } = app;
  const viewMode = uiState.intelMode || 'enemy'; // 'enemy' | 'self_audit'
  const subTab = uiState.intelSubTab || 'overview'; // 'overview' | 'radar' | 'reveal'
  const targetList = viewMode === 'enemy' ? state.enemyList : state.myList;

  if (!targetList || !targetList.factionId) {
    container.innerHTML = `
      <div class="seg-bar">
        <button class="seg-btn ${viewMode === 'enemy' ? 'active' : ''}" data-imode="enemy">敌方暗表情报</button>
        <button class="seg-btn ${viewMode === 'self_audit' ? 'active' : ''}" data-imode="self_audit">己方尉官自检</button>
      </div>
      <div class="card" style="text-align:center; padding:32px 16px">
        <div style="font-size:16px; font-weight:800; color:var(--text-strong); margin-bottom:6px">
          ${viewMode === 'enemy' ? '尚未导入敌方暗表' : '尚未导入己方军表'}
        </div>
        <div class="muted" style="margin-bottom:16px">
          导入图片 PDF / 文字 PDF / Army Code 后，本页秒出开局必防暗棋、尉官排查与令数缺口。
        </div>
        <button class="btn btn-primary" id="btn-go-import">前往导表</button>
      </div>
    `;
    container.querySelectorAll('[data-imode]').forEach((b) =>
      b.addEventListener('click', () => {
        uiState.intelMode = b.dataset.imode;
        app.render();
      })
    );
    container.querySelector('#btn-go-import')?.addEventListener('click', () => {
      uiState.importSide = viewMode === 'enemy' ? 'enemy' : 'my';
      app.switchTab('import');
    });
    return;
  }

  const factionData = await getFactionData(targetList.factionId);
  const obsOrders = viewMode === 'enemy' ? state.enemyObservedOrders || null : null;
  const analysis = analyzeLieutenants(
    targetList,
    factionData,
    viewMode === 'enemy' ? state.enemyRevealed : [],
    {
      simulateCourtesy: viewMode === 'self_audit' || targetList.listType === 'courtesy',
      observedOrders: obsOrders,
    }
  );
  const radar =
    viewMode === 'enemy'
      ? buildFactionTacticalIndex(factionData, state.enemyList, state.enemyRevealed, obsOrders)
      : null;

  const zhByUnitId = new Map();
  for (const e of targetList.entries || []) {
    if (e.unitId != null && e.zhLabel && !zhByUnitId.has(e.unitId)) {
      zhByUnitId.set(e.unitId, e.zhLabel);
    }
  }

  const b = analysis.budget;
  const ptsStr = b.remainingPtsMin === b.remainingPtsMax ? `${b.remainingPtsMax}` : `${b.remainingPtsMin}~${b.remainingPtsMax}`;
  const swcStr = b.remainingSwcMin === b.remainingSwcMax ? `${b.remainingSwcMax}` : `${b.remainingSwcMin}~${b.remainingSwcMax}`;
  const isBlindT1 = b.turnObservationMode === 'going_first_blind' && b.orderGapSource === 'none';

  const groupGapPills = (b.groupGaps || [])
    .filter((g) => g.effectiveOrderTotal != null)
    .map(
      (g) =>
        `<span class="tag ${g.gap > 0 ? 'tag-amber' : ''}">G${g.groupNo} 明${g.visibleCount}/令${g.effectiveOrderTotal}${g.gap > 0 ? ` · 藏${g.gap}` : ''}</span>`
    )
    .join('');

  // Count distinct dark-piece threats for the Radar tab badge
  const radarUniqueIds = new Set();
  if (radar) {
    [
      radar.hiddenDeployment,
      radar.camoAndInfil,
      radar.minelayers,
      radar.decoysAndHolo,
      radar.impersonators,
      radar.deploymentPhaseDrops,
      radar.airborne,
    ].forEach((arr) => (arr || []).forEach((u) => radarUniqueIds.add(u.unitId)));
  }
  const radarCount = radarUniqueIds.size;
  const revealedCount = state.enemyRevealed?.length || 0;

  const tierPill = (tier) => {
    if (tier === 'high') return '<span class="pill pill-red">高疑似</span>';
    if (tier === 'medium') return '<span class="pill pill-amber">中疑似</span>';
    return '<span class="pill pill-muted">低疑似</span>';
  };

  const visibleLtHtml = analysis.visibleCandidates.length
    ? analysis.visibleCandidates
        .map((c) => {
          const { primary, secondary } = splitBilingualUnitName(c.unitName, zhByUnitId.get(c.unitId));
          return `
        <div class="unit-item">
          <div class="row-between" style="align-items:flex-start">
            <div style="min-width:0; flex:1">
              <div class="unit-name">
                <button type="button" class="unit-inspect-link" data-inspect-unit="${c.unitId}:" data-inspect-bucket="visible_lt">${escapeHtml(primary)}<span class="unit-inspect-hint"> ▾</span></button>
              </div>
              <div class="unit-subname">
                ${secondary ? `${escapeHtml(secondary)} · ` : ''}×${c.countOnTable} · G${c.groupNos.join('/G')} · ${c.ptsRange} PT · 最低 ${c.minSwc} SWC
              </div>
            </div>
            ${tierPill(c.tier)}
          </div>
          <div class="unit-meta" style="color:var(--text-secondary)">${escapeHtml(c.reasons.join('；'))}</div>
          <div class="loadout-list">
            ${c.ltOptions
              .slice(0, 3)
              .map(
                (o) => `
              <div class="loadout-row">
                <span class="loadout-price">${o.pts}pt / ${o.swc}</span>
                <div class="loadout-body">
                  <span class="loadout-opt-title">${escapeHtml(o.optionName)}</span>
                  ${o.ltExtra ? `<span class="loadout-role-tags"> · ${escapeHtml(o.ltExtra)}</span>` : ''}
                </div>
              </div>
            `
              )
              .join('')}
          </div>
        </div>
      `;
        })
        .join('')
    : '<div class="alert alert-high">明面没有任何可选尉官单位 → <strong>尉官 100% 藏在暗处</strong>（迷彩标记 / 全息伪装 / 未亮出模型）！</div>';

  const hiddenLtHtml = analysis.hiddenCandidates.length
    ? analysis.hiddenCandidates
        .map(
          (h) => `
        <button type="button" class="radar-row" data-inspect-unit="${h.unitId}:" data-inspect-bucket="hidden_lt">
          <div class="radar-row-top">
            <div class="radar-row-name">${escapeHtml(h.unitName)}</div>
            <div class="radar-row-cost">${h.minPts}+ PT · ${h.minSwc} SWC</div>
          </div>
          <div class="radar-row-sub">
            <div class="tag-row" style="margin-top:0">
              ${(h.stealthTags || []).map((t) => `<span class="tag ${h.isStealthLt ? 'tag-amber' : ''}">${escapeHtml(t)}</span>`).join('') || '<span class="tag">未亮出单位</span>'}
            </div>
            <span class="radar-row-chevron" aria-hidden="true">›</span>
          </div>
        </button>
      `
        )
        .join('')
    : '<div class="muted">当前剩余预算下无额外符合条件的暗面尉官。</div>';

  const alertsHtml = analysis.commandAlerts.length
    ? analysis.commandAlerts
        .map(
          (a) => `
        <div class="alert alert-${a.level === 'high' ? 'high' : a.level === 'warn' ? 'warn' : 'info'}">
          <strong>${escapeHtml(a.title)}</strong><br>${escapeHtml(a.detail)}
        </div>
      `
        )
        .join('')
    : '<div class="muted">该分队无特殊 CoC / HoloMask / Counterintelligence 预警。</div>';

  const radarBucketsHtml = radar
    ? [
        renderRadarBucket('隐藏部署 (HD 伏兵)', 'pill-red', radar.hiddenDeployment, 'hd'),
        renderRadarBucket('迷彩 / 渗透单位', 'pill-amber', radar.camoAndInfil, 'camo'),
        renderRadarBucket('布雷手 (Minelayer)', 'pill-amber', radar.minelayers, 'minelayer'),
        renderRadarBucket('诱饵 Decoy / 全息 Holo', 'pill-cyan', radar.decoysAndHolo, 'decoys'),
        renderRadarBucket('冒充刺客 (IMP)', 'pill-red', radar.impersonators, 'imp'),
        renderRadarBucket('部署阶段空投桩 (T1产令)', 'pill-green', radar.deploymentPhaseDrops, 'deployment_drop'),
        renderRadarBucket('空降 / 伞兵 (AD)', 'pill-cyan', radar.airborne, 'airborne'),
      ]
        .filter(Boolean)
        .join('')
    : '';

  const allFactionOpts = flattenFactionOptions(factionData, {
    includeMercs: false,
    includeSpecOps: false,
    includeTeamOps: true,
  });
  const allEnemyOpts = viewMode === 'enemy' ? allFactionOpts : [];
  const optsByUnitId = new Map();
  for (const o of allFactionOpts) {
    if (!optsByUnitId.has(o.unitId)) optsByUnitId.set(o.unitId, []);
    optsByUnitId.get(o.unitId).push(o);
  }

  const isHiddenOpt = (o) =>
    Boolean(
      o.flags?.camo ||
        o.flags?.hiddenDeploy ||
        o.flags?.combatJump ||
        o.flags?.parachutist ||
        o.flags?.holomask ||
        o.flags?.holoprojector ||
        o.flags?.impersonation ||
        o.flags?.seedEmbryo
    );

  const buildRevealPickerHtml = async (kw) => {
    const cleanKw = String(kw || '').trim();
    let units = [];
    if (cleanKw) {
      units = (await searchFactionUnits(factionData, cleanKw)).slice(0, 20);
    } else {
      const seen = new Map();
      for (const o of allEnemyOpts) {
        if (!isHiddenOpt(o)) continue;
        if (!seen.has(o.unitId)) {
          seen.set(o.unitId, {
            unitId: o.unitId,
            unitName: o.unitName,
            type: o.type,
            options: optsByUnitId.get(o.unitId) || [],
          });
        }
      }
      units = [...seen.values()].sort((a, bOpt) => a.unitName.localeCompare(bOpt.unitName));
    }

    if (!units.length) {
      return '<div class="muted" style="padding:10px 2px">未搜到匹配单位。可直接点右侧「口头登记」用中文绰号告诉 AI！</div>';
    }

    return units
      .map((u) => {
        const allUOpts = optsByUnitId.get(u.unitId) || u.options || [];
        const hidOpts = allUOpts.filter(isHiddenOpt);
        const defOpts = hidOpts.length ? hidOpts : allUOpts;
        const pMin = Math.min(...defOpts.map((x) => x.pts));
        const pMax = Math.max(...defOpts.map((x) => x.pts));
        const sMin = Math.min(...defOpts.map((x) => x.swc));
        const sMax = Math.max(...defOpts.map((x) => x.swc));
        const allMin = Math.min(...allUOpts.map((x) => x.pts));
        const allMax = Math.max(...allUOpts.map((x) => x.pts));
        const defPtsStr = pMin === pMax ? `${pMin} PT` : `${pMin}~${pMax} PT`;
        const defSwcStr = sMin === sMax ? `${sMin} SWC` : `${sMin}~${sMax} SWC`;
        const tagSet = new Set();
        for (const o of allUOpts) {
          if (o.flags?.combatJump) tagSet.add('Combat Jump');
          else if (o.flags?.parachutist) tagSet.add('Parachutist');
          if (o.flags?.hiddenDeploy) tagSet.add('HD');
          if (o.flags?.camo) tagSet.add('Camo');
          if (o.flags?.infiltration) tagSet.add('渗透');
          if (o.flags?.minelayer && o.flags?.mines?.length) tagSet.add('布雷');
          if (o.flags?.holomask) tagSet.add('HoloMask');
          if (o.flags?.holoprojector) tagSet.add('Holo');
          if (o.flags?.impersonation) tagSet.add(o.flags.impersonation);
        }
        const tagHtml = [...tagSet].slice(0, 4).map((t) => `<span class="tag">${escapeHtml(t)}</span>`).join('');
        const showWideBtn = hidOpts.length > 0 && hidOpts.length < allUOpts.length && (allMin !== pMin || allMax !== pMax);

        return `
          <div class="unit-item">
            <div class="row-between" style="align-items:flex-start">
              <div style="min-width:0; flex:1">
                <div class="unit-name">
                  <button type="button" class="unit-inspect-link" data-inspect-unit="${u.unitId}:" data-inspect-bucket="camo">${escapeHtml(u.unitName)}<span class="unit-inspect-hint"> ▾</span></button>
                </div>
                <div class="unit-meta">
                  <strong style="color:var(--text-strong)">${defPtsStr} · ${defSwcStr}</strong>${defOpts.length > 1 ? ` · ${defOpts.length} 种隐蔽配置` : ''}
                </div>
                ${tagHtml ? `<div class="tag-row">${tagHtml}</div>` : ''}
              </div>
              <button class="btn btn-sm btn-primary" data-add-fuzzy="${u.unitId}:hidden">${defOpts.length > 1 ? '+ 模糊占位' : '+ 登记'}</button>
            </div>
            <details style="margin-top:7px">
              <summary>展开全部 ${allUOpts.length} 种精确配置${showWideBtn ? `（全范围 ${allMin}~${allMax} PT）` : ''}</summary>
              <div class="loadout-list">
                ${
                  showWideBtn
                    ? `<div class="loadout-row" style="align-items:center">
                        <div class="loadout-body" style="color:var(--amber); font-weight:700">全配置模糊占位（含非隐蔽：${allMin}~${allMax} PT）</div>
                        <button class="btn btn-xs" data-add-fuzzy="${u.unitId}:all">+ 全范围</button>
                      </div>`
                    : ''
                }
                ${allUOpts
                  .map(
                    (o) => `
                  <div class="loadout-row" style="align-items:center">
                    <span class="loadout-price">${o.pts}pt / ${o.swc}</span>
                    <div class="loadout-body">
                      <span class="loadout-opt-title">${escapeHtml(o.optionName)}</span>
                      ${o.flags?.parachutist ? ' <span class="loadout-role-tags">伞降</span>' : o.flags?.combatJump ? ' <span class="loadout-role-tags">突降</span>' : ''}
                      ${o.flags?.minelayer ? ' <span class="loadout-role-tags">布雷</span>' : ''}${o.flags?.lt ? ' <span class="loadout-role-tags">Lt</span>' : ''}${o.flags?.coc ? ' <span class="loadout-role-tags">CoC</span>' : ''}
                      <div class="muted" style="font-size:12px">${escapeHtml((o.weapons || []).slice(0, 3).join(' · '))}</div>
                    </div>
                    <button class="btn btn-xs btn-tinted" data-add-reveal="${o.unitId}:${o.groupId}:${o.optionId}">+ 精确</button>
                  </div>
                `
                  )
                  .join('')}
              </div>
            </details>
          </div>
        `;
      })
      .join('');
  };

  const revealSearch = uiState.revealSearch || '';
  const revealPickerHtml =
    viewMode === 'enemy' && subTab === 'reveal' ? await buildRevealPickerHtml(revealSearch) : '';

  const revealedListHtml =
    viewMode === 'enemy' && state.enemyRevealed?.length
      ? state.enemyRevealed
          .map((r, idx) => {
            const pStr =
              r.ptsMin != null && r.ptsMax != null && r.ptsMin !== r.ptsMax
                ? `${r.ptsMin}~${r.ptsMax}`
                : `${r.ptsMin ?? r.pts}`;
            const sStr =
              r.swcMin != null && r.swcMax != null && r.swcMin !== r.swcMax
                ? `${r.swcMin}~${r.swcMax}`
                : `${r.swcMin ?? r.swc}`;
            const badge =
              r.status === 'suspected'
                ? '<span class="tag tag-amber">疑似占位</span>'
                : r.isFuzzy
                  ? '<span class="tag tag-amber">模糊范围</span>'
                  : '<span class="tag tag-green">已确认</span>';
            const unitOpts = r.isFuzzy ? optsByUnitId.get(r.unitId) || [] : [];
            return `
          <div class="unit-item">
            <div class="row-between" style="align-items:flex-start">
              <div style="min-width:0; flex:1">
                <div class="unit-name">${escapeHtml(r.unitName)} ${badge}</div>
                <div class="unit-meta">
                  <strong style="color:var(--text-strong)">${pStr} PT · ${sStr} SWC</strong>
                  ${r.offTableAtStart ? ' · <span style="color:var(--cyan); font-weight:700">首回合天上/桌下</span>' : ''}
                </div>
                ${
                  r.optionName || r.note
                    ? `<div class="unit-weapons">${escapeHtml([r.optionName, r.note].filter(Boolean).join(' · '))}</div>`
                    : ''
                }
              </div>
              <button class="btn btn-xs btn-danger" data-rm-reveal="${idx}">撤销</button>
            </div>
            ${
              r.isFuzzy && unitOpts.length
                ? `<details style="margin-top:6px">
                    <summary style="color:var(--cyan)">确认武器后细化为精确配置 (${unitOpts.length})</summary>
                    <div class="loadout-list">
                      ${unitOpts
                        .map(
                          (o) => `
                        <div class="loadout-row" style="align-items:center">
                          <span class="loadout-price">${o.pts}pt / ${o.swc}</span>
                          <div class="loadout-body">
                            <span class="loadout-opt-title">${escapeHtml(o.optionName)}</span> · ${escapeHtml((o.weapons || []).slice(0, 3).join(', '))}
                          </div>
                          <button class="btn btn-xs btn-primary" data-refine-reveal="${idx}:${o.groupId}:${o.optionId}">确认</button>
                        </div>
                      `
                        )
                        .join('')}
                    </div>
                  </details>`
                : ''
            }
          </div>
        `;
          })
          .join('')
      : '<div class="muted">翻开迷彩、空降落地或想模糊占位算分时，在下方直接搜索登记即可实时扣除剩余预算。</div>';

  // Compact collapsible Orders strip (only takes 1 crisp row when empty!)
  const buildOrdersStripHtml = () => {
    const hasAnyOrder =
      obsOrders?.total != null ||
      obsOrders?.g1 != null ||
      obsOrders?.g2 != null ||
      obsOrders?.ltOrders != null ||
      obsOrders?.tacAware != null ||
      obsOrders?.impetuous != null ||
      obsOrders?.irregular != null;

    const summaryPills = [];
    if (obsOrders?.total != null) summaryPills.push(`<span class="pill pill-cyan">主令 ${obsOrders.total}</span>`);
    if (obsOrders?.g1 != null) summaryPills.push(`<span class="tag">G1:${obsOrders.g1}</span>`);
    if (obsOrders?.g2 != null) summaryPills.push(`<span class="tag">G2:${obsOrders.g2}</span>`);
    if (obsOrders?.ltOrders != null) summaryPills.push(`<span class="pill pill-red">尉官令 ×${obsOrders.ltOrders}</span>`);
    if (obsOrders?.tacAware != null) summaryPills.push(`<span class="pill pill-cyan">TA ×${obsOrders.tacAware}</span>`);
    if (obsOrders?.impetuous != null) summaryPills.push(`<span class="pill pill-amber">鲁莽 ×${obsOrders.impetuous}</span>`);
    if (obsOrders?.irregular != null) summaryPills.push(`<span class="pill pill-amber">不规则 ×${obsOrders.irregular}</span>`);

    const insightsHtml = (b.specialOrderInsights || [])
      .map(
        (i) =>
          `<div class="alert alert-${i.level === 'high' ? 'high' : i.level === 'warn' ? 'warn' : 'info'}" style="margin-top:8px"><strong>${escapeHtml(i.title)}</strong><br>${escapeHtml(i.detail)}</div>`
      )
      .join('');

    return `
      <div class="order-strip">
        <div class="row-between">
          <div style="min-width:0; flex:1">
            <div style="font-size:13.5px; font-weight:800; color:var(--text-strong)">对手桌面实测令数</div>
            ${
              hasAnyOrder
                ? `<div class="row-wrap" style="margin-top:5px">${summaryPills.join('')}</div>`
                : '<div class="muted" style="margin-top:2px">先手 T1 看不到可不填；后手看令池后点右侧录入</div>'
            }
          </div>
          <div class="row" style="gap:6px; flex-shrink:0">
            ${hasAnyOrder ? '<button class="btn btn-xs btn-ghost" id="btn-clear-orders">清空</button>' : ''}
            <button class="btn btn-sm ${uiState.ordersDrawerOpen ? '' : 'btn-tinted'}" id="btn-toggle-orders">
              ${uiState.ordersDrawerOpen ? '收起' : hasAnyOrder ? '编辑' : '+ 录入'}
            </button>
          </div>
        </div>
        ${insightsHtml}
        ${
          uiState.ordersDrawerOpen
            ? `<div style="margin-top:10px; padding-top:10px; border-top:1px solid var(--border-subtle)">
                <div class="muted" style="margin-bottom:8px">
                  只统计<strong>常规 + 不规则主令</strong>（不含尉官令 / TA / 鲁莽），特殊命令可填在下方反推身份。
                </div>
                <div class="row" style="gap:6px; align-items:flex-end">
                  <div style="flex:1">
                    <div class="muted" style="font-size:11.5px; margin-bottom:3px">总主令</div>
                    <input id="obs-orders-total" class="input" type="number" inputmode="numeric" min="0" max="20" placeholder="如 11" value="${obsOrders?.total != null ? escapeHtml(String(obsOrders.total)) : ''}" />
                  </div>
                  <div style="flex:1">
                    <div class="muted" style="font-size:11.5px; margin-bottom:3px">G1 一组</div>
                    <input id="obs-orders-g1" class="input" type="number" inputmode="numeric" min="0" max="10" placeholder="如 8" value="${obsOrders?.g1 != null ? escapeHtml(String(obsOrders.g1)) : ''}" />
                  </div>
                  <div style="flex:1">
                    <div class="muted" style="font-size:11.5px; margin-bottom:3px">G2 二组</div>
                    <input id="obs-orders-g2" class="input" type="number" inputmode="numeric" min="0" max="10" placeholder="如 3" value="${obsOrders?.g2 != null ? escapeHtml(String(obsOrders.g2)) : ''}" />
                  </div>
                  <button class="btn btn-primary" id="btn-apply-orders">同步</button>
                </div>
                <details style="margin-top:8px" ${obsOrders?.ltOrders != null || obsOrders?.tacAware != null || obsOrders?.impetuous != null || obsOrders?.irregular != null ? 'open' : ''}>
                  <summary>特殊命令线索（尉官令 / TA / 鲁莽 / 不规则）</summary>
                  <div class="grid-2" style="margin-top:8px">
                    <div>
                      <div class="muted" style="font-size:11.5px; margin-bottom:3px">尉官令</div>
                      <input id="obs-orders-lt" class="input" type="number" inputmode="numeric" min="0" max="4" placeholder="1 或 2" value="${obsOrders?.ltOrders != null ? escapeHtml(String(obsOrders.ltOrders)) : ''}" />
                    </div>
                    <div>
                      <div class="muted" style="font-size:11.5px; margin-bottom:3px">TA 战术意识令</div>
                      <input id="obs-orders-ta" class="input" type="number" inputmode="numeric" min="0" max="10" placeholder="明面 ${b.visibleTacAwareCount}" value="${obsOrders?.tacAware != null ? escapeHtml(String(obsOrders.tacAware)) : ''}" />
                    </div>
                    <div>
                      <div class="muted" style="font-size:11.5px; margin-bottom:3px">鲁莽令</div>
                      <input id="obs-orders-imp" class="input" type="number" inputmode="numeric" min="0" max="10" placeholder="明面 ${b.visibleImpetuousCount}" value="${obsOrders?.impetuous != null ? escapeHtml(String(obsOrders.impetuous)) : ''}" />
                    </div>
                    <div>
                      <div class="muted" style="font-size:11.5px; margin-bottom:3px">不规则令</div>
                      <input id="obs-orders-irr" class="input" type="number" inputmode="numeric" min="0" max="15" placeholder="明面 ${b.visibleIrregularCount}" value="${obsOrders?.irregular != null ? escapeHtml(String(obsOrders.irregular)) : ''}" />
                    </div>
                  </div>
                </details>
              </div>`
            : ''
        }
      </div>
    `;
  };

  // Sticky Live Budget Ribbon (always visible across all 3 Enemy Intel sub-tabs!)
  const stickyRibbonHtml =
    viewMode === 'enemy'
      ? `
        <div class="budget-ribbon">
          <div class="budget-ribbon-stats">
            <span class="br-item">余 <span class="br-val ${b.remainingPtsMax >= 25 ? 'warn' : 'cyan'}">${ptsStr} PT</span></span>
            <span class="br-item">· SWC <span class="br-val cyan">${swcStr}</span></span>
            <span class="br-item">· <span class="br-val ${b.orderGapTotal > 0 ? 'danger' : ''}">${isBlindT1 ? '先手盲态' : `藏 ${b.orderGapTotal} 令`}</span></span>
          </div>
          <button class="btn btn-xs btn-tinted" id="btn-intel-to-query">去快问 →</button>
        </div>
      `
      : '';

  // Overview + Lt + CoC view (also used for Self-Audit mode)
  const overviewHtml = `
    ${
      viewMode === 'self_audit'
        ? '<div class="alert alert-info" style="margin-bottom:12px"><strong>对手视角模拟</strong>：已自动隐藏你表里的尉官标签，展示对手只看你暗表时能推理出什么。</div>'
        : ''
    }

    <div class="card card-tight">
      <div class="grid-3">
        <div class="metric-box ${b.remainingPtsMax >= 25 ? 'accent-warn' : ''}">
          <div class="metric-val ${b.remainingPtsMax >= 25 ? 'warn' : ''}">${ptsStr}</div>
          <div class="metric-lbl">剩余隐藏 PTS</div>
        </div>
        <div class="metric-box">
          <div class="metric-val">${swcStr}</div>
          <div class="metric-lbl">剩余 SWC</div>
        </div>
        <div class="metric-box ${b.orderGapTotal > 0 ? 'accent-danger' : ''}">
          <div class="metric-val ${b.orderGapTotal > 0 ? 'danger' : ''}">${isBlindT1 ? '盲态' : b.orderGapTotal}</div>
          <div class="metric-lbl">${isBlindT1 ? '先手未看令池' : '令数隐藏缺口'}</div>
        </div>
      </div>

      <div class="tag-row" style="margin-top:9px">
        <span class="tag">已用 ${b.visiblePtsMin === b.visiblePtsMax ? b.visiblePtsMin : `${b.visiblePtsMin}~${b.visiblePtsMax}`}/${b.maxPoints} PT</span>
        <span class="tag">明面 ${b.visibleCount} 人 · ITS余 ${b.itsSlotsRemaining} 坑</span>
        ${b.visibleTacAwareCount ? `<span class="tag tag-cyan">明面 TA +${b.visibleTacAwareCount}</span>` : ''}
        ${groupGapPills}
      </div>

      ${
        b.holomaskPtsSlackMax > 0
          ? `<div class="alert alert-warn" style="margin-top:9px; margin-bottom:0">
              <strong>HoloMask 弹性上限可达 ${b.holomaskAdjustedPtsMax} PT</strong>：若低价模型伪装成高价明面壳，暗处实际藏分可能更高。
            </div>`
          : ''
      }
      ${
        b.visiblePtsMin > b.maxPoints
          ? `<div class="alert alert-high" style="margin-top:9px; margin-bottom:0">
              明面估算分超过 ${b.maxPoints} 上限，请回「导表」检查是否有重复条目或调高总分上限。
            </div>`
          : ''
      }
    </div>

    ${viewMode === 'enemy' ? buildOrdersStripHtml() : ''}

    <div class="card">
      <div class="card-title">
        <span>尉官排查 · ${escapeHtml(factionData.name)}</span>
        <span class="pill pill-muted">明面 ${analysis.visibleCandidates.length} · 暗面 ${analysis.hiddenCandidates.length}</span>
      </div>
      ${
        analysis.explicitLt
          ? `<div class="alert alert-warn">明表已标明尉官：<strong>${escapeHtml(analysis.explicitLt.unitName)}</strong> (${analysis.explicitLt.pts} PT / ${analysis.explicitLt.swc} SWC)</div>`
          : ''
      }
      <div class="section-label" style="margin-top:2px">明面候选单位</div>
      ${visibleLtHtml}
      ${
        analysis.eliminatedByWeapon?.length
          ? `<details style="margin-top:10px">
              <summary>已按公开武器/专职排除的假尉官 (${analysis.eliminatedByWeapon.length})</summary>
              <div class="text-body" style="margin-top:6px">
                ${analysis.eliminatedByWeapon
                  .map(
                    (x) =>
                      `• <strong>${escapeHtml(x.unitName)}</strong>（明面 ${escapeHtml(x.visibleWeapons.join(', '))} ≠ 尉官 ${escapeHtml(x.ltWeapons.join(', '))}）`
                  )
                  .join('<br>')}
              </div>
            </details>`
          : ''
      }
      <details ${analysis.visibleCandidates.length === 0 ? 'open' : ''} style="margin-top:10px">
        <summary>暗面 / 迷彩 / 全息尉官候选 (${analysis.hiddenCandidates.length})</summary>
        <div style="margin-top:8px">${hiddenLtHtml}</div>
      </details>
    </div>

    <div class="card">
      <div class="card-title"><span>指挥链 (CoC) 与欺骗预警</span></div>
      ${alertsHtml}
      ${
        analysis.eliminatedCocByWeapon?.length
          ? `<details style="margin-top:8px">
              <summary>已按公开武器排除 CoC 的模型 (${analysis.eliminatedCocByWeapon.length})</summary>
              <div class="text-body" style="margin-top:6px">
                ${analysis.eliminatedCocByWeapon
                  .map(
                    (x) =>
                      `• <strong>${escapeHtml(x.unitName)}</strong>（明面 ${escapeHtml(x.visibleWeapons.join(', '))} ≠ CoC ${escapeHtml(x.cocWeapons.join(', '))}）`
                  )
                  .join('<br>')}
              </div>
            </details>`
          : ''
      }
    </div>
  `;

  // Hidden Threat Radar dedicated view
  const radarViewHtml = `
    <div class="card">
      <div class="card-title">
        <span>开局必防暗棋雷达</span>
        <span class="pill pill-amber">${escapeHtml(factionData.name)}</span>
      </div>
      <div class="muted" style="margin-bottom:10px">
        已按剩余预算与 AVA 过滤。<strong>点击任意单位行</strong>，立刻弹层查看完整面板与合法武器档位。
      </div>
      ${
        app.settings?.apiKey?.trim()
          ? '<button class="btn btn-primary btn-block" id="btn-ai-deep-read" style="margin-bottom:12px">让 AI 综合分析整套暗表</button>'
          : ''
      }
      ${
        radarBucketsHtml ||
        '<div class="muted" style="padding:12px 0; text-align:center">当前剩余预算下无额外隐藏/空降/迷彩威胁。</div>'
      }
      ${
        radar?.excludedVisibleMinelayers?.length
          ? `<div class="alert alert-info" style="margin-top:12px">已按明面武器排除非布雷手：${escapeHtml(radar.excludedVisibleMinelayers.join('；'))}</div>`
          : ''
      }
    </div>
  `;

  // Live Reveal Tracker dedicated view (ZERO nested scrollbars!)
  const revealViewHtml = `
    <div class="card">
      <div class="card-title">
        <span>已翻开 / 占位暗棋</span>
        <span class="pill pill-cyan">共 ${revealedCount} 条</span>
      </div>
      ${revealedListHtml}
    </div>

    <div class="card">
      <div class="card-title">
        <span>登记新翻开单位（实时扣预算）</span>
        <button class="btn btn-xs btn-tinted" id="btn-verbal-reveal">口头告诉 AI</button>
      </div>
      <input id="reveal-search" class="input" placeholder="中英文/拼音搜：雷公 / leigong / 虎兵 / 鬼狼 / 空降..." value="${escapeHtml(revealSearch)}" style="margin-bottom:8px" />
      <div id="reveal-picker-list">${revealPickerHtml}</div>
    </div>
  `;

  container.innerHTML = `
    ${stickyRibbonHtml}

    <div class="seg-bar">
      <button class="seg-btn ${viewMode === 'enemy' ? 'active' : ''}" data-imode="enemy">敌方暗表情报</button>
      <button class="seg-btn ${viewMode === 'self_audit' ? 'active' : ''}" data-imode="self_audit">己方尉官自检</button>
    </div>

    ${
      viewMode === 'enemy'
        ? `<div class="seg-bar seg-3">
            <button class="seg-btn ${subTab === 'overview' ? 'active' : ''}" data-isub="overview">概览 · 尉官</button>
            <button class="seg-btn ${subTab === 'radar' ? 'active' : ''}" data-isub="radar">暗棋雷达 (${radarCount})</button>
            <button class="seg-btn ${subTab === 'reveal' ? 'active' : ''}" data-isub="reveal">战中翻牌 (${revealedCount})</button>
          </div>`
        : ''
    }

    ${
      viewMode === 'self_audit' || subTab === 'overview'
        ? overviewHtml
        : subTab === 'radar'
          ? radarViewHtml
          : revealViewHtml
    }
  `;

  container.querySelectorAll('[data-imode]').forEach((btn) =>
    btn.addEventListener('click', () => {
      uiState.intelMode = btn.dataset.imode;
      app.render();
    })
  );

  container.querySelectorAll('[data-isub]').forEach((btn) =>
    btn.addEventListener('click', () => {
      uiState.intelSubTab = btn.dataset.isub;
      const mv = document.getElementById('main-view');
      if (mv) mv.scrollTop = 0;
      app.render();
    })
  );

  container.querySelector('#btn-intel-to-query')?.addEventListener('click', () => app.switchTab('query'));

  container.querySelector('#btn-toggle-orders')?.addEventListener('click', () => {
    uiState.ordersDrawerOpen = !uiState.ordersDrawerOpen;
    app.render();
  });

  const applyObservedOrders = () => {
    const readNum = (sel) => {
      const v = container.querySelector(sel)?.value?.trim();
      if (v === '' || v == null) return null;
      const n = Number(v);
      return Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;
    };
    const g1 = readNum('#obs-orders-g1');
    const g2 = readNum('#obs-orders-g2');
    const rawTot = readNum('#obs-orders-total');
    const groupCount = Math.max(1, (state.enemyList?.combatGroups || []).length);
    const canSumGroups = (g1 != null && g2 != null) || (groupCount <= 1 && g1 != null);
    const total = rawTot != null ? rawTot : canSumGroups ? (g1 || 0) + (g2 || 0) : null;
    const ltOrders = readNum('#obs-orders-lt');
    const tacAware = readNum('#obs-orders-ta');
    const impetuous = readNum('#obs-orders-imp');
    const irregular = readNum('#obs-orders-irr');

    state.enemyObservedOrders = {
      total,
      g1,
      g2,
      irregular,
      ltOrders,
      tacAware,
      impetuous,
      note: '',
    };
    uiState.ordersDrawerOpen = false;
    app.saveState();
    app.updateTopbar();
    const parts = [];
    if (total != null) parts.push(`${total}主令`);
    if (ltOrders != null) parts.push(`${ltOrders}尉官令`);
    if (tacAware != null) parts.push(`TA×${tacAware}`);
    if (impetuous != null) parts.push(`鲁莽×${impetuous}`);
    if (irregular != null) parts.push(`不规则×${irregular}`);
    app.toast(parts.length ? `已同步：${parts.join(' · ')}` : '已清空实测令数');
    app.render();
  };

  container.querySelector('#btn-apply-orders')?.addEventListener('click', applyObservedOrders);
  ['#obs-orders-g1', '#obs-orders-g2'].forEach((sel) => {
    container.querySelector(sel)?.addEventListener('input', () => {
      const g1v = container.querySelector('#obs-orders-g1')?.value?.trim();
      const g2v = container.querySelector('#obs-orders-g2')?.value?.trim();
      const totEl = container.querySelector('#obs-orders-total');
      if (totEl && (g1v !== '' || g2v !== '')) {
        totEl.value = String((Number(g1v) || 0) + (Number(g2v) || 0));
      }
    });
  });
  ['#obs-orders-total', '#obs-orders-g1', '#obs-orders-g2', '#obs-orders-lt', '#obs-orders-ta', '#obs-orders-imp', '#obs-orders-irr'].forEach((sel) => {
    container.querySelector(sel)?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') applyObservedOrders();
    });
  });
  container.querySelector('#btn-clear-orders')?.addEventListener('click', () => {
    state.enemyObservedOrders = {
      total: null,
      g1: null,
      g2: null,
      irregular: null,
      ltOrders: null,
      tacAware: null,
      impetuous: null,
      note: '',
    };
    app.saveState();
    app.updateTopbar();
    app.toast('已清空实测令数与特殊命令线索');
    app.render();
  });

  container.querySelector('#btn-ai-deep-read')?.addEventListener('click', () => {
    uiState.querySubTab = 'chat';
    uiState.pendingAutoPrompt =
      '请结合敌方明面单位的技能联动（如 NCO/烟雾/MSV/黑客）、各战斗组令数缺口、剩余 PTS/SWC 与分队暗棋池，用极简要点综合反推：①最坐实的尉官是谁及理由；②暗处缺口里最可能藏了哪几个单位组合；③开局最要防的 2-3 个阴间点。禁止宏观说教。';
    app.switchTab('query');
  });

  const bindInspectButtons = (root) => {
    root.querySelectorAll('[data-inspect-unit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const [uidStr, gidStr] = (btn.dataset.inspectUnit || '').split(':');
        const uid = Number(uidStr);
        const gid = gidStr !== '' && gidStr != null ? Number(gidStr) : null;
        if (Number.isFinite(uid)) {
          showUnitInspectPopover({
            app,
            factionData,
            targetList,
            budget: b,
            unitId: uid,
            groupId: gid,
            bucketKey: btn.dataset.inspectBucket || '',
            viewMode,
          });
        }
      });
    });
  };

  const bindPickerButtons = (root) => {
    bindInspectButtons(root);

    root.querySelectorAll('[data-add-fuzzy]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const [uidStr, scope] = btn.dataset.addFuzzy.split(':');
        const uid = Number(uidStr);
        const allUOpts = optsByUnitId.get(uid) || [];
        if (!allUOpts.length) return;
        const hidOpts = allUOpts.filter(isHiddenOpt);
        const targetOpts = scope === 'all' || !hidOpts.length ? allUOpts : hidOpts;
        const ptsMin = Math.min(...targetOpts.map((o) => o.pts));
        const ptsMax = Math.max(...targetOpts.map((o) => o.pts));
        const swcMin = Math.min(...targetOpts.map((o) => o.swc));
        const swcMax = Math.max(...targetOpts.map((o) => o.swc));
        const isFuzzy = targetOpts.length > 1;
        const offTableAtStart = targetOpts.every(
          (o) =>
            (o.flags?.combatJump && !isDeploymentPhaseCombatJump(o.flags, o.unitId)) ||
            o.flags?.parachutist ||
            (o.flags?.hiddenDeploy && !o.flags?.camo)
        );
        const rep = targetOpts[0];
        const ptsStrLocal = ptsMin === ptsMax ? `${ptsMin}` : `${ptsMin}~${ptsMax}`;
        const swcStrLocal = swcMin === swcMax ? `${swcMin}` : `${swcMin}~${swcMax}`;

        state.enemyRevealed = [
          ...(state.enemyRevealed || []),
          {
            id: `rev_${Date.now()}`,
            unitId: rep.unitId,
            unitName: rep.unitName,
            groupId: isFuzzy ? null : rep.groupId,
            optionId: isFuzzy ? null : rep.optionId,
            optionName: isFuzzy
              ? `模糊范围（${targetOpts.length}种配置）`
              : `${rep.optionName} (${(rep.weapons || []).slice(0, 2).join(', ')})`,
            isFuzzy,
            status: 'confirmed',
            pts: ptsMin,
            ptsMin,
            ptsMax,
            swc: swcMin,
            swcMin,
            swcMax,
            offTableAtStart,
            flags: rep.flags,
            note: isFuzzy ? '模糊登记' : '战中登记',
            timestamp: Date.now(),
          },
        ];
        app.saveState();
        app.toast(`已登记：${rep.unitName} (-${ptsStrLocal} PT / -${swcStrLocal} SWC)`);
        app.render();
      });
    });

    root.querySelectorAll('[data-add-reveal]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const [uid, gid, oid] = btn.dataset.addReveal.split(':').map(Number);
        const hit = allEnemyOpts.find((o) => o.unitId === uid && o.groupId === gid && o.optionId === oid);
        if (!hit) return;
        const offTableAtStart = Boolean(
          (hit.flags?.combatJump && !isDeploymentPhaseCombatJump(hit.flags, hit.unitId)) ||
            hit.flags?.parachutist ||
            (hit.flags?.hiddenDeploy && !hit.flags?.camo)
        );
        state.enemyRevealed = [
          ...(state.enemyRevealed || []),
          {
            id: `rev_${Date.now()}`,
            unitId: hit.unitId,
            unitName: hit.unitName,
            groupId: hit.groupId,
            optionId: hit.optionId,
            optionName: `${hit.optionName} (${(hit.weapons || []).slice(0, 2).join(', ')})`,
            isFuzzy: false,
            status: 'confirmed',
            pts: hit.pts,
            ptsMin: hit.pts,
            ptsMax: hit.pts,
            swc: hit.swc,
            swcMin: hit.swc,
            swcMax: hit.swc,
            offTableAtStart,
            flags: hit.flags,
            note: '战中精确记录',
            timestamp: Date.now(),
          },
        ];
        app.saveState();
        app.toast(`已精确登记：${hit.unitName} (-${hit.pts} PT / -${hit.swc} SWC)`);
        app.render();
      });
    });
  };

  bindPickerButtons(container);

  container.querySelector('#btn-verbal-reveal')?.addEventListener('click', () => {
    uiState.querySubTab = 'chat';
    uiState.chatDraft = '帮我登记对面有个 ';
    app.switchTab('query');
  });

  const revInput = container.querySelector('#reveal-search');
  const pickerListEl = container.querySelector('#reveal-picker-list');
  if (revInput && pickerListEl) {
    let isComposing = false;
    const refreshPickerOnly = async () => {
      uiState.revealSearch = revInput.value;
      pickerListEl.innerHTML = await buildRevealPickerHtml(revInput.value);
      bindPickerButtons(pickerListEl);
    };
    revInput.addEventListener('compositionstart', () => {
      isComposing = true;
    });
    revInput.addEventListener('compositionend', () => {
      isComposing = false;
      refreshPickerOnly();
    });
    revInput.addEventListener('input', () => {
      if (!isComposing) refreshPickerOnly();
    });
  }

  container.querySelectorAll('[data-refine-reveal]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const [idxStr, gidStr, oidStr] = btn.dataset.refineReveal.split(':');
      const idx = Number(idxStr);
      const gid = Number(gidStr);
      const oid = Number(oidStr);
      const existing = state.enemyRevealed?.[idx];
      if (!existing) return;
      const hit = allEnemyOpts.find((o) => o.unitId === existing.unitId && o.groupId === gid && o.optionId === oid);
      if (!hit) return;
      state.enemyRevealed[idx] = {
        ...existing,
        groupId: hit.groupId,
        optionId: hit.optionId,
        optionName: `${hit.optionName} (${(hit.weapons || []).slice(0, 2).join(', ')})`,
        isFuzzy: false,
        status: 'confirmed',
        pts: hit.pts,
        ptsMin: hit.pts,
        ptsMax: hit.pts,
        swc: hit.swc,
        swcMin: hit.swc,
        swcMax: hit.swc,
        offTableAtStart: Boolean(
          (hit.flags?.combatJump && !isDeploymentPhaseCombatJump(hit.flags, hit.unitId)) ||
            hit.flags?.parachutist ||
            (hit.flags?.hiddenDeploy && !hit.flags?.camo)
        ),
        flags: hit.flags,
        note: '已细化确认',
      };
      app.saveState();
      app.toast(`已细化确认：${hit.unitName} (${hit.pts} PT / ${hit.swc} SWC)`);
      app.render();
    });
  });

  container.querySelectorAll('[data-rm-reveal]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.rmReveal);
      state.enemyRevealed.splice(idx, 1);
      app.saveState();
      app.render();
    });
  });
}
