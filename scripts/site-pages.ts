/**
 * Pure helpers behind scripts/build-site-pages.ts: parse a guide page from site/pages/, wrap it in
 * the shared layout, and build the sitemap. Kept free of file and git access so tests/ can cover it.
 *
 * A guide page is an HTML fragment that starts with its metadata as JSON in a comment:
 *
 *   <!--
 *   { "slug": "windows", "order": 5, "title": "…", "description": "…", "crumb": "Windows",
 *     "label": "MeetMind for Windows", "summary": "…" }
 *   -->
 *   <section>…</section>
 *
 * and is published at https://aslahtp.github.io/meetmind/<slug>/.
 *
 * Brand marks live once, in site/logos.svg; each page (the home page included) gets only the symbols
 * its <use href="#l-…"> references name. FAQ structured data is built from each page's visible
 * <details> questions, so the two can't drift apart.
 */

export const SITE_URL = 'https://aslahtp.github.io/meetmind/';

/** Google shows roughly 60 characters of a title and 155–160 of a description. */
export const TITLE_MAX = 65;
export const DESCRIPTION_MIN = 70;
export const DESCRIPTION_MAX = 160;

export interface PageMeta {
  /** URL path segment: lowercase letters, digits and hyphens. */
  slug: string;
  /** Position in the footer and "More guides" lists. */
  order: number;
  /** <title>, also og:title and the WebPage name. */
  title: string;
  /** Meta description, also og:description. */
  description: string;
  /** Last breadcrumb item. */
  crumb: string;
  /** Link text in other pages' footers and "More guides" cards. */
  label: string;
  /** One line under the label in "More guides" cards. */
  summary: string;
}

export interface SitePage extends PageMeta {
  content: string;
}

const FRONT_MATTER = /^\s*<!--\s*(\{[\s\S]*?\})\s*-->\s*/;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function requireString(meta: Record<string, unknown>, key: keyof PageMeta, file: string): string {
  const value = meta[key];
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`${file}: "${key}" must be a non-empty string`);
  }
  return value.trim();
}

/** Reads a guide page's metadata and content, checking the fields search results depend on. */
export function parsePage(source: string, file: string): SitePage {
  const match = FRONT_MATTER.exec(source);
  if (!match) throw new Error(`${file}: must start with its metadata as JSON in an HTML comment`);
  let raw: unknown;
  try {
    raw = JSON.parse(match[1]);
  } catch (err) {
    throw new Error(`${file}: metadata is not valid JSON (${err instanceof Error ? err.message : String(err)})`);
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error(`${file}: metadata must be a JSON object`);
  }
  const meta = raw as Record<string, unknown>;

  const slug = requireString(meta, 'slug', file);
  if (!SLUG.test(slug)) throw new Error(`${file}: slug "${slug}" must be lowercase words joined by hyphens`);
  const order = meta.order;
  if (typeof order !== 'number' || !Number.isFinite(order)) throw new Error(`${file}: "order" must be a number`);
  const title = requireString(meta, 'title', file);
  if (title.length > TITLE_MAX) {
    throw new Error(`${file}: title is ${title.length} characters; keep it to ${TITLE_MAX} so search results show it whole`);
  }
  const description = requireString(meta, 'description', file);
  if (description.length < DESCRIPTION_MIN || description.length > DESCRIPTION_MAX) {
    throw new Error(
      `${file}: description is ${description.length} characters; keep it between ${DESCRIPTION_MIN} and ${DESCRIPTION_MAX}`,
    );
  }

  const content = source.slice(match[0].length).trim();
  if (!/<h1[\s>]/.test(content)) throw new Error(`${file}: content needs an <h1>`);
  if ((content.match(/<h1[\s>]/g) ?? []).length > 1) throw new Error(`${file}: content has more than one <h1>`);

  return {
    slug,
    order,
    title,
    description,
    crumb: requireString(meta, 'crumb', file),
    label: requireString(meta, 'label', file),
    summary: requireString(meta, 'summary', file),
    content,
  };
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function pageUrl(slug: string): string {
  return `${SITE_URL}${slug}/`;
}

/** One visible FAQ entry: a <details> element's <summary> and the text after it. */
export interface FaqEntry {
  question: string;
  answer: string;
}

const ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', mdash: '—', ndash: '–', hellip: '…',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', lsaquo: '‹', rsaquo: '›', middot: '·', times: '×', rarr: '→',
};

