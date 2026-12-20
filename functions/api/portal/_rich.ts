// 커뮤니티 리치 텍스트 본문.
// 저장 형식은 표식이 붙은 정제 HTML이다. 표식이 없는 기존 글은 일반 텍스트로 본다.
// 브라우저가 보낸 HTML을 그대로 믿지 않고, 허용한 태그·속성·스타일만 다시 만든다.

export const RICH_BODY_PREFIX = '<!--ms-rich-v1-->';

const ALLOWED_TAGS = new Set([
  'p', 'div', 'span', 'br', 'hr', 'strong', 'b', 'em', 'i', 'u', 's', 'strike', 'del',
  'sub', 'sup', 'h2', 'h3', 'h4', 'blockquote', 'ul', 'ol', 'li', 'a', 'figure', 'figcaption', 'img',
  'pre', 'code', 'table', 'thead', 'tbody', 'tr', 'th', 'td',
]);
const DROP_CONTENT_TAGS = new Set([
  'script', 'style', 'iframe', 'object', 'embed', 'form', 'button', 'input', 'select',
  'textarea', 'svg', 'math', 'template', 'noscript', 'title', 'head', 'link', 'meta',
  'audio', 'video', 'source', 'canvas',
]);
const VOID_TAGS = new Set(['br', 'hr', 'img']);
const BLOCK_TAGS = new Set(['p', 'div', 'h2', 'h3', 'h4', 'blockquote', 'ul', 'ol', 'li', 'figure', 'figcaption', 'pre', 'table', 'tr']);
const FONT_SIZES = new Set([12, 13, 14, 15, 16, 18, 20, 22, 24, 28, 32]);
// 글꼴은 정해진 묶음만 허용한다. 임의 글꼴 이름은 받지 않는다.
const FONT_FAMILIES = new Map([
  ['pretendard', "'Pretendard Variable',Pretendard,-apple-system,sans-serif"],
  ['serif', "Georgia,'Noto Serif KR','Apple SD Gothic Neo',serif"],
  ['mono', "ui-monospace,SFMono-Regular,Menlo,Consolas,monospace"],
  ['rounded', "'Apple SD Gothic Neo','Malgun Gothic',sans-serif"],
]);
const LINE_HEIGHTS = new Set(['1.4', '1.6', '1.8', '2']);
const LETTER_SPACINGS = new Set(['-0.02em', '0', '0.02em', '0.05em']);
const MEDIA_SRC = /^\/api\/portal\/media\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0',
};

export function escapeHtml(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string
  ));
}

function decodeEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, body: string) => {
    const key = body.toLowerCase();
    if (key.startsWith('#x')) {
      const code = Number.parseInt(key.slice(2), 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    }
    if (key.startsWith('#')) {
      const code = Number.parseInt(key.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    }
    return NAMED_ENTITIES[key] ?? whole;
  });
}

