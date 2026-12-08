/**
 * Minimal, XSS-safe Markdown renderer tailored for mobile tactical cards.
 */

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function inlineFormat(line) {
  let s = escapeHtml(line);
  s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/\*([^*]+)\*/g, '<em>$1</em>');
  return s;
}

export function renderMarkdown(md) {
  const lines = String(md || '').replace(/\r\n/g, '\n').split('\n');
  const out = [];
  let inList = false;

  const closeList = () => {
    if (inList) {
      out.push('</ul>');
      inList = false;
    }
  };

  for (const raw of lines) {
    const line = raw.trimEnd();
    const trimmed = line.trim();
    if (!trimmed) {
      closeList();
      continue;
    }
    if (trimmed.startsWith('### ')) {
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
      if (!inList) {
        out.push('<ul>');
        inList = true;
      }
      out.push(`<li>${inlineFormat(trimmed.replace(/^[-*•]\s+/, ''))}</li>`);
    } else {
      closeList();
      out.push(`<p>${inlineFormat(trimmed)}</p>`);
    }
  }
  closeList();
  return `<div class="md">${out.join('')}</div>`;
}
