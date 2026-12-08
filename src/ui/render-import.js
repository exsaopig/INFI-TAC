/**
 * Tab 1: Streamlined Mobile Import Flow (PDF / Image PDF OCR / Screenshot /
 * Army Code / Colloquial Text) with automatic DeepSeek semantic option alignment
 * across all 46 playable factions and bilingual unit display.
 */

import { escapeHtml, splitBilingualUnitName } from './markdown.js';
import { extractTextFromPdfFile, imageBlobToDataUrl } from '../parsers/pdf-extract.js';
import { parseArmyListInput } from '../parsers/list-parser.js';
import { semanticAlignParsedList } from '../parsers/semantic-aligner.js';
import { importImagesWithDeepSeek, importPdfWithDeepSeek } from '../parsers/vision-importer.js';
import { callDeepSeekChat, DEFAULT_DEEPSEEK_MODEL } from '../harness/deepseek-client.js';

const DEMO_ENEMY_COURTESY_O12 = `Shenzhen 1130 · 敌方暗表样例
O-12
300 PTS

战斗群 1
REGULAR 8 · IRREGULAR 1 · IMPETUOUS 1

埃普西隆部队 / 中型步兵
MOV CC BS PH WIP ARM BTS VITA S
4-4 16 13 11 13 3 3 1 2
射击: 多用途狙击步枪, 纳米脉冲器
技能: 拟态 (-3) · 免疫 (冲击) · 强化攀爬
装备: 多光谱目镜2级

IOANN BANN, 瓦兰吉巨犬战士 / 战士团
MOV CC BS PH WIP ARM BTS VITA S
6-4 22 11 14 13 2 3 3 2
射击: 碎链步枪, 病毒战术弓, 烟雾手雷

宁录脏活分遣队 / 中型步兵
MOV CC BS PH WIP ARM BTS VITA S
6-2 16 13 11 13 2 6 1 2
宁录脏活分遣队 FTO
射击: 穿甲神射手步枪, 电磁卡宾枪
装备: 多光谱目镜2级

天狼星战斗组 / 轻步兵
MOV CC BS PH WIP ARM BTS VITA S
4-4 14 12 10 13 2 0 1 2
射击: 登舰霰弹枪, 闪光脉冲, 爆破装置
技能: 深入部署 (+8") · 拟态 (-3) · 前线观测员

天狼星机器人 / 遥控机
MOV CC BS PH WIP ARM BTS STR S
6-4 8 8 10 13 0 3 1 3
技能: 附属 (Synchronized) · 勇气 · 深入部署 (+8")

巡路机器人, 高速公路巡逻队 / 遥控机
MOV CC BS PH WIP ARM BTS STR S
8-4 10 11 11 12 2 3 1 3
射击: 红怒机枪

黑衣特工, 执法行为调查部 (PSID) / 轻步兵
MOV CC BS PH WIP ARM BTS VITA S
4-4 17 12 10 13 1 3 1 2
射击: 重型镇爆枪
装备: 生体识别目镜

鸦眼官员 / 轻步兵
MOV CC BS PH WIP ARM BTS VITA S
4-4 15 11 10 13 1 3 1 2
射击: 冲锋枪, 电磁喷射枪, 闪光脉冲
技能: 免疫 (冲击) · 前线观测员
装备: 关闭器

瓦兰吉卫队 / 战士团
MOV CC BS PH WIP ARM BTS VITA S
4-4 23 10 14 13 2 0 1 2
射击: 冲锋枪, 碎链步枪, 烟雾手雷

战斗群 2
REGULAR 5 · IRREGULAR 1

匪帮克星, 重案调查组 / 散兵
MOV CC BS PH WIP ARM BTS VITA S
4-4 15 12 10 13 1 3 1 2
射击: 冲锋枪, 狂怒捕手
技能: 拟态 (-3) · 渗透 · 黑客 · 杀手黑客装置
装备: 多光谱目镜1级

赛博幽灵, 量子介入部队 / 轻步兵
MOV CC BS PH WIP ARM BTS VITA S
4-4 14 11 10 14 1 6 1 2
射击: 复合步枪, 投射器
装备: 升级黑客装置

警员遥控机 / 遥控机
MOV CC BS PH WIP ARM BTS STR S
4-4 13 11 10 13 2 3 1 4
装备: 进化者黑客装置 · 辎重

战地记者 / 轻步兵
MOV CC BS PH WIP ARM BTS VITA S
4-4 11 9 11 13 0 0 1 2
射击: 闪光脉冲
装备: 全视野目镜`;

