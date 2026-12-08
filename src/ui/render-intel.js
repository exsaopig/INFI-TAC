/**
 * Tab 2: Deterministic Intel Dashboard — Hidden Threat Radar, Lieutenant analysis
 * (with Open-Weapon elimination), Hidden Budget & Per-Group Order Gaps,
 * Live Mid-Game Reveal Tracker, and My-List Self-Audit.
 */

import { escapeHtml } from './markdown.js';
import { getFactionData, flattenFactionOptions } from '../data/db.js';
import { getOptionAvaRemaining, isDeploymentPhaseCombatJump } from '../engine/match-state.js';
import { analyzeLieutenants } from '../engine/lt-analyzer.js';
import { buildFactionTacticalIndex, searchFactionUnits } from '../harness/tools.js';

function formatBilingualName(unitName, zhLabel) {
  if (zhLabel && !unitName.includes(zhLabel)) {
    return `${zhLabel} · ${unitName}`;
  }
  return unitName;
}

function renderRadarBucket(title, badgeCls, items, bucketKey) {
  if (!items || !items.length) return '';
  const renderRow = (u) => {
    const gidAttr = u.groupId != null ? String(u.groupId) : '';
    return `• <button type="button" class="unit-inspect-link" data-inspect-unit="${u.unitId}:${gidAttr}" data-inspect-bucket="${escapeHtml(bucketKey)}">${escapeHtml(u.unitName)}<span class="unit-inspect-hint"> ▾</span></button> <span class="muted">(${u.ptsRange}pt/${u.swcRange}swc · AVA余${u.avaRemaining} · S${u.s ?? '-'})</span> ${escapeHtml(u.tags.join(' / '))}`;
  };
  const headRows = items.slice(0, 6).map(renderRow).join('<br>');
  const extraRows =
    items.length > 6
      ? `<details style="margin-top:4px"><summary style="font-size:11px; color:var(--text-dim)">展开其余 ${items.length - 6} 类暗棋</summary><div style="margin-top:4px">${items.slice(6).map(renderRow).join('<br>')}</div></details>`
      : '';
  return `
    <div class="unit-item">
      <div class="row-between" style="margin-bottom:4px">
        <span class="pill ${badgeCls}">${escapeHtml(title)} (${items.length})</span>
      </div>
      <div style="font-size:12px; color:#cbd5e1; line-height:1.65">
        ${headRows}
        ${extraRows}
      </div>
    </div>
  `;
}

