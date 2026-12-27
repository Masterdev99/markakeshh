/**
 * Sanitizes HTML email bodies before rendering.
 *
 * SECURITY-CRITICAL: This is the XSS boundary for rendering third-party HTML
 * email content. It is rendered via dangerouslySetInnerHTML, so anything that
 * survives here runs in the app's own origin.
 *
 * Implementation: DOMPurify (a mature, audited allowlist sanitizer) rather
 * than a hand-rolled walker. On top of DOMPurify's defaults we add, via hooks:
 *   1. `<base href>` resolution — DOMPurify strips <base>, so relative
 *      link/image URLs would otherwise resolve against THIS app's origin.
 *   2. Stripping `position` / `z-index` from inline styles — an email that
 *      sets position:fixed/sticky escapes normal flow and can paint over the
 *      app's own chrome (menus, buttons, the list/reading-pane resizer).
 *      (`<style>` is forbidden entirely for the same reason — see FORBID_TAGS.)
 *   3. Safe link targets — target=_blank + rel=noopener noreferrer.
 *   4. Remote-image blocking (opt-out) — http(s) <img> are neutralised and
 *      their real URL parked on data-blocked-src, so tracking pixels don't
 *      fire and the sender doesn't learn the reader's IP on open. Inline
 *      cid:/data: images are left alone. The reader reveals remote images
 *      per-message via a "Show images" control (see hasBlockedImages()).
 */

import DOMPurify from 'dompurify';

// CSS properties stripped from inline `style` attributes. `position` lets an
// email set position:fixed/sticky, escaping normal document flow and painting
// relative to the viewport — a stray element from an email body could end up
// covering real app chrome regardless of DOM nesting. `z-index` only matters
// paired with a positioning scheme, so stripping both closes the escape.
// Ordinary formatting (colors, fonts, borders, table/box layout) needs neither.
const FORBIDDEN_STYLE_PROPS = new Set(['position', 'z-index']);

function sanitizeStyleValue(value: string): string {
  return value
    .split(';')
    .filter((decl) => {
      const prop = decl.split(':')[0]?.trim().toLowerCase();
      return prop && !FORBIDDEN_STYLE_PROPS.has(prop);
    })
    .join(';');
}

// A 1x1 transparent GIF — stands in for a blocked remote image so the layout
// doesn't show a broken-image icon. The real URL lives on data-blocked-src
// until the reader opts to load it.
const BLANK_PIXEL =
  'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';

const REMOTE_URL_RE = /^https?:\/\//i;

// Per-call state read by the hooks below. Safe because JS is single-threaded
// and these are set immediately before the synchronous DOMPurify.sanitize()
// call and cleared immediately after.
let currentBaseHref: string | null = null;
let currentAllowRemoteImages = false;

DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  const el = node as Element;
  const tag = el.tagName?.toLowerCase();

  // (1) Resolve relative href/src against the captured <base href>.
  if (currentBaseHref) {
    for (const attr of ['href', 'src'] as const) {
      const raw = el.getAttribute(attr);
      if (raw && !/^([a-z][a-z0-9+.-]*:|#|\/\/)/i.test(raw)) {
        try {
          el.setAttribute(attr, new URL(raw, currentBaseHref).href);
        } catch {
          /* leave as-is if unresolvable */
        }
      }
    }
  }

  // (2) Strip positioning from inline styles.
  if (el.hasAttribute('style')) {
    el.setAttribute('style', sanitizeStyleValue(el.getAttribute('style') || ''));
  }

  // (3) Force external links to open safely.
  if (tag === 'a') {
    el.setAttribute('target', '_blank');
    el.setAttribute('rel', 'noopener noreferrer');
  }

  // (4) Block remote images by default.
  if (tag === 'img' && !currentAllowRemoteImages) {
    const src = el.getAttribute('src') || '';
    if (REMOTE_URL_RE.test(src)) {
      el.setAttribute('data-blocked-src', src);
      el.setAttribute('src', BLANK_PIXEL);
    }
    const srcset = el.getAttribute('srcset');
    if (srcset) {
      el.setAttribute('data-blocked-srcset', srcset);
      el.removeAttribute('srcset');
    }
  }
});

export interface SanitizeOptions {
  /** When true, remote (http/https) images are left intact instead of being
   * blocked. Driven per-message by the reader's "Show images" choice. */
  allowRemoteImages?: boolean;
}

export function sanitizeHtml(html: string, opts?: SanitizeOptions): string {
  if (!html) return '';

  // Capture <base href> before DOMPurify discards the <base> element, so
  // relative links/images can still resolve to the sender's site rather than
  // silently pointing at this app's own origin.
  let baseHref: string | null = null;
  try {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const rawBase = doc.head.querySelector('base')?.getAttribute('href')?.trim() || null;
    baseHref = rawBase && /^https?:\/\//i.test(rawBase) ? rawBase : null;
  } catch {
    /* no base href */
  }

  currentBaseHref = baseHref;
  currentAllowRemoteImages = opts?.allowRemoteImages ?? false;
  try {
    return DOMPurify.sanitize(html, {
      // Forbid <style> outright: scoped to this div it would still let an
      // email's CSS (and @keyframes / positioned rules) bleed into app chrome.
      FORBID_TAGS: ['style'],
      // Keep our custom marker + target attribute through the allowlist.
      ADD_ATTR: ['target', 'data-blocked-src', 'data-blocked-srcset'],
    });
  } finally {
    currentBaseHref = null;
    currentAllowRemoteImages = false;
  }
}

/** True if sanitizeHtml() neutralised at least one remote image in `html`
 * (i.e. a "Show images" prompt is worth showing for this message). */
export function hasBlockedImages(sanitizedHtml: string): boolean {
  return sanitizedHtml.includes('data-blocked-src');
}

/**
 * Escape a string for safe insertion as HTML text content.
 */
export function escHtml(str: string): string {
  const div = document.createElement('div');
  div.textContent = str || '';
  return div.innerHTML;
}

/**
 * Flattens an email body (HTML or plain text) into whitespace-collapsed
 * plain text, for use in previews (e.g. the Telegram rule-notification body).
 *
 * Uses a real DOM parse rather than a `<[^>]+>` regex strip: a regex both
 * leaves HTML entities (&nbsp;, &rsquo;, &amp;, &#39;, curly-quote entities,
 * etc.) behind as literal text — which is what produced garbled special
 * characters/unicode in notifications — and can eat legitimate plain-text
 * content that merely contains angle brackets (e.g. "3 < 5 > 2" matches
 * `<[^>]+>` and gets silently deleted). Parsing as a DOM decodes entities
 * for free and only strips things that are actually markup.
 */
export function htmlToPlainText(content: string, contentType?: string): string {
  if (!content) return '';
  if (contentType === 'text') return content.replace(/\s+/g, ' ').trim();
  try {
    const doc = new DOMParser().parseFromString(content, 'text/html');
    doc.querySelectorAll('script, style').forEach((el) => el.remove());
    return (doc.body?.textContent || '').replace(/\s+/g, ' ').trim();
  } catch {
    return content
      .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }
}