/** Plain text of an HTML fragment: tags removed, entities decoded, whitespace collapsed. */
export function htmlToText(html: string): string {
  return html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
      if (code[0] !== '#') {
        const char = ENTITIES[code];
        if (char === undefined) throw new Error(`Unknown HTML entity ${whole}; use the character or add it to ENTITIES`);
        return char;
      }
      const n = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return String.fromCodePoint(n);
    })
    .replace(/\s+/g, ' ')
    .replace(/ ([.,;:!?)])/g, '$1')
    .replace(/\( /g, '(')
    .trim();
}

/** The questions and answers of every <details> in a page, in order. */
export function extractFaq(html: string): FaqEntry[] {
  const entries: FaqEntry[] = [];
  for (const [, inner] of html.matchAll(/<details\b[^>]*>([\s\S]*?)<\/details>/g)) {
    const summary = /<summary\b[^>]*>([\s\S]*?)<\/summary>/.exec(inner);
    if (!summary) throw new Error('A <details> element has no <summary>');
    // The plus/minus badge is decoration, not part of the question.
    const question = htmlToText(summary[1].replace(/<span class="pm"[\s\S]*?<\/span>/g, ''));
    const answer = htmlToText(inner.slice(summary.index + summary[0].length));
    if (!question || !answer) throw new Error(`FAQ entry "${question || '(no question)'}" needs a question and an answer`);
    entries.push({ question, answer });
  }
  return entries;
}

/** schema.org FAQPage for a page's visible FAQ, linked to the page by @id. */
export function faqPageSchema(url: string, faq: readonly FaqEntry[]): Record<string, unknown> {
  return {
    '@type': 'FAQPage',
    '@id': `${url}#faq`,
    isPartOf: { '@id': `${url}#webpage` },
    mainEntity: faq.map((entry) => ({
      '@type': 'Question',
      name: entry.question,
      acceptedAnswer: { '@type': 'Answer', text: entry.answer },
    })),
  };
}

/** JSON for a <script type="application/ld+json"> element; "</" can't appear inside one. */
function scriptJson(value: unknown): string {
  return JSON.stringify(value, null, 2).replace(/<\//g, '<\\/');
}

/** WebPage + BreadcrumbList (+ FAQPage when the page has an FAQ), linked by @id to the home page entities. */
export function buildJsonLd(page: PageMeta, dateModified: string, faq: readonly FaqEntry[] = []): string {
  const url = pageUrl(page.slug);
  const graph = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebPage',
        '@id': `${url}#webpage`,
        url,
        name: page.title,
        description: page.description,
        inLanguage: 'en',
        isPartOf: { '@id': `${SITE_URL}#website` },
        about: { '@id': `${SITE_URL}#app` },
        author: { '@id': `${SITE_URL}#author` },
        breadcrumb: { '@id': `${url}#breadcrumb` },
        primaryImageOfPage: { '@type': 'ImageObject', url: `${SITE_URL}og-image.png` },
        dateModified,
      },
      {
        '@type': 'BreadcrumbList',
        '@id': `${url}#breadcrumb`,
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'MeetMind', item: SITE_URL },
          { '@type': 'ListItem', position: 2, name: page.crumb, item: url },
        ],
      },
      ...(faq.length ? [faqPageSchema(url, faq)] : []),
    ],
  };
  return scriptJson(graph);
}

/** Brand-mark symbols from site/logos.svg by id, and the licence notice that travels with them. */
export interface LogoLibrary {
  notice: string;
  symbols: Map<string, string>;
}

export function parseLogoLibrary(svg: string): LogoLibrary {
  const symbols = new Map<string, string>();
  for (const match of svg.matchAll(/<symbol\s+id="([^"]+)"[\s\S]*?<\/symbol>/g)) {
    if (symbols.has(match[1])) throw new Error(`site/logos.svg defines #${match[1]} twice`);
    symbols.set(match[1], match[0]);
  }
  // Every comment that names a licence goes into each page that uses a mark.
  const notice = [...svg.matchAll(/<!--[\s\S]*?-->/g)]
    .map((m) => m[0])
    .filter((c) => /licen[cs]e/i.test(c))
    .join('\n');
  return { notice, symbols };
}

/**
 * The <symbol>s a page needs: every #l-… id its <use> elements reference that the page doesn't define
 * itself, in the library's order. Fails on an id the library doesn't have, so a typo can't ship as an
 * empty box.
 */