export async function renderIntelTab(container, app) {
  const { state, uiState } = app;
  const viewMode = uiState.intelMode || 'enemy'; // 'enemy' | 'self_audit'
  const targetList = viewMode === 'enemy' ? state.enemyList : state.myList;

  if (!targetList || !targetList.factionId) {
    container.innerHTML = `
      <div class="seg-bar">
        <button class="seg-btn ${viewMode === 'enemy' ? 'active' : ''}" data-imode="enemy">敌方暗表情报</button>
        <button class="seg-btn ${viewMode === 'self_audit' ? 'active' : ''}" data-imode="self_audit">己方尉官自检</button>
      </div>
      <div class="card" style="text-align:center; padding:28px 14px">
        <div style="font-size:15px; font-weight:700; margin-bottom:6px">
          ${viewMode === 'enemy' ? '尚未导入敌方暗表' : '尚未导入己方军表'}
        </div>
        <div class="muted" style="margin-bottom:14px">
          导入图片 PDF / 文字 PDF / Army Code 后，本页秒出开局必防暗棋、尉官排查与令数缺口。
        </div>
        <button class="btn btn-primary" id="btn-go-import">去导入军表</button>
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

  // Map unitId -> zhLabel from imported PDF for crisp bilingual display
  const zhByUnitId = new Map();
  for (const e of targetList.entries || []) {
    if (e.unitId != null && e.zhLabel && !zhByUnitId.has(e.unitId)) {
      zhByUnitId.set(e.unitId, e.zhLabel);
    }
  }

  const b = analysis.budget;
  const ptsStr = b.remainingPtsMin === b.remainingPtsMax ? `${b.remainingPtsMax}` : `${b.remainingPtsMin}~${b.remainingPtsMax}`;
  const swcStr = b.remainingSwcMin === b.remainingSwcMax ? `${b.remainingSwcMax}` : `${b.remainingSwcMin}~${b.remainingSwcMax}`;
  const groupGapStr = (b.groupGaps || [])
    .filter((g) => g.effectiveOrderTotal != null)
    .map((g) => `G${g.groupNo}:明${g.visibleCount}/令${g.effectiveOrderTotal}${g.gap > 0 ? `(藏${g.gap})` : ''}`)
    .join(' · ');

  const tierPill = (tier) => {
    if (tier === 'high') return '<span class="pill pill-red">高疑似</span>';
    if (tier === 'medium') return '<span class="pill pill-amber">中疑似</span>';
    return '<span class="pill pill-muted">低疑似</span>';
  };

  const visibleLtHtml = analysis.visibleCandidates.length
    ? analysis.visibleCandidates
        .map(
          (c) => `
        <div class="unit-item">
          <div class="row-between">
            <div class="unit-name">
              <button type="button" class="unit-inspect-link" data-inspect-unit="${c.unitId}:" data-inspect-bucket="visible_lt">${escapeHtml(formatBilingualName(c.unitName, zhByUnitId.get(c.unitId)))}<span class="unit-inspect-hint"> ▾</span></button>
              <span class="muted">×${c.countOnTable} · G${c.groupNos.join('/G')}</span>
            </div>
            ${tierPill(c.tier)}
          </div>
          <div class="unit-meta">${c.ptsRange} PTS · 最低 ${c.minSwc} SWC · ${escapeHtml(c.reasons.join('；'))}</div>
          <div class="unit-weapons">
            ${c.ltOptions
              .slice(0, 3)
              .map(
                (o) =>
                  `${escapeHtml(o.optionName)} (${o.pts}pt/${o.swc}swc${o.ltExtra ? ', ' + escapeHtml(o.ltExtra) : ''})`
              )
              .join(' | ')}
          </div>
        </div>
      `
        )
        .join('')
    : '<div class="alert alert-high">明面没有任何可选尉官单位 → <strong>尉官 100% 藏在暗处</strong>（迷彩标记 / 全息伪装 / 未亮出模型）！</div>';

  const hiddenLtHtml = analysis.hiddenCandidates.length
    ? analysis.hiddenCandidates
        .map(
          (h) => `
        <div class="unit-item">
          <div class="row-between">
            <div class="unit-name">
              <button type="button" class="unit-inspect-link" data-inspect-unit="${h.unitId}:" data-inspect-bucket="hidden_lt">${escapeHtml(h.unitName)}<span class="unit-inspect-hint"> ▾</span></button>
            </div>
            <span class="pill ${h.isStealthLt ? 'pill-amber' : 'pill-muted'}">${h.minPts}+ PTS / ${h.minSwc} SWC</span>
          </div>
          <div class="unit-meta">${escapeHtml(h.stealthTags.join(' · ') || '未亮出单位')}</div>
        </div>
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
        renderRadarBucket('🔴 隐藏部署 (HD 伏兵)', 'pill-red', radar.hiddenDeployment, 'hd'),
        renderRadarBucket('🟡 迷彩 / 渗透单位', 'pill-amber', radar.camoAndInfil, 'camo'),
        renderRadarBucket('🟠 布雷手 (Minelayer)', 'pill-amber', radar.minelayers, 'minelayer'),
        renderRadarBucket('🟣 诱饵 Decoy / 全息 Holo', 'pill-cyan', radar.decoysAndHolo, 'decoys'),
        renderRadarBucket('🔴 冒充刺客 (IMP)', 'pill-red', radar.impersonators, 'imp'),
        renderRadarBucket('📡 部署阶段空投桩 (T1产令)', 'pill-green', radar.deploymentPhaseDrops, 'deployment_drop'),
        renderRadarBucket('🔵 空降 / 伞兵 (AD)', 'pill-cyan', radar.airborne, 'airborne'),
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
      units = (await searchFactionUnits(factionData, cleanKw)).slice(0, 18);
    } else {
      // Show ALL hidden/stealth/airborne units of the enemy faction grouped by unit (never cut off Lei Gong!)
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
      units = [...seen.values()].sort((a, b) => a.unitName.localeCompare(b.unitName));
    }

    if (!units.length) {
      return '<div class="muted" style="padding:8px 2px">未搜到匹配单位。可直接点上方「💬 口头让 DeepSeek 登记」用中文绰号登记！</div>';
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
        const defPtsStr = pMin === pMax ? `${pMin}pt` : `${pMin}~${pMax}pt`;
        const defSwcStr = sMin === sMax ? `${sMin}swc` : `${sMin}~${sMax}swc`;
        const tagSet = new Set();
        for (const o of allUOpts) {
          if (o.flags?.combatJump) tagSet.add('Combat Jump');
          else if (o.flags?.parachutist) tagSet.add('Parachutist');
          if (o.flags?.hiddenDeploy) tagSet.add('HD');
          if (o.flags?.camo) tagSet.add('Camo');
          if (o.flags?.infiltration) tagSet.add('Infil');
          if (o.flags?.minelayer && o.flags?.mines?.length) tagSet.add('Minelayer');
          if (o.flags?.holomask) tagSet.add('HoloMask');
          if (o.flags?.holoprojector) tagSet.add('Holo');
          if (o.flags?.impersonation) tagSet.add(o.flags.impersonation);
        }
        const tagStr = [...tagSet].slice(0, 4).join(' / ');
        const showWideBtn = hidOpts.length > 0 && hidOpts.length < allUOpts.length && (allMin !== pMin || allMax !== pMax);

        return `
          <div class="unit-item">
            <div class="row-between" style="gap:6px">
              <div style="min-width:0">
                <div class="unit-name" style="font-size:12px">${escapeHtml(u.unitName)}</div>
                <div class="unit-meta">${tagStr ? `${escapeHtml(tagStr)} · ` : ''}<strong>${defPtsStr} / ${defSwcStr}</strong>${defOpts.length > 1 ? ` (${defOpts.length}种隐蔽/空降配置)` : ''}</div>
              </div>
              <button class="btn btn-sm btn-primary" data-add-fuzzy="${u.unitId}:hidden" style="white-space:nowrap">${defOpts.length > 1 ? '+ 模糊范围' : '+ 登记'}</button>
            </div>
            <details style="margin-top:4px">
              <summary style="font-size:11px; color:var(--text-dim)">展开全部 ${allUOpts.length} 种具体配置${showWideBtn ? `（全范围 ${allMin}~${allMax}pt）` : ''}</summary>
              <div style="margin-top:5px; padding-left:4px">
                ${
                  showWideBtn
                    ? `<div class="row-between" style="padding:3px 0; border-bottom:1px dashed rgba(148,163,184,0.2)">
                        <span style="font-size:11px; color:#fbbf24">全配置模糊占位（含非隐蔽/FTO：${allMin}~${allMax}pt）</span>
                        <button class="btn btn-sm" data-add-fuzzy="${u.unitId}:all">+ 全范围</button>
                      </div>`
                    : ''
                }
                ${allUOpts
                  .map(
                    (o) => `
                  <div class="row-between" style="padding:3px 0; gap:6px; border-bottom:1px solid rgba(148,163,184,0.08)">
                    <div style="font-size:11px; min-width:0; color:#cbd5e1">
                      <strong>${escapeHtml(o.optionName)}</strong> · ${o.pts}pt/${o.swc}swc
                      ${o.flags?.parachutist ? ' [伞降]' : o.flags?.combatJump ? ' [突降]' : ''}
                      ${o.flags?.minelayer ? ' [布雷]' : ''}${o.flags?.lt ? ' [Lt]' : ''}${o.flags?.coc ? ' [CoC]' : ''}
                      <div class="muted" style="font-size:10px">${escapeHtml((o.weapons || []).slice(0, 3).join(', '))}</div>
                    </div>
                    <button class="btn btn-sm" data-add-reveal="${o.unitId}:${o.groupId}:${o.optionId}" style="white-space:nowrap">+ 精确</button>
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
  const revealPickerHtml = viewMode === 'enemy' ? await buildRevealPickerHtml(revealSearch) : '';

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
                ? '<span class="pill pill-amber">疑似占位</span>'
                : r.isFuzzy
                  ? '<span class="pill pill-amber">模糊范围</span>'
                  : '<span class="pill pill-green">精确</span>';
            const unitOpts = r.isFuzzy ? optsByUnitId.get(r.unitId) || [] : [];
            return `
          <div class="unit-item">
            <div class="row-between" style="gap:6px">
              <div style="min-width:0">
                <div class="unit-name">${escapeHtml(r.unitName)} ${badge}</div>
                <div class="unit-meta">
                  <strong>${pStr} PTS / ${sStr} SWC</strong>
                  ${r.offTableAtStart ? ' · <span style="color:var(--cyan)">首回合天上/桌下</span>' : ''}
                  ${r.optionName ? ` · ${escapeHtml(r.optionName)}` : ''}
                  ${r.note ? ` · ${escapeHtml(r.note)}` : ''}
                </div>
              </div>
              <button class="btn btn-sm btn-danger" data-rm-reveal="${idx}">撤销</button>
            </div>
            ${
              r.isFuzzy && unitOpts.length
                ? `<details style="margin-top:4px">
                    <summary style="font-size:11px; color:var(--cyan)">确认武器后点此细化为精确配置 (${unitOpts.length})</summary>
                    <div style="margin-top:4px">
                      ${unitOpts
                        .map(
                          (o) => `
                        <div class="row-between" style="padding:3px 0; gap:6px">
                          <span style="font-size:11px; color:#cbd5e1">${escapeHtml(o.optionName)} (${o.pts}pt/${o.swc}swc) · ${escapeHtml((o.weapons || []).slice(0, 3).join(', '))}</span>
                          <button class="btn btn-sm btn-primary" data-refine-reveal="${idx}:${o.groupId}:${o.optionId}">确认</button>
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
      : '<div class="muted">翻开迷彩 / 空降落地 / 想先模糊占位算分时，可在下方搜中英文一键登记，或直接去「快问」口头告诉 DeepSeek。</div>';

  container.innerHTML = `
    <div class="seg-bar">
      <button class="seg-btn ${viewMode === 'enemy' ? 'active' : ''}" data-imode="enemy">敌方暗表情报</button>
      <button class="seg-btn ${viewMode === 'self_audit' ? 'active' : ''}" data-imode="self_audit">己方尉官自检</button>
    </div>

    ${
      viewMode === 'self_audit'
        ? '<div class="alert alert-info"><strong>对手视角模拟</strong>：已自动隐藏你表里的尉官标签，展示对手只看你的暗表时能推理出什么。</div>'
        : ''
    }

    <div class="grid-3" style="margin-bottom:6px">
      <div class="metric-box">
        <div class="metric-val ${b.remainingPtsMax >= 25 ? 'warn' : ''}">${ptsStr}</div>
        <div class="metric-lbl">剩余隐藏 PTS</div>
      </div>
      <div class="metric-box">
        <div class="metric-val">${swcStr}</div>
        <div class="metric-lbl">剩余 SWC</div>
      </div>
      <div class="metric-box">
        <div class="metric-val ${b.orderGapTotal > 0 ? 'danger' : ''}">${b.turnObservationMode === 'going_first_blind' && b.orderGapSource === 'none' ? '未看令' : b.orderGapTotal}</div>
        <div class="metric-lbl">${b.turnObservationMode === 'going_first_blind' && b.orderGapSource === 'none' ? '先手盲态(T1未看令池)' : '令数隐藏缺口'}</div>
      </div>
    </div>
    <div class="muted" style="margin-bottom:10px; padding-left:2px">
      可见已用估算：<strong>${b.visiblePtsMin === b.visiblePtsMax ? b.visiblePtsMin : `${b.visiblePtsMin}~${b.visiblePtsMax}`}</strong> / ${b.maxPoints} PTS · SWC ${b.visibleSwcMin === b.visibleSwcMax ? b.visibleSwcMin : `${b.visibleSwcMin}~${b.visibleSwcMax}`} / ${b.maxSwc} · 明面 ${b.visibleCount} 人（ITS15人余 <strong>${b.itsSlotsRemaining}</strong> 坑）
      ${b.visibleTacAwareCount ? `· 明面含战术意识 +${b.visibleTacAwareCount} 令` : ''}
      ${b.holomaskPtsSlackMax > 0 ? `<br>🎭 本分队含 HoloMask：若低价伪装高价明面壳，暗处隐藏分弹性上限可达 <strong>${b.holomaskAdjustedPtsMax} PTS</strong>` : ''}
      ${groupGapStr ? `<br>${escapeHtml(groupGapStr)}` : ''}
      ${b.visiblePtsMin > b.maxPoints ? `<br><span style="color:var(--red)">⚠️ 明面估算分超过 ${b.maxPoints} 上限，请回「导表」检查是否有重复条目或改高总分上限。</span>` : ''}
    </div>

    ${
      viewMode === 'enemy'
        ? (() => {
            const hasAnyOrder =
              obsOrders?.total != null ||
              obsOrders?.g1 != null ||
              obsOrders?.g2 != null ||
              obsOrders?.ltOrders != null ||
              obsOrders?.tacAware != null ||
              obsOrders?.impetuous != null ||
              obsOrders?.irregular != null;
            const specialPills = [];
            if (obsOrders?.ltOrders != null) specialPills.push(`<span class="pill pill-red">👑 尉官令 ×${obsOrders.ltOrders}</span>`);
            if (obsOrders?.tacAware != null) specialPills.push(`<span class="pill pill-cyan">⚡ TA战术意识 ×${obsOrders.tacAware}</span>`);
            if (obsOrders?.impetuous != null) specialPills.push(`<span class="pill pill-amber">🔥 鲁莽 ×${obsOrders.impetuous}</span>`);
            if (obsOrders?.irregular != null) specialPills.push(`<span class="pill pill-amber">🔸 不规则 ×${obsOrders.irregular}</span>`);
            const insightsHtml = (b.specialOrderInsights || [])
              .map(
                (i) =>
                  `<div class="alert alert-${i.level === 'high' ? 'high' : i.level === 'warn' ? 'warn' : 'info'}" style="margin-top:6px; padding:7px 9px; font-size:11px"><strong>${escapeHtml(i.title)}</strong><br>${escapeHtml(i.detail)}</div>`
              )
              .join('');

            return `<div class="card card-tight" style="margin-bottom:10px">
              <div class="row-between" style="margin-bottom:4px">
                <span style="font-size:12px; font-weight:700; color:#e2e8f0">🎲 对手桌面令数 <span class="pill pill-cyan" style="margin-left:4px">只统计主命令</span></span>
                ${
                  hasAnyOrder
                    ? '<button class="btn btn-sm" id="btn-clear-orders" style="padding:2px 8px; font-size:11px">清空</button>'
                    : '<span class="pill pill-muted">选填</span>'
                }
              </div>
              <div class="muted" style="font-size:11px; margin-bottom:6px">
                只算<strong>常规 + 不规则主令</strong>（不含尉官令 / TA / 鲁莽）；特殊命令可点下方展开或直接口头说给 DeepSeek。
              </div>
              <div class="row" style="gap:6px; align-items:center">
                <div style="flex:1">
                  <div class="muted" style="font-size:10px; margin-bottom:2px">总主令</div>
                  <input id="obs-orders-total" class="input" type="number" inputmode="numeric" min="0" max="20" placeholder="如 11" value="${obsOrders?.total != null ? escapeHtml(String(obsOrders.total)) : ''}" style="padding:6px 8px; font-size:13px" />
                </div>
                <div style="flex:1">
                  <div class="muted" style="font-size:10px; margin-bottom:2px">G1 一组</div>
                  <input id="obs-orders-g1" class="input" type="number" inputmode="numeric" min="0" max="10" placeholder="如 8" value="${obsOrders?.g1 != null ? escapeHtml(String(obsOrders.g1)) : ''}" style="padding:6px 8px; font-size:13px" />
                </div>
                <div style="flex:1">
                  <div class="muted" style="font-size:10px; margin-bottom:2px">G2 二组</div>
                  <input id="obs-orders-g2" class="input" type="number" inputmode="numeric" min="0" max="10" placeholder="如 3" value="${obsOrders?.g2 != null ? escapeHtml(String(obsOrders.g2)) : ''}" style="padding:6px 8px; font-size:13px" />
                </div>
                <button class="btn btn-primary btn-sm" id="btn-apply-orders" style="margin-top:14px">同步</button>
              </div>
              ${specialPills.length ? `<div class="row-wrap" style="margin-top:6px; gap:5px">${specialPills.join('')}</div>` : ''}
              ${insightsHtml}
              <details style="margin-top:6px">
                <summary style="font-size:11px; color:var(--text-dim)">＋ 特殊命令线索（尉官令 / TA / 鲁莽 / 不规则，自动反推身份）</summary>
                <div class="row" style="gap:6px; margin-top:6px">
                  <div style="flex:1">
                    <div class="muted" style="font-size:10px; margin-bottom:2px">👑 尉官令</div>
                    <input id="obs-orders-lt" class="input" type="number" inputmode="numeric" min="0" max="4" placeholder="1或2" value="${obsOrders?.ltOrders != null ? escapeHtml(String(obsOrders.ltOrders)) : ''}" style="padding:5px 6px; font-size:12px" />
                  </div>
                  <div style="flex:1">
                    <div class="muted" style="font-size:10px; margin-bottom:2px">⚡ TA令</div>
                    <input id="obs-orders-ta" class="input" type="number" inputmode="numeric" min="0" max="10" placeholder="明面${b.visibleTacAwareCount}" value="${obsOrders?.tacAware != null ? escapeHtml(String(obsOrders.tacAware)) : ''}" style="padding:5px 6px; font-size:12px" />
                  </div>
                  <div style="flex:1">
                    <div class="muted" style="font-size:10px; margin-bottom:2px">🔥 鲁莽</div>
                    <input id="obs-orders-imp" class="input" type="number" inputmode="numeric" min="0" max="10" placeholder="明面${b.visibleImpetuousCount}" value="${obsOrders?.impetuous != null ? escapeHtml(String(obsOrders.impetuous)) : ''}" style="padding:5px 6px; font-size:12px" />
                  </div>
                  <div style="flex:1">
                    <div class="muted" style="font-size:10px; margin-bottom:2px">🔸 不规则</div>
                    <input id="obs-orders-irr" class="input" type="number" inputmode="numeric" min="0" max="15" placeholder="明面${b.visibleIrregularCount}" value="${obsOrders?.irregular != null ? escapeHtml(String(obsOrders.irregular)) : ''}" style="padding:5px 6px; font-size:12px" />
                  </div>
                </div>
              </details>
            </div>`;
          })()
        : ''
    }

    <div class="card">
      <div class="card-title">
        <span>🎯 尉官排查 · ${escapeHtml(factionData.name)}</span>
        <button class="btn btn-sm btn-primary" id="btn-intel-to-query">💬 去快问</button>
      </div>
      ${
        analysis.explicitLt
          ? `<div class="alert alert-warn">明表已标明尉官：<strong>${escapeHtml(analysis.explicitLt.unitName)}</strong> (${analysis.explicitLt.pts} PTS / ${analysis.explicitLt.swc} SWC)</div>`
          : ''
      }
      <div class="section-label" style="margin-top:2px">明面候选单位</div>
      ${visibleLtHtml}
      ${
        analysis.eliminatedByWeapon?.length
          ? `<details style="margin-top:6px">
              <summary>已按公开武器/专职排除的假尉官 (${analysis.eliminatedByWeapon.length})</summary>
              <div class="muted" style="margin-top:4px">
                ${analysis.eliminatedByWeapon
                  .map(
                    (x) =>
                      `• ${escapeHtml(x.unitName)}（明面: ${escapeHtml(x.visibleWeapons.join(', '))} ≠ 尉官武器: ${escapeHtml(x.ltWeapons.join(', '))}）`
                  )
                  .join('<br>')}
              </div>
            </details>`
          : ''
      }
      <details ${analysis.visibleCandidates.length === 0 ? 'open' : ''} style="margin-top:8px">
        <summary>暗面 / 迷彩 / 全息尉官候选 (${analysis.hiddenCandidates.length})</summary>
        <div style="margin-top:6px">${hiddenLtHtml}</div>
      </details>
    </div>

    ${
      radar && radarBucketsHtml
        ? `<div class="card">
            <div class="card-title">
              <span>⚡ 开局必防暗棋速览（剩余预算内）</span>
              <span class="pill pill-amber">${escapeHtml(factionData.name)}</span>
            </div>
            <div class="muted" style="margin-bottom:6px">根据当前剩余预算与 AVA，对手暗处最可能藏这些阴间单位（<strong>点击任意名字弹气泡速查全部理论可选配置</strong>）：</div>
            ${
              app.settings?.apiKey?.trim()
                ? '<button class="btn btn-primary btn-sm btn-block" id="btn-ai-deep-read" style="margin-bottom:8px">🤖 让 AI 综合分析敌方整套暗表</button>'
                : ''
            }
            ${radarBucketsHtml}
            ${
              radar.excludedVisibleMinelayers?.length
                ? `<div class="muted" style="margin-top:6px; font-size:11px">✅ 已按明面武器排除非布雷手：${escapeHtml(radar.excludedVisibleMinelayers.join('；'))}</div>`
                : ''
            }
          </div>`
        : ''
    }

    <div class="card">
      <div class="card-title"><span>⚠️ 指挥链 (CoC) 与欺骗预警</span></div>
      ${alertsHtml}
      ${
        analysis.eliminatedCocByWeapon?.length
          ? `<details style="margin-top:6px">
              <summary>已按公开武器排除 CoC 的模型 (${analysis.eliminatedCocByWeapon.length})</summary>
              <div class="muted" style="margin-top:4px">
                ${analysis.eliminatedCocByWeapon
                  .map(
                    (x) =>
                      `• ${escapeHtml(x.unitName)}（明面: ${escapeHtml(x.visibleWeapons.join(', '))} ≠ CoC武器: ${escapeHtml(x.cocWeapons.join(', '))}）`
                  )
                  .join('<br>')}
              </div>
            </details>`
          : ''
      }
    </div>

    ${
      viewMode === 'enemy'
        ? `<div class="card">
            <div class="card-title">
              <span>🔍 战中开牌 / 模糊占位登记（实时扣预算）</span>
              <span class="pill pill-cyan">已登记 ${state.enemyRevealed?.length || 0}</span>
            </div>
            ${revealedListHtml}
            <div style="margin-top:10px">
              <div class="row" style="gap:6px; margin-bottom:6px">
                <input id="reveal-search" class="input" style="flex:1" placeholder="中英文/无声调搜：雷公 / leigong / 虎兵 / 鬼狼 / 空降..." value="${escapeHtml(revealSearch)}" />
                <button class="btn btn-sm" id="btn-verbal-reveal" style="white-space:nowrap">💬 口头登记</button>
              </div>
              <div id="reveal-picker-list" style="max-height:280px; overflow-y:auto">
                ${revealPickerHtml}
              </div>
            </div>
          </div>`
        : ''
    }
  `;

  container.querySelectorAll('[data-imode]').forEach((btn) =>
    btn.addEventListener('click', () => {
      uiState.intelMode = btn.dataset.imode;
      app.render();
    })
  );

  container.querySelector('#btn-intel-to-query')?.addEventListener('click', () => app.switchTab('query'));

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

  const bindPickerButtons = (root) => {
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
        const ptsStr = ptsMin === ptsMax ? `${ptsMin}` : `${ptsMin}~${ptsMax}`;
        const swcStr = swcMin === swcMax ? `${swcMin}` : `${swcMin}~${swcMax}`;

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
        app.toast(`已登记：${rep.unitName} (-${ptsStr} PTS / -${swcStr} SWC)`);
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
        app.toast(`已精确登记：${hit.unitName} (-${hit.pts} PTS / -${hit.swc} SWC)`);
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
      app.toast(`已细化确认：${hit.unitName} (${hit.pts} PTS / ${hit.swc} SWC)`);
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

  // === Floating Dark-Piece / Unit Quick-Inspect Popover Bubble ===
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

  const openUnitInspectPopover = (unitId, groupId, bucketKey) => {
    document.getElementById('unit-inspect-popover')?.remove();
    let uOpts = optsByUnitId.get(unitId) || [];
    if (groupId != null && Number.isFinite(groupId)) {
      const gFiltered = uOpts.filter((o) => o.groupId === groupId);
      if (gFiltered.length) uOpts = gFiltered;
    }
    if (!uOpts.length) return;

    const rep = uOpts[0];
    const st = rep.stats || {};
    const bMeta = BUCKET_META[bucketKey] || null;
    const isVisibleMode = bucketKey === 'visible_lt';
    const avaRem = getOptionAvaRemaining(rep, b, true);
    const avaDisp = rep.ava != null && Number(rep.ava) >= 200 ? 'Total' : String(rep.ava ?? '-');
    const displayName =
      groupId != null && b.multiGroupUnitIds?.has?.(unitId) && rep.optionName && rep.optionName !== rep.unitName
        ? `${rep.unitName} · ${rep.optionName}`
        : rep.unitName;

    const alreadyOnTable = (targetList.entries || []).some(
      (e) => !e.isPeripheralCompanion && e.unitId === unitId
    );
    // Partition options into theoretically legal under remaining PTS/SWC vs over-budget
    // (Already-visible open-info Minelayer / Holoprojector / visible Lt are already paid for!)
    const isAffordable = (o) =>
      isVisibleMode ||
      (alreadyOnTable && (bucketKey === 'minelayer' || bucketKey === 'decoys')) ||
      (o.pts <= b.remainingPtsMax && o.swc <= b.remainingSwcMax + 0.01);

    const legalOpts = uOpts.filter(isAffordable);
    const overBudgetOpts = uOpts.filter((o) => !isAffordable(o));

    // Sort legal options: options matching the clicked dark-piece role first, then cheapest PTS/SWC
    legalOpts.sort((a, bOpt) => {
      const am = bMeta ? (bMeta.match(a) ? 0 : 1) : 0;
      const bm = bMeta ? (bMeta.match(bOpt) ? 0 : 1) : 0;
      return am - bm || a.pts - bOpt.pts || a.swc - bOpt.swc;
    });
    overBudgetOpts.sort((a, bOpt) => a.pts - bOpt.pts || a.swc - bOpt.swc);

    const formatOptBadges = (o) => {
      const f = o.flags || {};
      const pills = [];
      if (f.lt) pills.push(`<span class="pill pill-red">${f.ltExtra ? `Lt (${escapeHtml(f.ltExtra)})` : 'Lt 尉官'}</span>`);
      if (f.coc) pills.push('<span class="pill pill-red">CoC</span>');
      if (f.hiddenDeploy) pills.push('<span class="pill pill-red">HD 桌下</span>');
      if (f.camo) pills.push(`<span class="pill pill-amber">${f.camoOneUse ? 'Camo(1Use)' : 'Camo'}</span>`);
      if (f.seedEmbryo) pills.push('<span class="pill pill-amber">Hatching·S2标</span>');
      if (f.camo || f.seedEmbryo || f.hiddenDeploy) {
        if ((f.mimetism || 0) <= -6) pills.push('<span class="pill pill-cyan">Mim -6</span>');
        else if ((f.mimetism || 0) <= -3) pills.push('<span class="pill pill-cyan">Mim -3</span>');
        else pills.push('<span class="pill pill-green">无拟态(0)</span>');
      }
      if (f.minelayer) {
        const mc = f.minelayerCount || 1;
        const mlTxt = mc > 1 ? `Minelayer(${mc})` : 'Minelayer';
        pills.push(`<span class="pill pill-amber">${mlTxt}${f.mines?.length ? '·开局埋雷(-3)' : ''}</span>`);
      } else if ((o.weapons || []).some((w) => /\bmine\b|\bmines\b|cybermine/i.test(w))) {
        pills.push('<span class="pill pill-muted">仅持雷武器·不可开局埋</span>');
      }
      if (f.decoy > 0) pills.push(`<span class="pill pill-cyan">Decoy(${f.decoy})</span>`);
      if (f.holoprojector) pills.push('<span class="pill pill-cyan">Holo 3标</span>');
      if (f.holomask) pills.push('<span class="pill pill-cyan">HoloMask</span>');
      if (f.impersonation) pills.push(`<span class="pill pill-red">${escapeHtml(f.impersonation)}</span>`);
      if (f.combatJump) pills.push('<span class="pill pill-cyan">Combat Jump</span>');
      else if (f.parachutist) pills.push('<span class="pill pill-cyan">Parachutist</span>');
      if (f.superiorInfil) pills.push('<span class="pill pill-cyan">Sup. Infil</span>');
      else if (f.inferiorInfil) pills.push('<span class="pill pill-muted">Inf. Infil</span>');
      else if (f.infiltration) pills.push('<span class="pill pill-cyan">Infiltration</span>');
      if (f.fdInches > 0) pills.push(`<span class="pill pill-cyan">FD +${f.fdInches}"</span>`);
      if (f.tacticalAwareness) pills.push('<span class="pill pill-green">TA +1令</span>');
      if (f.irregular) pills.push('<span class="pill pill-amber">Irregular</span>');
      if (f.impetuous) pills.push('<span class="pill pill-amber">Impetuous</span>');
      if (f.hacker) pills.push('<span class="pill pill-cyan">Hacker</span>');
      else if (f.specialist) pills.push('<span class="pill pill-green">专家</span>');
      return pills.join('');
    };

    const renderOptCard = (o, { isOver = false } = {}) => {
      const roleMatch = Boolean(bMeta && bMeta.match(o));
      const extraSkills = [...(o.optionSkills || []), ...(o.equip || []).filter((eq) => !(rep.baseEquip || []).includes(eq))];
      return `
        <div class="popover-opt-card ${isOver ? 'opt-over' : roleMatch ? 'opt-highlight' : ''}">
          <div class="row-between" style="gap:6px; align-items:flex-start">
            <div style="min-width:0">
              <div style="font-size:12.5px; font-weight:700; color:#f8fafc">
                ${escapeHtml(o.optionName)}
                ${!isOver && roleMatch && bMeta ? `<span class="pill pill-cyan" style="margin-left:4px; font-size:10px; padding:1px 6px">${escapeHtml(bMeta.label)}</span>` : ''}
              </div>
              <div style="font-size:11.5px; color:#cbd5e1; margin-top:3px">
                <strong>武器：</strong>${escapeHtml((o.weapons || []).join('、') || '无')}
              </div>
              ${
                extraSkills.length
                  ? `<div style="font-size:11px; color:#94a3b8; margin-top:2px"><strong>配置技能/装备：</strong>${escapeHtml(extraSkills.join(' · '))}</div>`
                  : ''
              }
            </div>
            <div style="display:flex; flex-direction:column; align-items:flex-end; gap:5px; flex-shrink:0">
              <span class="pill ${isOver ? 'pill-muted' : 'pill-amber'}">${o.pts} PT / ${o.swc} SWC</span>
              ${
                viewMode === 'enemy' && !isVisibleMode
                  ? `<button type="button" class="btn btn-sm btn-primary" data-pop-reveal="${o.unitId}:${o.groupId}:${o.optionId}" style="padding:2px 8px; font-size:11px">+ 登记翻开</button>`
                  : ''
              }
            </div>
          </div>
          <div class="row-wrap" style="margin-top:5px; gap:4px">${formatOptBadges(o)}</div>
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
      ['S', rep.flags?.seedEmbryo ? '0(标S2)' : (st.s ?? '-')],
    ];

    const backdrop = document.createElement('div');
    backdrop.id = 'unit-inspect-popover';
    backdrop.className = 'unit-popover-backdrop';
    backdrop.innerHTML = `
      <div class="unit-popover-sheet" role="dialog" aria-modal="true" aria-label="${escapeHtml(displayName)}">
        <div class="unit-popover-head">
          <div class="row-between" style="align-items:flex-start">
            <div style="min-width:0">
              <div style="font-size:14.5px; font-weight:800; color:#f8fafc">${escapeHtml(displayName)}</div>
              <div class="muted" style="font-size:11.5px; margin-top:2px">
                ${escapeHtml(rep.type || '')} · AVA ${escapeHtml(avaDisp)}（当前余 ${avaRem}）
                ${!isVisibleMode ? ` · 剩余预算上限 <strong>${b.remainingPtsMax} PTS / ${b.remainingSwcMax} SWC</strong>` : ''}
              </div>
            </div>
            <button type="button" class="btn btn-sm" id="btn-close-unit-pop" style="padding:3px 9px; font-size:13px">✕</button>
          </div>
          <div class="stat-grid">
            ${statPairs.map(([k, v]) => `<div class="stat-cell"><div class="stat-k">${k}</div><div class="stat-v">${escapeHtml(String(v))}</div></div>`).join('')}
          </div>
          ${
            rep.baseSkills?.length || rep.baseEquip?.length
              ? `<div class="muted" style="font-size:11px; margin-top:7px; line-height:1.45">
                  ${rep.baseSkills?.length ? `<strong>基础技能：</strong>${escapeHtml(rep.baseSkills.join(' · '))}` : ''}
                  ${rep.baseSkills?.length && rep.baseEquip?.length ? '<br>' : ''}
                  ${rep.baseEquip?.length ? `<strong>基础装备：</strong>${escapeHtml(rep.baseEquip.join(' · '))}` : ''}
                </div>`
              : ''
          }
        </div>
        <div class="unit-popover-body">
          <div class="section-label" style="margin-top:0">
            ${
              isVisibleMode
                ? `全部官方配置 (${legalOpts.length})`
                : `✅ 当前剩余预算内理论可选配置 (${legalOpts.length} / ${uOpts.length})`
            }
          </div>
          ${
            legalOpts.length
              ? legalOpts.map((o) => renderOptCard(o, { isOver: false })).join('')
              : `<div class="alert alert-warn">在当前估算剩余预算（≤${b.remainingPtsMax} PTS / ≤${b.remainingSwcMax} SWC）下无可选配置；如已翻开或明面分估算偏高，可展开下方超预算档查看。</div>`
          }
          ${
            overBudgetOpts.length
              ? `<details style="margin-top:8px">
                  <summary style="font-size:11.5px; color:var(--text-dim)">超出当前估算剩余预算 / SWC 的配置 (${overBudgetOpts.length})</summary>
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
            note: '暗棋气泡速查登记',
            timestamp: Date.now(),
          },
        ];
        closePop();
        app.saveState();
        app.toast(`已精确登记：${hit.unitName} (-${hit.pts} PTS / -${hit.swc} SWC)`);
        app.render();
      });
    });

    document.body.appendChild(backdrop);
  };

  container.querySelectorAll('[data-inspect-unit]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const [uidStr, gidStr] = (btn.dataset.inspectUnit || '').split(':');
      const uid = Number(uidStr);
      const gid = gidStr !== '' && gidStr != null ? Number(gidStr) : null;
      if (Number.isFinite(uid)) {
        openUnitInspectPopover(uid, gid, btn.dataset.inspectBucket || '');
      }
    });
  });
}