function matchBadge(entry) {
  if (entry.matchMethod === 'army_code') return '<span class="tag tag-green">军表码</span>';
  if (entry.matchMethod === 'stat_plus_ai') return '<span class="tag tag-green">AI精校</span>';
  if (entry.matchMethod === 'deepseek_vision') return '<span class="tag tag-cyan">识图精校</span>';
  if (entry.matchMethod === 'deepseek_semantic') return '<span class="tag tag-cyan">AI精校</span>';
  if (entry.matchMethod === 'stat_fingerprint' || entry.matchMethod === 'stat_near') {
    return '<span class="tag tag-green">属性对齐</span>';
  }
  if (entry.matchMethod === 'peripheral_fingerprint') {
    return '<span class="tag">附属模型</span>';
  }
  if (entry.matched) return '<span class="tag tag-cyan">名称对齐</span>';
  return '<span class="tag tag-amber">待确认</span>';
}

export function renderImportTab(container, app) {
  const { meta, its18, state, uiState, settings } = app;
  const side = uiState.importSide || 'enemy';
  const currentList = side === 'enemy' ? state.enemyList : state.myList;
  const draftText = side === 'enemy' ? uiState.enemyDraft : uiState.myDraft;
  const hasNativeOcr = typeof window !== 'undefined' && Boolean(window.AndroidOcr?.isAvailable?.());
  const hasApiKey = Boolean(settings.apiKey?.trim());

  const factionOpts = (meta?.factions || [])
    .map((f) => {
      const zh = f.zhAliases?.length ? ` (${f.zhAliases[0]})` : '';
      const selected = Number(uiState.overrideFactionId) === f.id ? 'selected' : '';
      return `<option value="${f.id}" ${selected}>${escapeHtml(f.name)}${escapeHtml(zh)}${f.isLegacy ? ' [Legacy]' : ''}</option>`;
    })
    .join('');

  const missionOpts = (its18?.missions || [])
    .map((m) => {
      const selected = state.missionName === m.name ? 'selected' : '';
      return `<option value="${escapeHtml(m.name)}" ${selected}>${escapeHtml(m.zhName)} · ${escapeHtml(m.name)}${m.isNew ? ' 🆕' : ''}</option>`;
    })
    .join('');

  const visibleEntries = (currentList?.entries || []).filter((e) => !e.isPeripheralCompanion);
  const matchedCount = visibleEntries.filter((e) => e.matched).length;
  const needAiRefineCount = visibleEntries.filter((e) => !e.matched || e.optionAmbiguous).length;

  const renderUnitRow = (e, idx) => {
    const flags = [];
    if (e.isRevealedLt) flags.push('<span class="tag tag-red">明面尉官</span>');
    if (e.flags?.camo) flags.push('<span class="tag tag-amber">Camo</span>');
    if (e.flags?.fdInches) flags.push(`<span class="tag tag-cyan">FD+${e.flags.fdInches}"</span>`);
    if (e.flags?.infiltration) flags.push('<span class="tag tag-cyan">渗透</span>');
    if (e.flags?.minelayer) flags.push('<span class="tag tag-amber">布雷手</span>');
    if (e.flags?.hiddenDeploy) flags.push('<span class="tag tag-red">HD</span>');
    if (e.flags?.combatJump || e.flags?.parachutist) flags.push('<span class="tag tag-amber">空降</span>');
    if (e.flags?.msv) flags.push(`<span class="tag tag-green">MSV${e.flags.msv}</span>`);
    if (e.flags?.nco) flags.push('<span class="tag tag-cyan">NCO</span>');

    const { primary, secondary } = splitBilingualUnitName(e.unitName, e.zhLabel);

    return `
      <div class="unit-item">
        <div class="row-between" style="align-items:flex-start">
          <div style="min-width:0; flex:1">
            <div class="unit-name">${escapeHtml(primary)}</div>
            ${secondary ? `<div class="unit-subname">${escapeHtml(secondary)}</div>` : ''}
          </div>
          <div class="row" style="gap:5px; flex-shrink:0">
            ${matchBadge(e)}
            <button class="btn btn-xs btn-ghost" data-del-entry="${idx}" title="删除此条" aria-label="删除此条">✕</button>
          </div>
        </div>
        <div class="unit-meta">
          ${
            e.isPeripheralCompanion
              ? '<span style="color:var(--text-dim)">附属同步模型 · 0 PT</span>'
              : `<strong style="color:var(--text-strong)">${e.pts} PT · ${e.swc} SWC</strong>`
          }${e.stats?.s != null ? ` · S${e.stats.s}` : ''}
        </div>
        ${
          e.weapons?.length
            ? `<div class="unit-weapons">${escapeHtml(e.weapons.slice(0, 4).join(' · '))}</div>`
            : ''
        }
        ${flags.length ? `<div class="tag-row">${flags.join('')}</div>` : ''}
      </div>
    `;
  };

  let entriesHtml = '';
  if (currentList?.entries?.length) {
    const groupsMap = new Map();
    currentList.entries.forEach((e, idx) => {
      const gno = e.groupNo || 1;
      if (!groupsMap.has(gno)) groupsMap.set(gno, []);
      groupsMap.get(gno).push({ entry: e, idx });
    });
    const cgByNo = new Map((currentList.combatGroups || []).map((g) => [g.groupNo, g]));
    const sortedGroupNos = [...groupsMap.keys()].sort((a, b) => a - b);

    entriesHtml = sortedGroupNos
      .map((gno) => {
        const items = groupsMap.get(gno);
        const cg = cgByNo.get(gno);
        const visCnt = cg?.visibleCount ?? items.filter((x) => !x.entry.isPeripheralCompanion).length;
        const ordTot = cg?.declaredOrderTotal;
        const gap = ordTot != null ? Math.max(0, ordTot - visCnt) : 0;
        const groupStat =
          ordTot != null
            ? `明面 ${visCnt} / 令 ${ordTot}${gap > 0 ? ` · 藏 ${gap}` : ''}`
            : `可见 ${visCnt} 人`;
        return `
          <div class="group-divider">
            <span>战斗群 ${gno}</span>
            <span class="${gap > 0 ? 'pill pill-amber' : 'pill pill-muted'}">${escapeHtml(groupStat)}</span>
          </div>
          <div>${items.map((x) => renderUnitRow(x.entry, x.idx)).join('')}</div>
        `;
      })
      .join('');
  }

  container.innerHTML = `
    ${
      !hasApiKey
        ? `<div class="guide-banner">
            <div style="min-width:0; flex:1">
              <div style="font-weight:800; color:var(--text-strong)">尚未接入 DeepSeek</div>
              <div class="guide-banner-sub">离线排雷、尉官排查与暗表算账立即可用</div>
            </div>
            <div class="row" style="gap:6px; flex-shrink:0">
              <button id="btn-banner-api" type="button" class="btn btn-sm btn-primary">连 API</button>
              <button id="btn-banner-usage" type="button" class="btn btn-sm">指南</button>
            </div>
          </div>`
        : ''
    }
    <div class="seg-bar">
      <button class="seg-btn ${side === 'enemy' ? 'active' : ''}" data-side="enemy">
        敌方暗表${state.enemyList ? ` · ${escapeHtml(state.enemyList.factionName)}` : ''}
      </button>
      <button class="seg-btn ${side === 'my' ? 'active' : ''}" data-side="my">
        己方军表${state.myList ? ` · ${escapeHtml(state.myList.factionName)}` : ''}
      </button>
    </div>

    <div class="card card-tight">
      <div class="card-title" style="margin-bottom:8px">
        <span>${currentList ? `换表 / 重新导入${side === 'enemy' ? '敌方' : '己方'}` : `导入${side === 'enemy' ? '敌方暗表 / 明表' : '己方军表'}`}</span>
        <div class="row" style="gap:6px">
          ${side === 'enemy' && state.enemyList ? '<button id="btn-next-round" class="btn btn-sm" title="清空敌方暗表与对话，保留己方军表">下一轮</button>' : ''}
          ${side === 'enemy' && !state.enemyList ? '<button id="btn-load-demo" class="btn btn-sm btn-tinted">载入 O-12 样例</button>' : ''}
        </div>
      </div>

      <label id="pdf-dropzone" class="pdf-drop ${currentList ? 'pdf-drop-compact' : ''}" for="pdf-file-input">
        <div class="pdf-drop-title">
          ${
            hasApiKey
              ? '点此导入 PDF / 微信截图（DeepSeek 识图精校）'
              : '点此导入 PDF / 截图（离线解析 · 连 Key 可识图）'
          }
        </div>
        <div class="pdf-drop-sub" id="pdf-drop-status">
          ${
            uiState.ocrStatus
              ? `⏳ ${escapeHtml(uiState.ocrStatus)}`
              : hasApiKey
                ? '支持图片 PDF、官方 PDF 与多张截图，自动对齐 N5.3 全 46 阵营官库'
                : '支持官方文字 PDF；前往「设置」填入 DeepSeek Key 可直接识图精校'
          }
        </div>
        <input id="pdf-file-input" type="file" accept=".pdf,application/pdf,image/*,.txt" multiple class="hidden" />
      </label>

      <details id="import-manual-drawer" ${!currentList ? 'open' : ''}>
        <summary>${currentList ? '展开：粘贴 Army Code / 手打文本 / 改阵营与任务' : '粘贴 Army Code / 手打口语军表 / 选择任务与阵营'}</summary>
        <div style="margin-top:10px">
          <div class="grid-2" style="margin-bottom:8px">
            <div>
              <div class="section-label" style="margin-top:0">阵营 / 分队（自动识别）</div>
              <select id="faction-override" class="select">
                <option value="">自动识别（全 46 阵营）</option>
                ${factionOpts}
              </select>
            </div>
            <div>
              <div class="section-label" style="margin-top:0">对局上限</div>
              <select id="pts-override" class="select">
                <option value="300" ${Number(uiState.maxPointsOverride || 300) === 300 ? 'selected' : ''}>300 PTS / 6 SWC</option>
                <option value="200" ${Number(uiState.maxPointsOverride) === 200 ? 'selected' : ''}>200 PTS / 4 SWC</option>
                <option value="150" ${Number(uiState.maxPointsOverride) === 150 ? 'selected' : ''}>150 PTS / 3 SWC</option>
                <option value="400" ${Number(uiState.maxPointsOverride) === 400 ? 'selected' : ''}>400 PTS / 8 SWC</option>
              </select>
            </div>
          </div>

          <div class="section-label" style="margin-top:0">ITS Season 18 任务（可选）</div>
          <select id="mission-select" class="select" style="margin-bottom:8px">
            <option value="">-- 不指定任务（通用） --</option>
            ${missionOpts}
          </select>

          <textarea id="list-textarea" class="textarea" placeholder="也可直接粘贴：&#10;• 官方 Army Code&#10;• 任意格式的中英文明表/暗表&#10;• 口语手打：白旗军 300分，高强重机枪、辟邪、鬼怪黑客、梁凯、俩少林、银蛇狙、野兽猎人、差役">${escapeHtml(draftText || '')}</textarea>

          <div class="row" style="margin-top:8px">
            <button id="btn-parse-list" class="btn btn-primary" style="flex:1">解析并入库</button>
            <button id="btn-ai-clean" class="btn" title="纯口语手打无属性文本时，先让 DeepSeek 整理再对齐">AI整理</button>
            <button id="btn-clear-draft" class="btn btn-ghost" title="清空文本框方便粘贴新军表">清空</button>
          </div>
        </div>
      </details>
    </div>

    ${
      currentList
        ? `<div class="card">
            <div class="card-title">
              <span>${escapeHtml(currentList.factionName)} · ${currentList.listType === 'courtesy' ? '敌方暗表' : '完整军表'}</span>
              <span class="pill ${matchedCount === visibleEntries.length ? 'pill-green' : 'pill-amber'}">对齐 ${matchedCount}/${visibleEntries.length}</span>
            </div>

            <div class="grid-2" style="margin-bottom:10px">
              <div class="metric-box">
                <div class="metric-val" style="font-size:17px">${currentList.estimatedVisiblePoints ?? currentList.declaredPoints} <span style="font-size:12px; font-weight:600; color:var(--text-dim)">/ ${currentList.maxPoints}</span></div>
                <div class="metric-lbl">可见估算 PTS</div>
              </div>
              <div class="metric-box">
                <div class="metric-val" style="font-size:17px">${currentList.estimatedVisibleSwc ?? currentList.declaredSwc} <span style="font-size:12px; font-weight:600; color:var(--text-dim)">/ ${currentList.maxSwc}</span></div>
                <div class="metric-lbl">可见估算 SWC</div>
              </div>
            </div>

            <div class="row" style="margin-bottom:10px">
              <button id="btn-goto-intel" class="btn btn-primary" style="flex:1">查看暗表情报 & 尉官</button>
              <button id="btn-goto-query" class="btn btn-tinted" style="flex:1">战中快问排雷</button>
            </div>
            ${
              needAiRefineCount > 0 && hasApiKey
                ? `<button id="btn-semantic-refine" class="btn btn-sm btn-block" style="margin-bottom:10px">让 AI 补全 ${needAiRefineCount} 条待确认武器/单位</button>`
                : ''
            }
            ${
              currentList.warnings?.length
                ? `<div class="alert alert-warn" style="margin-bottom:10px">${currentList.warnings.map((w) => escapeHtml(w)).join('<br>')}</div>`
                : ''
            }
            <div>${entriesHtml}</div>
          </div>`
        : `<div class="card card-tight muted">
            提示：哪怕不导表，也可以展开上方只选一个「敌方阵营 / 分队」点解析，立刻就能去「快问」页查该分队任意迷彩组合与暗棋。
          </div>`
    }
  `;

  // Wire events
  container.querySelector('#btn-banner-api')?.addEventListener('click', () => {
    app.openGuide('api', false);
  });
  container.querySelector('#btn-banner-usage')?.addEventListener('click', () => {
    app.openGuide('usage', false);
  });

  container.querySelectorAll('[data-side]').forEach((btn) => {
    btn.addEventListener('click', () => {
      uiState.importSide = btn.dataset.side;
      uiState.overrideFactionId = '';
      app.render();
    });
  });

  const missionSel = container.querySelector('#mission-select');
  missionSel?.addEventListener('change', () => {
    state.missionName = missionSel.value;
    app.saveState();
    app.updateTopbar();
  });

  const factionSel = container.querySelector('#faction-override');
  factionSel?.addEventListener('change', () => {
    uiState.overrideFactionId = factionSel.value;
  });

  const ptsSel = container.querySelector('#pts-override');
  ptsSel?.addEventListener('change', () => {
    uiState.maxPointsOverride = Number(ptsSel.value);
  });

  const textarea = container.querySelector('#list-textarea');
  textarea?.addEventListener('input', () => {
    if (side === 'enemy') uiState.enemyDraft = textarea.value;
    else uiState.myDraft = textarea.value;
  });

  const commitParsedList = (parsed, rawDraftText, modeTag = '') => {
    if (side === 'enemy') {
      // Always treat importing an enemy list as a fresh match — completely replace list and wipe
      // previous reveals, observed orders, markers, and DeepSeek chat history (zero cross-game overlay!).
      app.startNewEnemyMatch(parsed, rawDraftText);
    } else {
      state.myList = parsed;
      uiState.myDraft = rawDraftText;
      uiState.overrideFactionId = '';
      app.saveState();
      app.updateTopbar();
    }
    const vis = parsed.entries.filter((e) => !e.isPeripheralCompanion);
    const okCnt = vis.filter((e) => e.matched).length;
    const prefix = modeTag ? `${modeTag} · ` : '';
    app.toast(
      side === 'enemy'
        ? `${prefix}新对局暗表已导入：${parsed.factionName}（对齐 ${okCnt}/${vis.length}，已清空上局记录与对话）`
        : `${prefix}己方军表已替换：${parsed.factionName}（对齐 ${okCnt}/${vis.length}）`
    );
    app.render();
  };

  const runParse = async (text, sourceType = 'text', { allowAutoSemantic = true } = {}) => {
    try {
      let parsed = await parseArmyListInput(text, {
        factionId: uiState.overrideFactionId || null,
        maxPointsOverride: Number(uiState.maxPointsOverride || 300),
        sourceType,
      });

      // If user typed colloquial Chinese without stat tables and faction wasn't recognized,
      // seamlessly let DeepSeek normalize the text into official English faction + unit lines!
      const visPre = parsed.entries.filter((e) => !e.isPeripheralCompanion);
      const matchRatio = visPre.length ? visPre.filter((e) => e.matched).length / visPre.length : 0;
      if (allowAutoSemantic && hasApiKey && (!parsed.factionId || (matchRatio < 0.5 && sourceType === 'text'))) {
        uiState.ocrStatus = 'AI 正在整理识别军表...';
        const subEl = document.getElementById('pdf-drop-status');
        if (subEl) subEl.textContent = `⏳ ${uiState.ocrStatus}`;
        try {
          const aiNorm = await callDeepSeekChat({
            apiKey: settings.apiKey,
            baseUrl: settings.baseUrl,
            model: DEFAULT_DEEPSEEK_MODEL,
            reasoningEffort: 'none',
            temperature: 0,
            maxTokens: 1200,
            messages: [
              {
                role: 'system',
                content:
                  '你是 Infinity N5 军表标准化助手。把用户口语或中文军表整理成标准文本：第1行写官方英文阵营/分队名（如 Ariadna / White Banner / O-12 / Shasvastii Expeditionary Force / ALEPH；注意「阿里亚德娜/阿联/阿里」= Ariadna，「阿列夫」= ALEPH，严禁混淆），第2行写上限如 "300 PTS"，下面用 "GROUP 1" / "GROUP 2" 分组，每行写一个单位的官方英文名与武器/选项（数量写 "2x 单位名"）。忽略武器参考表。只输出整理后文本，不要解释。',
              },
              { role: 'user', content: text },
            ],
          });
          const cleaned = (aiNorm.message.content || '').trim();
          if (cleaned) {
            parsed = await parseArmyListInput(cleaned, {
              factionId: uiState.overrideFactionId || null,
              maxPointsOverride: Number(uiState.maxPointsOverride || 300),
              sourceType: 'ai_semantic_import',
            });
          }
        } catch (e) {
          console.warn('Auto AI text normalize skipped:', e.message);
        } finally {
          uiState.ocrStatus = '';
        }
      }

      // Automatically run 1-shot DeepSeek semantic aligner across ALL 46 factions
      // when API key is configured and Courtesy/Chinese/OCR cards have unmatched or ambiguous options!
      const needRefine = parsed.entries.some(
        (e) => !e.isPeripheralCompanion && (!e.matched || (e.optionAmbiguous && !e.ptsVisibleInSource))
      );
      if (allowAutoSemantic && hasApiKey && parsed.factionId && needRefine) {
        uiState.ocrStatus = 'AI 正在核对中文武器配置...';
        const subEl = document.getElementById('pdf-drop-status');
        if (subEl) subEl.textContent = `⏳ ${uiState.ocrStatus}`;
        try {
          await semanticAlignParsedList(parsed, settings);
        } catch (aiErr) {
          console.warn('Semantic align skipped:', aiErr.message);
        } finally {
          uiState.ocrStatus = '';
        }
      }

      commitParsedList(parsed, text);
    } catch (err) {
      uiState.ocrStatus = '';
      app.toast(`解析失败：${err.message}`);
    }
  };

  container.querySelector('#btn-clear-draft')?.addEventListener('click', () => {
    if (side === 'enemy') uiState.enemyDraft = '';
    else uiState.myDraft = '';
    if (textarea) {
      textarea.value = '';
      textarea.focus();
    }
  });

  container.querySelector('#btn-parse-list')?.addEventListener('click', () => {
    const val = (textarea?.value || '').trim();
    if (!val && uiState.overrideFactionId) {
      const fm = meta.factions.find((f) => f.id === Number(uiState.overrideFactionId));
      if (fm) {
        runParse(`${fm.name}\n${uiState.maxPointsOverride || 300} PTS`, 'faction_only', { allowAutoSemantic: false });
        return;
      }
    }
    runParse(val, 'text');
  });

  container.querySelector('#btn-load-demo')?.addEventListener('click', () => {
    uiState.enemyDraft = DEMO_ENEMY_COURTESY_O12;
    uiState.overrideFactionId = '';
    runParse(DEMO_ENEMY_COURTESY_O12, 'pdf_demo', { allowAutoSemantic: false });
  });

  container.querySelector('#btn-next-round')?.addEventListener('click', () => {
    app.startNewEnemyMatch(null, '');
    app.toast('已清空上一轮敌方暗表与对话，保留你的己方军表');
    app.render();
  });

  container.querySelector('#btn-semantic-refine')?.addEventListener('click', async (ev) => {
    const btn = ev.currentTarget;
    btn.disabled = true;
    btn.textContent = '🤖 AI 正在核对武器...';
    try {
      const { updatedCount } = await semanticAlignParsedList(currentList, settings, { forceAll: false });
      app.saveState();
      app.toast(`AI 已核对并补全 ${updatedCount} 条武器配置`);
      app.render();
    } catch (err) {
      app.toast(`AI 核对失败：${err.message}`);
      btn.disabled = false;
      btn.textContent = '🤖 重新让 AI 核对武器';
    }
  });

  // Unified DeepSeek Native Vision & PDF Direct Import Pipeline (works identically in Android APK & Web PWA!)
  const fileInput = container.querySelector('#pdf-file-input');
  const dropzone = container.querySelector('#pdf-dropzone');

  const updateImportStatus = (msg) => {
    uiState.ocrStatus = msg || '';
    const subEl = document.getElementById('pdf-drop-status');
    if (subEl) {
      subEl.textContent = uiState.ocrStatus
        ? `⏳ ${uiState.ocrStatus}`
        : hasApiKey
          ? '支持图片 PDF、官方 PDF 与多张截图，由 DeepSeek 直读版面并精校入 N5.3 全 46 阵营官库'
          : '未填 Key 时仅走离线 PDF/本机备用 OCR；去「设置」填入 DeepSeek Key 即可直连识图精校';
    }
  };

  const triggerOfflineAndroidFallback = (reasonMsg) => {
    if (typeof window.AndroidOcr?.scanLastPickedMedia === 'function') {
      updateImportStatus(reasonMsg || '正在切换本机离线备用 OCR...');
      window.AndroidOcr.scanLastPickedMedia();
      return true;
    }
    if (typeof window.AndroidOcr?.scanLastPickedPdf === 'function') {
      updateImportStatus(reasonMsg || '正在切换本机离线备用 OCR...');
      window.AndroidOcr.scanLastPickedPdf();
      return true;
    }
    return false;
  };

  const handleImportedRecords = async (records, { isNativePicked = false } = {}) => {
    if (!records || !records.length) return;
    const pdfRec = records.find((r) => r.kind === 'pdf');
    const txtRec = records.find((r) => r.kind === 'text');
    const imgRecs = records.filter((r) => r.kind === 'image');

    try {
      // 1. Plain text file
      if (txtRec && !pdfRec && !imgRecs.length) {
        updateImportStatus(`正在读取文本：${txtRec.fileName}...`);
        const blob = await txtRec.getBlob();
        const txt = await blob.text();
        updateImportStatus('');
        await runParse(txt, 'txt_file');
        return;
      }

      // 2. PDF file -> DeepSeek Native PDF (`rich_layout_recognition` + Vision fallback) when API key is configured!
      if (pdfRec) {
        const pdfBlob = await pdfRec.getBlob();
        if (hasApiKey) {
          try {
            const res = await importPdfWithDeepSeek({
              pdfBlob,
              fileName: pdfRec.fileName,
              settings,
              overrideFactionId: uiState.overrideFactionId || null,
              maxPointsOverride: Number(uiState.maxPointsOverride || 300),
              onProgress: updateImportStatus,
            });
            updateImportStatus('');
            const tag =
              res.usedMode === 'army_code'
                ? '官方军表码'
                : res.usedMode === 'deepseek_pdf'
                  ? 'DeepSeek PDF直读精校'
                  : 'DeepSeek 识图精校';
            commitParsedList(res.parsed, res.canonicalText, tag);
            return;
          } catch (aiPdfErr) {
            console.warn('DeepSeek PDF direct import failed, trying local pdf.js fallback:', aiPdfErr.message);
            updateImportStatus('DeepSeek PDF 识别遇到异常，正在尝试离线文字层读取...');
            try {
              const localRes = await extractTextFromPdfFile({
                name: pdfRec.fileName,
                arrayBuffer: () => pdfBlob.arrayBuffer(),
              });
              if (!localRes.isScanned && (localRes.text || '').trim().length >= 25) {
                updateImportStatus('');
                app.toast(`DeepSeek 暂不可用（${aiPdfErr.message}），已自动回退 PDF 文字层解析`);
                await runParse(localRes.text, 'pdf', { allowAutoSemantic: false });
                return;
              }
            } catch {
              // ignore and surface error
            }
            updateImportStatus('');
            app.toast(`DeepSeek PDF 精校失败：${aiPdfErr.message}`);
            app.render();
            return;
          }
        }

        // Offline PDF path (no DeepSeek API key configured)
        updateImportStatus(`未配置 Key，离线读取 PDF：${pdfRec.fileName}...`);
        try {
          const localRes = await extractTextFromPdfFile({
            name: pdfRec.fileName,
            arrayBuffer: () => pdfBlob.arrayBuffer(),
          });
          if (!localRes.isScanned && (localRes.text || '').trim().length >= 25) {
            updateImportStatus('');
            await runParse(localRes.text, 'pdf', { allowAutoSemantic: false });
            return;
          }
        } catch {
          // fall through to offline Android OCR if available
        }
        if (isNativePicked && triggerOfflineAndroidFallback('未配置 DeepSeek Key，正在使用本机离线备用 OCR...')) {
          return;
        }
        updateImportStatus('');
        app.toast('这是图片型 PDF！请在「设置」页填入 DeepSeek API Key，即可直接用 DeepSeek 识图与 PDF 精校。');
        app.render();
        return;
      }

      // 3. One or multiple Images (WeChat screenshots / camera photos) -> DeepSeek Native Vision!
      if (imgRecs.length) {
        if (hasApiKey) {
          updateImportStatus(`正在压缩准备 ${imgRecs.length} 张截图...`);
          const dataUrls = [];
          for (let i = 0; i < Math.min(imgRecs.length, 8); i++) {
            const blob = await imgRecs[i].getBlob();
            const durl = await imageBlobToDataUrl(blob, { maxDim: 2048, quality: 0.88 });
            if (durl) dataUrls.push(durl);
          }
          const res = await importImagesWithDeepSeek({
            imageDataUrls: dataUrls,
            fileName: imgRecs.map((x) => x.fileName).join(', '),
            settings,
            overrideFactionId: uiState.overrideFactionId || null,
            maxPointsOverride: Number(uiState.maxPointsOverride || 300),
            onProgress: updateImportStatus,
          });
          updateImportStatus('');
          const tag = res.usedMode === 'army_code' ? '官方军表码' : 'DeepSeek 识图精校';
          commitParsedList(res.parsed, res.canonicalText, tag);
          return;
        }

        // Offline fallback when no DeepSeek API key is configured
        if (isNativePicked && triggerOfflineAndroidFallback('未配置 DeepSeek Key，改用本机离线备用 OCR...')) {
          return;
        }
        updateImportStatus('');
        app.toast('请先在「设置」页填入 DeepSeek API Key，即可直接用 DeepSeek 识图精校截图！');
        app.render();
      }
    } catch (err) {
      updateImportStatus('');
      app.toast(`导入解析失败：${err.message}`);
      app.render();
    }
  };

  if (hasNativeOcr) {
    window.__onNativeOcrProgress = (ev) => {
      updateImportStatus(ev?.message || '');
    };

    // Primary Android native media handoff (raw PDFs + single/multi screenshots + TXT -> DeepSeek Vision/PDF!)
    window.__onNativeMediaPicked = async (ev) => {
      if (!ev || !ev.ok || !Array.isArray(ev.items) || !ev.items.length) {
        updateImportStatus('');
        if (ev?.error) app.toast(ev.error);
        app.render();
        return;
      }
      const records = ev.items.map((it) => ({
        kind: it.kind || 'image',
        fileName: it.fileName || 'file',
        mimeType: it.mimeType || 'application/octet-stream',
        getBlob: async () => {
          const resp = await fetch(it.url, { cache: 'no-store' });
          if (!resp.ok) throw new Error(`读取本地文件失败 (HTTP ${resp.status})`);
          return resp.blob();
        },
      }));
      await handleImportedRecords(records, { isNativePicked: true });
    };

    // Backwards-compatible legacy PDF hook
    window.__onNativePdfPicked = async (ev) => {
      if (!ev || !ev.ok || !ev.url) {
        updateImportStatus('');
        app.toast(ev?.error || 'PDF 读取失败');
        app.render();
        return;
      }
      await handleImportedRecords(
        [
          {
            kind: 'pdf',
            fileName: ev.fileName || 'list.pdf',
            mimeType: 'application/pdf',
            getBlob: async () => {
              const resp = await fetch(ev.url, { cache: 'no-store' });
              if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
              return resp.blob();
            },
          },
        ],
        { isNativePicked: true }
      );
    };

    // Offline fallback completion callback (only invoked when no API key is set)
    window.__onNativeOcrComplete = async (res) => {
      updateImportStatus('');
      if (!res || !res.ok) {
        app.toast(res?.error || '离线 OCR 识别失败');
        app.render();
        return;
      }
      const txt = (res.text || '').trim();
      if (!txt) {
        app.toast('未能从该文件识别出文字，建议配置 DeepSeek API Key 使用 AI 识图精校');
        app.render();
        return;
      }
      await runParse(txt, res.method || 'mlkit_ocr', { allowAutoSemantic: false });
    };

    dropzone.addEventListener('click', (e) => {
      e.preventDefault();
      updateImportStatus('正在打开文件选择器（可多选截图或选 PDF）...');
      window.AndroidOcr.pickAndScanDocument();
    });
  }

  const handleBrowserFiles = async (fileList) => {
    const files = Array.from(fileList || []).filter(Boolean);
    if (!files.length) return;
    const records = files.map((file) => {
      const lower = (file.name || '').toLowerCase();
      const mime = (file.type || '').toLowerCase();
      const kind =
        lower.endsWith('.pdf') || mime.includes('pdf')
          ? 'pdf'
          : lower.endsWith('.txt') || mime.startsWith('text/')
            ? 'text'
            : 'image';
      return {
        kind,
        fileName: file.name || 'file',
        mimeType: file.type || (kind === 'pdf' ? 'application/pdf' : 'image/jpeg'),
        getBlob: async () => file,
      };
    });
    await handleImportedRecords(records, { isNativePicked: false });
  };

  if (!hasNativeOcr) {
    fileInput.addEventListener('change', () => {
      const files = fileInput.files ? Array.from(fileInput.files) : [];
      fileInput.value = '';
      handleBrowserFiles(files);
    });
    dropzone.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropzone.classList.add('dragover');
    });
    dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
    dropzone.addEventListener('drop', (e) => {
      e.preventDefault();
      dropzone.classList.remove('dragover');
      handleBrowserFiles(e.dataTransfer?.files);
    });
  }

  container.querySelector('#btn-ai-clean')?.addEventListener('click', async (ev) => {
    const btn = ev.currentTarget;
    const raw = (textarea?.value || '').trim();
    if (!raw) {
      app.toast('请先粘贴不规范文本');
      return;
    }
    if (!hasApiKey) {
      app.toast('请先在「设置」页填入 DeepSeek API Key');
      return;
    }
    btn.disabled = true;
    btn.textContent = '整理中...';
    try {
      const res = await callDeepSeekChat({
        apiKey: settings.apiKey,
        baseUrl: settings.baseUrl,
        model: DEFAULT_DEEPSEEK_MODEL,
        reasoningEffort: 'none',
        temperature: 0,
        maxTokens: 1200,
        messages: [
          {
            role: 'system',
            content:
              '你是 Infinity N5 军表标准化助手。把用户口语/乱格式的中文或英文军表整理成干净文本：第1行写官方英文阵营/分队名（注意「阿里亚德娜/阿联/阿里」= Ariadna，「阿列夫」= ALEPH，严禁混淆），第2行写上限如 "300 PTS"，下面用 "GROUP 1" / "GROUP 2" 分组，每行写一个单位的官方英文名与武器/选项（如有数量写 "2x 单位名"）。忽略武器参考表。不要添加任何解释，不要编造用户没提到的单位。',
          },
          { role: 'user', content: raw },
        ],
      });
      const cleaned = (res.message.content || '').trim();
      if (cleaned) {
        await runParse(cleaned, 'ai_cleaned');
      }
    } catch (err) {
      app.toast(err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = '🤖 AI整理口语表';
    }
  });

  container.querySelectorAll('[data-del-entry]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.delEntry);
      if (currentList && currentList.entries[idx]) {
        currentList.entries.splice(idx, 1);
        app.saveState();
        app.render();
      }
    });
  });

  container.querySelector('#btn-goto-intel')?.addEventListener('click', () => app.switchTab('intel'));
  container.querySelector('#btn-goto-query')?.addEventListener('click', () => app.switchTab('query'));
}