function parseAttributes(raw: string): Map<string, string> {
  const attrs = new Map<string, string>();
  const re = /([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>=`]+)))?/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(raw))) {
    const name = match[1].toLowerCase();
    if (!attrs.has(name)) attrs.set(name, decodeEntities(match[2] ?? match[3] ?? match[4] ?? ''));
  }
  return attrs;
}

function safeColor(value: string): string | null {
  const text = value.trim().toLowerCase();
  if (/^#[0-9a-f]{3}$/.test(text) || /^#[0-9a-f]{6}$/.test(text)) return text;
  const rgb = text.match(/^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/);
  if (rgb && rgb.slice(1).every((part) => Number(part) <= 255)) {
    return `rgb(${Number(rgb[1])}, ${Number(rgb[2])}, ${Number(rgb[3])})`;
  }
  return null;
}

function safeStyle(raw: string | undefined): string {
  if (!raw) return '';
  const kept = new Map<string, string>();
  for (const declaration of raw.split(';')) {
    const colon = declaration.indexOf(':');
    if (colon < 0) continue;
    const property = declaration.slice(0, colon).trim().toLowerCase();
    const value = declaration.slice(colon + 1).trim().toLowerCase().replace(/!important$/, '').trim();
    if (property === 'font-size') {
      const size = value.match(/^(\d+(?:\.\d+)?)px$/);
      if (size && FONT_SIZES.has(Math.round(Number(size[1])))) kept.set(property, `${Math.round(Number(size[1]))}px`);
    } else if (property === 'color' || property === 'background-color') {
      const color = safeColor(value);
      if (color && !(property === 'background-color' && (color === '#ffffff' || color === '#fff'))) {
        kept.set(property, color);
      }
    } else if (property === 'text-align' && ['left', 'center', 'right', 'justify'].includes(value)) {
      kept.set(property, value);
    } else if (property === 'font-weight' && ['400', '600', '700', '800', 'bold', 'normal'].includes(value)) {
      kept.set(property, value === 'bold' ? '700' : value === 'normal' ? '400' : value);
    } else if (property === 'font-family') {
      for (const [key, stack] of FONT_FAMILIES) {
        if (value.replace(/\s+/g, '') === stack.toLowerCase().replace(/\s+/g, '')) kept.set(property, stack);
      }
    } else if (property === 'line-height' && LINE_HEIGHTS.has(value)) {
      kept.set(property, value);
    } else if (property === 'letter-spacing' && LETTER_SPACINGS.has(value)) {
      kept.set(property, value);
    } else if (property === 'font-style' && ['italic', 'normal'].includes(value)) {
      kept.set(property, value);
    } else if ((property === 'text-decoration' || property === 'text-decoration-line')) {
      const parts = value.split(/\s+/).filter((part) => ['underline', 'line-through'].includes(part));
      if (parts.length) kept.set('text-decoration', [...new Set(parts)].join(' '));
    }
  }
  return [...kept.entries()].map(([property, value]) => `${property}:${value}`).join(';');
}

function safeHttpsUrl(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    return url.href;
  } catch {
    return null;
  }
}

export function parseVideoUrl(raw: string): { provider: 'youtube' | 'vimeo'; id: string } | null {
  let url: URL;
  try { url = new URL(raw.trim()); } catch { return null; }
  if (url.protocol !== 'https:') return null;
  const host = url.hostname.toLowerCase().replace(/^www\./, '').replace(/^m\./, '');
  if (host === 'youtu.be') {
    const id = url.pathname.split('/').filter(Boolean)[0] ?? '';
    return /^[\w-]{6,20}$/.test(id) ? { provider: 'youtube', id } : null;
  }
  if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    const parts = url.pathname.split('/').filter(Boolean);
    const id = url.searchParams.get('v')
      ?? (['embed', 'shorts', 'live'].includes(parts[0]) ? parts[1] : '');
    return id && /^[\w-]{6,20}$/.test(id) ? { provider: 'youtube', id } : null;
  }
  if (host === 'vimeo.com' || host === 'player.vimeo.com') {
    const id = url.pathname.split('/').filter(Boolean).find((part) => /^\d{5,15}$/.test(part)) ?? '';
    return id ? { provider: 'vimeo', id } : null;
  }
  return null;
}

function videoHtml(provider: string, id: string): string | null {
  if (provider === 'youtube' && /^[\w-]{6,20}$/.test(id)) {
    return `<div class="ms-video" data-video-provider="youtube" data-video-id="${escapeHtml(id)}"><iframe src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}" title="동영상" loading="lazy" referrerpolicy="strict-origin-when-cross-origin" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowfullscreen></iframe></div>`;
  }
  if (provider === 'vimeo' && /^\d{5,15}$/.test(id)) {
    return `<div class="ms-video" data-video-provider="vimeo" data-video-id="${escapeHtml(id)}"><iframe src="https://player.vimeo.com/video/${encodeURIComponent(id)}" title="동영상" loading="lazy" referrerpolicy="strict-origin-when-cross-origin" allow="autoplay; fullscreen; picture-in-picture" allowfullscreen></iframe></div>`;
  }
  return null;
}

