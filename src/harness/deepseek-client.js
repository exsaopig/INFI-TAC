/**
 * Direct-CORS BYOK DeepSeek API client for browser PWA, Android WebView, and Node.js tests.
 * Uses official DeepSeek V4 Open Platform API (`deepseek-flash` / DeepSeek-V4.1-Flash-1017)
 * with native `thinking` + `reasoning_effort` ("none" | "low" | "high" | "max") controls,
 * real-time SSE streaming (tool_calls + reasoning_content), idle timeouts, and abort support.
 * API key is stored strictly in local device storage and never sent to third-party servers.
 */

export const DEFAULT_DEEPSEEK_BASE_URL = 'https://api.deepseek.com';
export const DEFAULT_DEEPSEEK_MODEL = 'deepseek-flash';

export const DEEPSEEK_EFFORTS = [
  { id: 'low', label: '快速思考（推荐实战 · 响应快且稳）' },
  { id: 'high', label: '深度推演 ✦（复杂多区暗表排雷）' },
];

export const DEEPSEEK_MODELS = [
  { id: 'deepseek-flash', label: 'deepseek-flash（DeepSeek-V4.1-Flash-1017）', supportsTools: true },
];

/**
 * Normalize & migrate legacy saved settings (`deepseek-chat` / `deepseek-reasoner`)
 * cleanly onto `deepseek-flash` + `reasoningEffort` ("low" | "high").
 */
export function normalizeDeepSeekSettings(raw = {}) {
  const s = { ...raw };
  let effort = s.reasoningEffort;
  if (s.model === 'deepseek-reasoner') {
    s.model = DEFAULT_DEEPSEEK_MODEL;
    if (!effort) effort = 'high';
  } else if (s.model === 'deepseek-chat') {
    s.model = DEFAULT_DEEPSEEK_MODEL;
    if (!effort) effort = 'low';
  } else if (!s.model || s.model === 'deepseek-v4-flash' || s.model === 'deepseek-v4-pro') {
    s.model = DEFAULT_DEEPSEEK_MODEL;
  }
  if (!['low', 'high'].includes(effort)) {
    effort = 'low';
  }
  s.reasoningEffort = effort;
  s.redTeamAudit = s.redTeamAudit !== false;
  if (!s.baseUrl) s.baseUrl = DEFAULT_DEEPSEEK_BASE_URL;
  return s;
}

function createLinkedAbortController(externalSignal, timeoutMs) {
  const ctrl = new AbortController();
  let timedOut = false;
  let timer = null;
  let activeTimeoutMs = timeoutMs;

  const resetTimer = (ms = timeoutMs) => {
    activeTimeoutMs = ms;
    if (timer) clearTimeout(timer);
    if (ms > 0) {
      timer = setTimeout(() => {
        timedOut = true;
        ctrl.abort();
      }, ms);
    }
  };

  const onExternalAbort = () => ctrl.abort();
  if (externalSignal) {
    if (externalSignal.aborted) ctrl.abort();
    else externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  resetTimer(timeoutMs);

  const cleanup = () => {
    if (timer) clearTimeout(timer);
    if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);
  };

  return {
    signal: ctrl.signal,
    resetTimer,
    cleanup,
    didTimeout: () => timedOut,
    getActiveTimeoutMs: () => activeTimeoutMs,
    wasUserAborted: () => Boolean(externalSignal?.aborted),
  };
}

/**
 * Parse a DeepSeek OpenAI-compatible SSE stream into a standard message object
 * ({ role: 'assistant', content, reasoning_content, tool_calls }) while emitting live deltas.
 */
