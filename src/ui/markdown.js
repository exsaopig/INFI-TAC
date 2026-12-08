/**
 * Minimal, XSS-safe Markdown renderer & typography helpers tailored for mobile tactical cards.
 * Supports headings (##/###/####), unordered & ordered lists, blockquotes, horizontal rules,
 * GFM pipe tables, inline bold/italic/code, and smart bilingual unit name deduplication.
 */

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Cleanly split bilingual display into primary title + optional subtitle without duplicating
 * shared English proper names (e.g. "IOANN BANN, 瓦兰吉巨犬战士" + "IOANN BANN, VARANGIAN DOG-WARRIOR").
 */
export function splitBilingualUnitName(unitName, zhLabel) {
  const en = String(unitName || '').trim().replace(/[\s/·,，-]+$/, '');
  const zh = String(zhLabel || '').trim().replace(/[\s/·,，-]+$/, '');
  if (!zh || en.toLowerCase() === zh.toLowerCase() || en.includes(zh)) {
    return { primary: en || zh, secondary: '' };
  }
  return { primary: zh, secondary: en };
}

function inlineFormat(line) {
  let s = escapeHtml(line);
  s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/\*([^*]+)\*/g, '<em>$1</em>');
  return s;
}

function parseTableCells(line) {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((c) => c.trim());
}

function isTableSeparator(line) {
  const t = line.trim();
  return /^\|?[\s:-]+\|[\s|:-]*$/.test(t) && t.includes('-');
}

export function renderMarkdown(md) {
  const lines = String(md || '').replace(/\r\n/g, '\n').split('\n');
  const out = [];
  let listTag = null; // 'ul' | 'ol' | null

  const closeList = () => {
    if (listTag) {
      out.push(`</${listTag}>`);
      listTag = null;
    }
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trimEnd();
    const trimmed = line.trim();

    if (!trimmed) {
      closeList();
      continue;
    }

    // GFM pipe table: header row + separator row
    if (trimmed.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      closeList();
      const headers = parseTableCells(trimmed);
      i += 1; // skip separator
      const rows = [];
      while (i + 1 < lines.length) {
        const nextTrim = lines[i + 1].trim();
        if (!nextTrim || !nextTrim.includes('|')) break;
        i += 1;
        rows.push(parseTableCells(nextTrim));
      }
      const thead = `<thead><tr>${headers.map((h) => `<th>${inlineFormat(h)}</th>`).join('')}</tr></thead>`;
      const tbody = rows.length
        ? `<tbody>${rows
            .map((r) => `<tr>${headers.map((_, ci) => `<td>${inlineFormat(r[ci] || '')}</td>`).join('')}</tr>`)
            .join('')}</tbody>`
        : '';
      out.push(`<div class="md-table-wrap"><table class="md-table">${thead}${tbody}</table></div>`);
      continue;
    }

    if (/^[-*_]{3,}$/.test(trimmed)) {
      closeList();
      out.push('<hr />');
    } else if (trimmed.startsWith('### ')) {
      closeList();
      out.push(`<h3>${inlineFormat(trimmed.slice(4))}</h3>`);
    } else if (trimmed.startsWith('## ')) {
      closeList();
      out.push(`<h3>${inlineFormat(trimmed.slice(3))}</h3>`);
    } else if (trimmed.startsWith('#### ')) {
      closeList();
      out.push(`<h4>${inlineFormat(trimmed.slice(5))}</h4>`);
    } else if (trimmed.startsWith('> ')) {
      closeList();
      out.push(`<blockquote>${inlineFormat(trimmed.slice(2))}</blockquote>`);
    } else if (/^[-*•]\s+/.test(trimmed)) {
      if (listTag !== 'ul') {
        closeList();
        out.push('<ul>');
        listTag = 'ul';
      }
      out.push(`<li>${inlineFormat(trimmed.replace(/^[-*•]\s+/, ''))}</li>`);
    } else if (/^\d+[.)]\s+/.test(trimmed)) {
      if (listTag !== 'ol') {
        closeList();
        out.push('<ol>');
        listTag = 'ol';
      }
      out.push(`<li>${inlineFormat(trimmed.replace(/^\d+[.)]\s+/, ''))}</li>`);
    } else {
      closeList();
      out.push(`<p>${inlineFormat(trimmed)}</p>`);
    }
  }
  closeList();
  return `<div class="md">${out.join('')}</div>`;
}