export interface SanitizedRichBody {
  html: string;
  text: string;
  mediaTokens: string[];
  hasMedia: boolean;
  hasVideo: boolean;
}

export function sanitizeRichHtml(input: unknown): SanitizedRichBody {
  const source = String(input ?? '').replace(/\u0000/g, '').slice(0, 60000);
  const out: string[] = [];
  const textParts: string[] = [];
  const mediaTokens: string[] = [];
  const stack: string[] = [];
  let hasVideo = false;
  let dropDepth = 0;
  let dropTag = '';

  const closeThrough = (tag: string) => {
    const index = stack.lastIndexOf(tag);
    if (index < 0) return;
    while (stack.length > index) out.push(`</${stack.pop()}>`);
  };
  const appendText = (raw: string) => {
    if (dropDepth) return;
    const text = decodeEntities(raw);
    if (!text) return;
    out.push(escapeHtml(text));
    textParts.push(text);
  };

  // 태그처럼 보이지 않는 < 는 텍스트로 남긴다. 속성 안의 > 도 토큰 경계로 오인하지 않는다.
  const tokenRe = /<!--[\s\S]*?-->|<\/?[a-zA-Z][^<>]*?>|[^<]+|</g;
  let token: RegExpExecArray | null;
  while ((token = tokenRe.exec(source))) {
    const raw = token[0];
    if (!raw.startsWith('<') || raw === '<') { appendText(raw); continue; }
    if (raw.startsWith('<!--')) continue;
    const tagMatch = raw.match(/^<(\/?)\s*([a-zA-Z][\w:-]*)([\s\S]*?)\/?>$/);
    if (!tagMatch) { appendText(raw); continue; }
    const closing = tagMatch[1] === '/';
    const tag = tagMatch[2].toLowerCase();
    const attrRaw = tagMatch[3] ?? '';
    const selfClosing = /\/\s*$/.test(attrRaw);

    if (dropDepth) {
      if (tag === dropTag && closing) dropDepth -= 1;
      else if (tag === dropTag && !closing && !selfClosing && !VOID_TAGS.has(tag)) dropDepth += 1;
      continue;
    }
    if (DROP_CONTENT_TAGS.has(tag)) {
      if (!closing && !selfClosing && !['input', 'link', 'meta', 'embed', 'source'].includes(tag)) {
        dropDepth = 1;
        dropTag = tag;
      }
      continue;
    }
    if (!ALLOWED_TAGS.has(tag)) continue;

    if (closing) {
      if (!VOID_TAGS.has(tag)) closeThrough(tag);
      if (BLOCK_TAGS.has(tag)) textParts.push('\n');
      continue;
    }

    const attrs = parseAttributes(attrRaw);
    // 동영상은 iframe을 받지 않고, 검증한 제공자와 ID로 서버가 다시 만든다.
    if (tag === 'div' && attrs.has('data-video-provider')) {
      const rendered = videoHtml(attrs.get('data-video-provider') ?? '', attrs.get('data-video-id') ?? '');
      if (rendered) {
        out.push(rendered);
        textParts.push('\n동영상\n');
        hasVideo = true;
      }
      if (!selfClosing) { dropDepth = 1; dropTag = 'div'; }
      continue;
    }

    if (tag === 'li' && stack[stack.length - 1] === 'li') closeThrough('li');
    if (['p', 'div', 'h2', 'h3', 'h4', 'blockquote', 'ul', 'ol', 'figure', 'pre', 'table'].includes(tag)
      && ['p', 'h2', 'h3', 'h4'].includes(stack[stack.length - 1])) {
      closeThrough(stack[stack.length - 1]);
    }

    const keptAttrs: string[] = [];
    const style = safeStyle(attrs.get('style'));
    if (style && tag !== 'img' && tag !== 'br' && tag !== 'hr') keptAttrs.push(`style="${escapeHtml(style)}"`);

    if (tag === 'a') {
      const href = safeHttpsUrl(attrs.get('href'));
      if (!href) continue; // 주소가 안전하지 않으면 링크만 벗기고 글자는 남긴다.
      keptAttrs.push(`href="${escapeHtml(href)}"`, 'target="_blank"', 'rel="noopener noreferrer nofollow ugc"');
    }
    if (tag === 'img') {
      const src = attrs.get('src')?.trim() ?? '';
      const media = src.match(MEDIA_SRC);
      if (!media) continue; // 외부 이미지는 받지 않는다. 업로드한 사진만 본문에 넣는다.
      const mediaId = Number(attrs.get('data-media-id') ?? 0);
      keptAttrs.push(`src="${escapeHtml(src)}"`);
      keptAttrs.push(`alt="${escapeHtml((attrs.get('alt') ?? '').slice(0, 160))}"`);
      if (Number.isInteger(mediaId) && mediaId > 0) keptAttrs.push(`data-media-id="${mediaId}"`);
      keptAttrs.push('loading="lazy"');
      mediaTokens.push(media[1].toLowerCase());
      textParts.push('\n사진\n');
    }

    out.push(`<${tag}${keptAttrs.length ? ` ${keptAttrs.join(' ')}` : ''}>`);
    if (BLOCK_TAGS.has(tag)) textParts.push('\n');
    if (!VOID_TAGS.has(tag)) {
      if (selfClosing) out.push(`</${tag}>`);
      else stack.push(tag);
    }
  }
  while (stack.length) out.push(`</${stack.pop()}>`);

  let html = out.join('')
    .replace(/(?:<p>(?:\s|&nbsp;|<br>)*<\/p>\s*){3,}/gi, '<p><br></p><p><br></p>')
    .trim();
  // 표식과 함께 저장해도 본문 한도를 넘지 않게 자르되, 태그 중간에서는 자르지 않는다.
  if (html.length > 30000) html = html.slice(0, 30000).replace(/<[^>]*$/, '');
  const text = textParts.join('')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, 10000);
  return {
    html,
    text,
    mediaTokens: [...new Set(mediaTokens)],
    hasMedia: mediaTokens.length > 0,
    hasVideo,
  };
}