export async function consumeDeepSeekSseStream(
  readableStream,
  { onDelta = null, onChunkActivity = null, preserveEmptyReasoning = false } = {}
) {
  const reader = readableStream.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let content = '';
  let reasoning = '';
  let sawReasoningField = false;
  let finishReason = null;
  let usage = null;
  const toolCallsByIndex = new Map();

  const processLine = (rawLine) => {
    const line = rawLine.trim();
    if (!line || !line.startsWith('data:')) return;
    const payload = line.slice(5).trim();
    if (!payload || payload === '[DONE]') return;

    let evt;
    try {
      evt = JSON.parse(payload);
    } catch {
      return;
    }
    if (evt.error) {
      throw new Error(`DeepSeek 流式错误: ${evt.error.message || JSON.stringify(evt.error)}`);
    }
    if (evt.usage) usage = evt.usage;
    const choice = evt.choices?.[0];
    if (!choice) return;
    if (choice.finish_reason) finishReason = choice.finish_reason;

    const delta = choice.delta || {};
    let changed = false;

    if (typeof delta.reasoning_content === 'string') {
      sawReasoningField = true;
      if (delta.reasoning_content.length > 0) {
        reasoning += delta.reasoning_content;
        changed = true;
      }
    }
    if (typeof delta.content === 'string' && delta.content.length > 0) {
      content += delta.content;
      changed = true;
    }
    if (Array.isArray(delta.tool_calls)) {
      for (const tc of delta.tool_calls) {
        const idx = tc.index ?? 0;
        if (!toolCallsByIndex.has(idx)) {
          toolCallsByIndex.set(idx, {
            id: tc.id || `call_${idx}`,
            type: tc.type || 'function',
            function: { name: '', arguments: '' },
          });
        }
        const entry = toolCallsByIndex.get(idx);
        if (tc.id) entry.id = tc.id;
        if (tc.type) entry.type = tc.type;
        if (tc.function?.name) entry.function.name += tc.function.name;
        if (tc.function?.arguments) entry.function.arguments += tc.function.arguments;
      }
      changed = true;
    }

    if (changed && typeof onDelta === 'function') {
      onDelta({
        content,
        reasoning,
        hasToolCalls: toolCallsByIndex.size > 0,
        toolNames: [...toolCallsByIndex.values()].map((t) => t.function.name).filter(Boolean),
      });
    }
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (typeof onChunkActivity === 'function') onChunkActivity();
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || '';
      for (const line of lines) processLine(line);
    }
    buffer += decoder.decode();
    if (buffer.trim()) {
      for (const line of buffer.split(/\r?\n/)) processLine(line);
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // ignore
    }
  }

  const toolCalls = [...toolCallsByIndex.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, v]) => v);

  const message = {
    role: 'assistant',
    content,
  };
  if (reasoning || sawReasoningField || (preserveEmptyReasoning && toolCalls.length > 0)) {
    message.reasoning_content = reasoning;
  }
  if (toolCalls.length > 0) message.tool_calls = toolCalls;

  return { message, usage, finishReason };
}

export async function callDeepSeekChat({
  apiKey,
  baseUrl = DEFAULT_DEEPSEEK_BASE_URL,
  model = DEFAULT_DEEPSEEK_MODEL,
  reasoningEffort = null,
  messages,
  tools = null,
  temperature = 0.2,
  maxTokens = null,
  signal = null,
  stream = false,
  onDelta = null,
  timeoutMs = null,
}) {
  const key = String(apiKey || '').trim();
  if (!key) {
    throw new Error('尚未配置 DeepSeek API Key，请先在「设置」页填入。');
  }
  const cleanBase = String(baseUrl || DEFAULT_DEEPSEEK_BASE_URL).replace(/\/+$/, '');
  const endpoint = cleanBase.endsWith('/chat/completions')
    ? cleanBase
    : `${cleanBase}/chat/completions`;

  // Auto-migrate legacy model IDs if any caller passes them directly
  let resolvedModel = model || DEFAULT_DEEPSEEK_MODEL;
  let effort = reasoningEffort;
  if (resolvedModel === 'deepseek-reasoner') {
    resolvedModel = DEFAULT_DEEPSEEK_MODEL;
    if (!effort) effort = 'high';
  } else if (resolvedModel === 'deepseek-chat') {
    resolvedModel = DEFAULT_DEEPSEEK_MODEL;
    if (!effort) effort = 'low';
  }
  if (!['none', 'low', 'high', 'max'].includes(effort)) {
    effort = 'low';
  }
  const thinkingEnabled = effort !== 'none';
  const isHighThinking = effort === 'high' || effort === 'max';

  // DeepSeek V4 (`deepseek-flash` / V4.1-Flash-1017) supports up to 384K output tokens
  // (reasoning_content + content share max_tokens). Give ample room so thinking never truncates!
  const effectiveMaxTokens = maxTokens ?? (isHighThinking ? 32768 : thinkingEnabled ? 16384 : 4096);
  const firstByteTimeout = timeoutMs ?? (isHighThinking ? 110000 : thinkingEnabled ? 65000 : 45000);
  const idleChunkTimeout = isHighThinking ? 70000 : thinkingEnabled ? 45000 : 30000;

  const body = {
    model: resolvedModel,
    messages,
    max_tokens: effectiveMaxTokens,
    stream: Boolean(stream),
    thinking: { type: thinkingEnabled ? 'enabled' : 'disabled' },
    reasoning_effort: effort,
  };

  // Official DeepSeek V4 API: temperature is ignored when thinking mode is enabled; only send when disabled
  if (!thinkingEnabled) {
    body.temperature = temperature;
  }

  if (tools && tools.length > 0) {
    body.tools = tools;
    body.tool_choice = 'auto';
  }

  const guard = createLinkedAbortController(signal, firstByteTimeout);
  try {
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify(body),
      signal: guard.signal,
    });

    if (!resp.ok) {
      const rawText = await resp.text().catch(() => '');
      let detail = '';
      if (rawText) {
        try {
          const errJson = JSON.parse(rawText);
          detail = errJson?.error?.message || JSON.stringify(errJson);
        } catch {
          detail = rawText.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 260);
        }
      }
      throw new Error(`DeepSeek API 错误 (${resp.status}): ${detail || resp.statusText}`);
    }

    const contentType = resp.headers?.get?.('content-type') || '';
    if (stream && resp.body && (contentType.includes('text/event-stream') || !contentType.includes('application/json'))) {
      guard.resetTimer(idleChunkTimeout);
      return await consumeDeepSeekSseStream(resp.body, {
        onDelta,
        onChunkActivity: () => guard.resetTimer(idleChunkTimeout),
        preserveEmptyReasoning: thinkingEnabled,
      });
    }

    const data = await resp.json();
    const choice = data?.choices?.[0];
    if (!choice?.message) {
      throw new Error('AI 没有返回内容，请重试。');
    }
    return {
      message: choice.message,
      usage: data.usage || null,
      finishReason: choice.finish_reason || null,
    };
  } catch (err) {
    if (guard.wasUserAborted()) {
      const abortErr = new Error('已手动停止本次推理。');
      abortErr.name = 'AbortError';
      throw abortErr;
    }
    if (guard.didTimeout() || err?.name === 'AbortError') {
      const sec = Math.round((guard.getActiveTimeoutMs() || firstByteTimeout) / 1000);
      throw new Error(
        `AI 响应超时（超过 ${sec} 秒无回应）。请点重试，或点右上角徽章切回「快速思考」。`
      );
    }
    throw err;
  } finally {
    guard.cleanup();
  }
}