export function logoSprite(html: string, library: LogoLibrary): string {
  const defined = new Set([...html.matchAll(/<symbol\s+id="([^"]+)"/g)].map((m) => m[1]));
  const used = new Set([...html.matchAll(/href="#(l-[a-z0-9-]+)"/g)].map((m) => m[1]).filter((id) => !defined.has(id)));
  const missing = [...used].filter((id) => !library.symbols.has(id));
  if (missing.length) throw new Error(`No logo for ${missing.map((id) => `#${id}`).join(', ')} in site/logos.svg`);
  const symbols = [...library.symbols].filter(([id]) => used.has(id)).map(([, symbol]) => symbol);
  return symbols.length ? [library.notice, ...symbols].filter(Boolean).join('\n') : '';
}

/** Marks where the home page's sprite takes the logos and its head the FAQ structured data. */
export const LOGOS_MARKER = /<!-- logos:[^>]*-->/;
export const FAQ_JSONLD_MARKER = /<!-- faq-jsonld:[^>]*-->/;

function replaceMarker(html: string, marker: RegExp, value: string, what: string): string {
  const count = (html.match(new RegExp(marker.source, 'g')) ?? []).length;
  if (count !== 1) throw new Error(`The home page needs exactly one ${what} marker, found ${count}`);
  return html.replace(marker, () => value);
}

/** The built home page with its brand marks and FAQ structured data filled in. */
export function finishHomePage(html: string, library: LogoLibrary): string {
  const faq = extractFaq(html);
  if (!faq.length) throw new Error('The home page has no FAQ');
  const withFaq = replaceMarker(
    html,
    FAQ_JSONLD_MARKER,
    `<script type="application/ld+json">\n${scriptJson({ '@context': 'https://schema.org', ...faqPageSchema(SITE_URL, faq) })}\n  </script>`,
    'FAQ structured data',
  );
  return replaceMarker(withFaq, LOGOS_MARKER, logoSprite(withFaq, library), 'logos');
}

export function sortPages<T extends PageMeta>(pages: readonly T[]): T[] {
  return [...pages].sort((a, b) => a.order - b.order || a.slug.localeCompare(b.slug));
}

/** Fills the layout's {{placeholders}} for one page; `pages` is every guide, in display order. */
export function renderPage(
  layout: string,
  css: string,
  page: SitePage,
  pages: readonly PageMeta[],
  dateModified: string,
  library: LogoLibrary = { notice: '', symbols: new Map() },
): string {
  const related = pages
    .filter((p) => p.slug !== page.slug)
    .map(
      (p) =>
        `          <li><a href="/meetmind/${p.slug}/"><strong>${escapeHtml(p.label)}</strong>` +
        `<span>${escapeHtml(p.summary)}</span></a></li>`,
    )
    .join('\n');
  const footerGuides = pages
    .map((p) =>
      p.slug === page.slug
        ? `        <a href="/meetmind/${p.slug}/" aria-current="page">${escapeHtml(p.label)}</a>`
        : `        <a href="/meetmind/${p.slug}/">${escapeHtml(p.label)}</a>`,
    )
    .join('\n');

  const values: Record<string, string> = {
    title: escapeHtml(page.title),
    description: escapeHtml(page.description),
    url: pageUrl(page.slug),
    crumb: escapeHtml(page.crumb),
    dateModified,
    jsonLd: buildJsonLd(page, dateModified, extractFaq(page.content)),
    logos: logoSprite(layout + page.content, library),
    css: css.trim(),
    content: page.content,
    related,
    footerGuides,
  };
  // One pass, so text inside a value (such as the CSS or content) is never read as a placeholder.
  const html = layout.replace(/\{\{(\w+)\}\}/g, (whole, key: string) => {
    if (!(key in values)) throw new Error(`Layout has an unknown placeholder ${whole}`);
    return values[key];
  });
  return html;
}

export interface SitemapEntry {
  loc: string;
  lastmod: string;
}

export function buildSitemap(entries: readonly SitemapEntry[]): string {
  const urls = entries
    .map((e) => `  <url>\n    <loc>${escapeHtml(e.loc)}</loc>\n    <lastmod>${e.lastmod}</lastmod>\n  </url>`)
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}

/** Guides the home page doesn't link to; every guide needs at least one link from it. */
export function unlinkedFromHome(homeHtml: string, pages: readonly PageMeta[]): string[] {
  return pages
    .filter((p) => !homeHtml.includes(`href="${p.slug}/"`) && !homeHtml.includes(`href="/meetmind/${p.slug}/"`))
    .map((p) => p.slug);
}