export function storedRichBody(input: unknown): SanitizedRichBody & { stored: string } {
  const sanitized = sanitizeRichHtml(input);
  return { ...sanitized, stored: `${RICH_BODY_PREFIX}${sanitized.html}` };
}

export function isRichBody(value: unknown): boolean {
  return String(value ?? '').startsWith(RICH_BODY_PREFIX);
}

export function richBodyPlainText(value: unknown): string {
  const raw = String(value ?? '');
  if (!isRichBody(raw)) {
    return raw
      .replace(/\[([^\]]+)\]\((https:\/\/[^\s)]+)\)/g, '$1')
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/\*([^*]+)\*/g, '$1')
      .replace(/\s+/g, ' ')
      .trim();
  }
  return sanitizeRichHtml(raw.slice(RICH_BODY_PREFIX.length)).text.replace(/\s+/g, ' ').trim();
}

export function renderStoredBody(value: unknown): string {
  const raw = String(value ?? '');
  if (isRichBody(raw)) {
    // 저장할 때 정제했어도 표시할 때 한 번 더 정제한다.
    return sanitizeRichHtml(raw.slice(RICH_BODY_PREFIX.length)).html;
  }
  return escapeHtml(raw)
    .replace(/\[([^\]]+)\]\((https:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer nofollow ugc">$1</a>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*]+)\*/g, '<em>$1</em>')
    .replace(/\n/g, '<br>');
}

export function editableRichHtml(value: unknown): string {
  const raw = String(value ?? '');
  if (isRichBody(raw)) return sanitizeRichHtml(raw.slice(RICH_BODY_PREFIX.length)).html;
  const paragraphs = raw.split(/\n{2,}/).map((part) => part.trim()).filter(Boolean);
  if (!paragraphs.length) return '<p><br></p>';
  return paragraphs.map((part) => `<p>${escapeHtml(part).replace(/\n/g, '<br>')}</p>`).join('');
}