/**
 * Normalize Chinese numerals ("四个", "俩", "两", "3个") into integer counts.
 * Strips silhouettes (S0-S7), inch ranges (12-16, 4-8, 前4/前8), mimetism (-3/-6/0拟态),
 * and combat group tags (G1/G2) before matching counts so digits never collide!
 */
export function parseChineseCount(text) {
  const raw = String(text || '');
  const cleaned = raw
    .replace(/\bs\s*[0-8]\b/gi, ' ')
    .replace(/剪影\s*[0-8]/gi, ' ')
    .replace(/[-－–]\s*[36]\b/g, ' ')
    .replace(/(camo|迷彩)\s*0\b/gi, '$1 ')
    .replace(/(?:负|减|拟态|mimetism|mim)\s*[-－–]?\s*[036]/gi, ' ')
    .replace(/0\s*(?:拟态|修正)/gi, ' ')
    .replace(/\d+\s*["”″寸]?\s*[-~到至]\s*\d+\s*["”″寸]?/g, ' ')
    .replace(/(?:前布?|深入部署|\+|＋)\s*[48]\s*["”″寸]?/gi, ' ')
    .replace(/\b[48]\s*["”″寸]/gi, ' ')
    .replace(/\bg\s*[12]\b|[一二12]\s*组/gi, ' ');

  const digitM =
    cleaned.match(/(\d+)\s*(?:个|枚|只|组|颗)?\s*(?:贴在一起的?|紧挨着的?|前置|无拟态|没拟态|假)?\s*(?:迷彩|camo|标记|假标|标|豆|全息|诱饵|模型)/i) ||
    cleaned.match(/(?:迷彩|camo|标记|假标|标|豆)\s*[×xX*]\s*(\d+)/i);
  if (digitM) return Math.min(12, Math.max(1, Number(digitM[1])));

  const zhMap = {
    '一对': 2, '两': 2, '俩': 2, '二': 2, '双': 2,
    '三': 3, '仨': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8,
    '一': 1, '单': 1,
  };
  for (const [k, v] of Object.entries(zhMap)) {
    const re = new RegExp(
      `${k}\\s*(?:个|枚|只|组|颗)?\\s*(?:贴在一起的?|紧挨着的?|前置|无拟态|没拟态|假)?\\s*(?:迷彩|camo|标记|假标|标|豆|全息|诱饵|模型)`,
      'i'
    );
    if (re.test(cleaned)) return v;
  }
  if (/贴在一起|紧挨/.test(cleaned)) return 2;
  return 1;
}

function resolveDeepSeekBaseRoot(baseUrl = DEFAULT_DEEPSEEK_BASE_URL) {
  let clean = String(baseUrl || DEFAULT_DEEPSEEK_BASE_URL).trim().replace(/\/+$/, '');
  if (clean.endsWith('/chat/completions')) {
    clean = clean.slice(0, -'/chat/completions'.length);
  }
  return clean || DEFAULT_DEEPSEEK_BASE_URL;
}

/**
 * Upload a PDF or media file to DeepSeek Files API (`POST /files`).
 * Per official DeepSeek API spec, `purpose` is appended BEFORE `file` in multipart/form-data.
 * Supports `rich_layout_recognition` (PDF text + icons/tables/figures), `text_recognition`, and `user_data`.
 */
export async function uploadDeepSeekFile({
  apiKey,
  baseUrl = DEFAULT_DEEPSEEK_BASE_URL,
  fileBlob,
  fileName = 'list.pdf',
  purpose = 'rich_layout_recognition',
  expiresSeconds = 3600,
  signal = null,
  timeoutMs = 120000,
}) {
  const key = String(apiKey || '').trim();
  if (!key) {
    throw new Error('尚未配置 DeepSeek API Key，请先在「设置」页填入。');
  }
  if (!fileBlob) {
    throw new Error('缺少待上传的文件内容。');
  }
  const root = resolveDeepSeekBaseRoot(baseUrl);
  const endpoint = `${root}/files`;

  const form = new FormData();
  // DeepSeek Files API requires `purpose` BEFORE `file` in multipart/form-data!
  form.append('purpose', purpose);
  if (expiresSeconds && Number(expiresSeconds) >= 3600) {
    form.append('expires_after[anchor]', 'created_at');
    form.append('expires_after[seconds]', String(Math.round(Number(expiresSeconds))));
  }
  form.append('file', fileBlob, fileName || 'list.pdf');

  const guard = createLinkedAbortController(signal, timeoutMs);
  try {
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
      },
      body: form,
      signal: guard.signal,
    });
    if (!resp.ok) {
      const rawText = await resp.text().catch(() => '');
      let detail = '';
      if (rawText) {
        try {
          const errJson = JSON.parse(rawText);
          detail = errJson?.error?.message || JSON.stringify(errJson);
        } catch {
          detail = rawText.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 240);
        }
      }
      throw new Error(`DeepSeek 文件上传失败 (${resp.status}): ${detail || resp.statusText}`);
    }
    const data = await resp.json();
    if (!data?.id) {
      throw new Error('DeepSeek 文件上传未返回 file_id');
    }
    return data;
  } catch (err) {
    if (guard.wasUserAborted()) {
      const abortErr = new Error('已取消上传。');
      abortErr.name = 'AbortError';
      throw abortErr;
    }
    if (guard.didTimeout() || err?.name === 'AbortError') {
      throw new Error('DeepSeek PDF 上传超时，正在切换高清页图识别...');
    }
    throw err;
  } finally {
    guard.cleanup();
  }
}

/**
 * Best-effort cleanup of an uploaded temporary file (`DELETE /files/{id}`).
 */
export async function deleteDeepSeekFile({
  apiKey,
  baseUrl = DEFAULT_DEEPSEEK_BASE_URL,
  fileId,
}) {
  const key = String(apiKey || '').trim();
  if (!key || !fileId) return false;
  const root = resolveDeepSeekBaseRoot(baseUrl);
  try {
    const resp = await fetch(`${root}/files/${encodeURIComponent(fileId)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${key}` },
    });
    return resp.ok;
  } catch {
    return false;
  }
}

export async function testDeepSeekConnection({
  apiKey,
  baseUrl = DEFAULT_DEEPSEEK_BASE_URL,
  model = DEFAULT_DEEPSEEK_MODEL,
  reasoningEffort = 'low',
}) {
  const norm = normalizeDeepSeekSettings({ model, reasoningEffort, baseUrl });
  const res = await callDeepSeekChat({
    apiKey,
    baseUrl: norm.baseUrl,
    model: norm.model,
    reasoningEffort: 'none',
    messages: [{ role: 'user', content: 'Reply with OK only.' }],
    maxTokens: 16,
    temperature: 0,
  });
  return {
    ok: true,
    reply: (res.message.content || '').trim(),
    modelTested: `${norm.model} (${norm.reasoningEffort})`,
  };
}
