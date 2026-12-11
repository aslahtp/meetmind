import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildJsonLd,
  buildSitemap,
  escapeHtml,
  extractFaq,
  finishHomePage,
  htmlToText,
  logoSprite,
  pageUrl,
  parseLogoLibrary,
  parsePage,
  renderPage,
  sortPages,
  unlinkedFromHome,
  type PageMeta,
} from '../scripts/site-pages';

const META: PageMeta = {
  slug: 'windows',
  order: 2,
  title: 'AI Meeting Notes App for Windows | MeetMind',
  description: 'Free, open-source AI note taker for Windows 10 and 11 that records calls with no bot in the meeting.',
  crumb: 'Windows',
  label: 'MeetMind for Windows',
  summary: 'Install and record on Windows.',
};

// Loosely typed on purpose: some tests pass invalid metadata.
function source(meta: Record<string, unknown>, content = '<h1>Title</h1><p>Body</p>'): string {
  return `<!--\n${JSON.stringify({ ...META, ...meta })}\n-->\n${content}\n`;
}

describe('parsePage', () => {
  it('reads the metadata and the content after it', () => {
    const page = parsePage(source({}), 'windows.html');
    expect(page.slug).toBe('windows');
    expect(page.order).toBe(2);
    expect(page.content).toBe('<h1>Title</h1><p>Body</p>');
  });

  it('rejects a page without metadata', () => {
    expect(() => parsePage('<h1>Title</h1>', 'x.html')).toThrow(/metadata/);
  });

  it('rejects invalid JSON', () => {
    expect(() => parsePage('<!-- { slug: "x" } -->\n<h1>x</h1>', 'x.html')).toThrow(/not valid JSON/);
  });

  it('rejects bad slugs', () => {
    expect(() => parsePage(source({ slug: 'Windows Guide' }), 'x.html')).toThrow(/slug/);
    expect(() => parsePage(source({ slug: '-windows' }), 'x.html')).toThrow(/slug/);
  });

  it('rejects titles and descriptions search results would cut or that are too thin', () => {
    expect(() => parsePage(source({ title: 'x'.repeat(66) }), 'x.html')).toThrow(/title is 66/);
    expect(() => parsePage(source({ description: 'Too short.' }), 'x.html')).toThrow(/description/);
    expect(() => parsePage(source({ description: 'x'.repeat(161) }), 'x.html')).toThrow(/description is 161/);
  });

  it('rejects missing fields and a non-numeric order', () => {
    expect(() => parsePage(source({ label: '' }), 'x.html')).toThrow(/"label"/);
    expect(() => parsePage(source({ order: '1' }), 'x.html')).toThrow(/"order"/);
  });

  it('needs exactly one h1', () => {
    expect(() => parsePage(source({}, '<p>No heading</p>'), 'x.html')).toThrow(/<h1>/);
    expect(() => parsePage(source({}, '<h1>a</h1><h1 class="x">b</h1>'), 'x.html')).toThrow(/more than one/);
  });
});

describe('renderPage', () => {
  const layout =
    '<title>{{title}}</title><meta content="{{description}}"><link href="{{url}}">' +
    '<script>{{jsonLd}}</script><style>{{css}}</style><b>{{crumb}}</b>{{content}}<ul>{{related}}</ul>' +
    '<nav>{{footerGuides}}</nav><time>{{dateModified}}</time>';
  const other: PageMeta = { ...META, slug: 'mac', order: 1, label: 'Mac & more', summary: 'macOS <beta>' };

  it('fills every placeholder and links the other guides', () => {
    const page = { ...parsePage(source({}), 'windows.html') };
    const html = renderPage(layout, ' body{} ', page, [other, page], '2026-11-18');
    expect(html).not.toMatch(/\{\{\w+\}\}/);
    expect(html).toContain('<link href="https://aslahtp.github.io/meetmind/windows/">');
    expect(html).toContain('<style>body{}</style>');
    expect(html).toContain('<a href="/meetmind/mac/"><strong>Mac &amp; more</strong><span>macOS &lt;beta&gt;</span></a>');
    // Related cards leave out the page itself; the footer marks it as current.
    expect(html).not.toContain('<a href="/meetmind/windows/"><strong>');
    expect(html).toContain('<a href="/meetmind/windows/" aria-current="page">');
    expect(html).toContain('<time>2026-11-18</time>');
  });

  it("doesn't expand placeholder-like text inside the content", () => {
    const page = parsePage(source({}, '<h1>T</h1><p>{{title}}</p>'), 'x.html');
    expect(renderPage(layout, '', page, [page], '2026-11-18')).toContain('<p>{{title}}</p>');
  });

  it('fails on an unknown placeholder', () => {
    const page = parsePage(source({}), 'x.html');
    expect(() => renderPage('{{nope}}', '', page, [page], '2026-11-18')).toThrow(/\{\{nope\}\}/);
  });
});

describe('buildJsonLd', () => {
  it('describes the page and its breadcrumb, linked to the home page entities', () => {
    const graph = JSON.parse(buildJsonLd(META, '2026-11-18')) as { '@graph': Record<string, unknown>[] };
    const [webPage, breadcrumb] = graph['@graph'];
    expect(webPage['@type']).toBe('WebPage');
    expect(webPage.url).toBe(pageUrl('windows'));
    expect(webPage.about).toEqual({ '@id': 'https://aslahtp.github.io/meetmind/#app' });
    expect(breadcrumb['@type']).toBe('BreadcrumbList');
    expect(breadcrumb.itemListElement).toHaveLength(2);
  });

  it('never closes the script element early', () => {
    expect(buildJsonLd({ ...META, title: 'a </script> b' }, '2026-11-18')).not.toContain('</script>');
  });
});

describe('FAQ structured data', () => {
  const faqHtml =
    '<details open><summary>Is it <em>free</em>?<span class="pm" aria-hidden="true"><svg class="icon"><use href="#i-plus" /></svg></span></summary>' +
    '<div class="answer"><p>Yes &amp; open source. See <a href="x/">the guide</a>.</p></div></details>' +
    '<details><summary>Where?</summary>\n<p>On your PC (no server) \u203a Storage.</p></details>';

  it('reads each question and answer as plain text', () => {
    expect(extractFaq(faqHtml)).toEqual([
      { question: 'Is it free?', answer: 'Yes & open source. See the guide.' },
      { question: 'Where?', answer: 'On your PC (no server) \u203a Storage.' },
    ]);
  });

  it('rejects an entry with no summary or no answer, and unknown entities', () => {
    expect(() => extractFaq('<details><p>x</p></details>')).toThrow(/no <summary>/);
    expect(() => extractFaq('<details><summary>Q?</summary></details>')).toThrow(/needs a question and an answer/);
    expect(() => htmlToText('a &bogus; b')).toThrow(/Unknown HTML entity/);
    expect(htmlToText('&#8217;&#x2019;&rsaquo;&nbsp;x')).toBe('\u2019\u2019\u203a x');
  });

  it('adds an FAQPage to a guide only when it has questions', () => {
    const plain = JSON.parse(buildJsonLd(META, '2026-11-18')) as { '@graph': Record<string, unknown>[] };
    expect(plain['@graph'].map((n) => n['@type'])).toEqual(['WebPage', 'BreadcrumbList']);
    const withFaq = JSON.parse(buildJsonLd(META, '2026-11-18', extractFaq(faqHtml))) as {
      '@graph': Array<Record<string, unknown> & { mainEntity?: Array<{ name: string; acceptedAnswer: { text: string } }> }>;
    };
    const faq = withFaq['@graph'][2];
    expect(faq['@type']).toBe('FAQPage');
    expect(faq.isPartOf).toEqual({ '@id': `${pageUrl('windows')}#webpage` });
    expect(faq.mainEntity?.[0]).toMatchObject({ name: 'Is it free?', acceptedAnswer: { text: 'Yes & open source. See the guide.' } });
  });
});

describe('logos', () => {
  const library = parseLogoLibrary(
    '<svg><!-- Sources, no notice --><!-- MIT License: keep this notice -->' +
      '<symbol id="l-a" viewBox="0 0 24 24"><path d="M1"/></symbol>' +
      '<symbol id="l-b" viewBox="0 0 24 24"><path d="M2"/></symbol>' +
      '<symbol id="l-c" viewBox="0 0 24 24"><path d="M3"/></symbol></svg>',
  );

  it('reads the symbols and only the licence notice', () => {
    expect([...library.symbols.keys()]).toEqual(['l-a', 'l-b', 'l-c']);
    expect(library.notice).toBe('<!-- MIT License: keep this notice -->');
    expect(() => parseLogoLibrary('<symbol id="l-a"></symbol><symbol id="l-a"></symbol>')).toThrow(/twice/);
  });

  it("copies only the marks a page uses and doesn't define itself, in library order", () => {
    const html = '<symbol id="l-b"></symbol><use href="#l-c" /><use href="#l-a" /><use href="#l-b" /><use href="#i-plus" />';
    const sprite = logoSprite(html, library);
    expect(sprite.startsWith('<!-- MIT License')).toBe(true);
    expect(sprite.indexOf('id="l-a"')).toBeLessThan(sprite.indexOf('id="l-c"'));
    expect(sprite).not.toContain('id="l-b"');
    expect(logoSprite('<use href="#i-plus" />', library)).toBe('');
  });

  it('fails on a mark the library lacks', () => {
    expect(() => logoSprite('<use href="#l-nope" />', library)).toThrow(/#l-nope/);
  });

  it('finishes the home page: logos and FAQ structured data at their markers', () => {
    const home =
      '<head><!-- faq-jsonld: here --></head><svg><!-- logos: here --></svg><use href="#l-a" />' +
      '<details><summary>Q?</summary><p>A.</p></details>';
    const done = finishHomePage(home, library);
    expect(done).toContain('<symbol id="l-a"');
    expect(done).not.toContain('id="l-b"');
    expect(done).toContain('"@type": "FAQPage"');
    expect(done).toContain('"name": "Q?"');
    expect(() => finishHomePage(home.replace('<!-- logos: here -->', ''), library)).toThrow(/logos marker/);
    expect(() => finishHomePage('<!-- faq-jsonld: x --><!-- logos: x -->', library)).toThrow(/no FAQ/);
  });
});

describe('helpers', () => {
  it('escapes HTML', () => {
    expect(escapeHtml(`<a href="x">Tom & Jerry's</a>`)).toBe('&lt;a href=&quot;x&quot;&gt;Tom &amp; Jerry&#39;s&lt;/a&gt;');
  });

  it('sorts by order, then slug', () => {
    const pages = [
      { ...META, slug: 'b', order: 2 },
      { ...META, slug: 'a', order: 2 },
      { ...META, slug: 'c', order: 1 },
    ];
    expect(sortPages(pages).map((p) => p.slug)).toEqual(['c', 'a', 'b']);
  });

  it('builds a sitemap', () => {
    const xml = buildSitemap([{ loc: 'https://aslahtp.github.io/meetmind/', lastmod: '2026-11-18' }]);
    expect(xml).toContain('<loc>https://aslahtp.github.io/meetmind/</loc>');
    expect(xml).toContain('<lastmod>2026-11-18</lastmod>');
    expect(xml.startsWith('<?xml')).toBe(true);
  });

  it('finds guides the home page does not link to', () => {
    const pages = [META, { ...META, slug: 'mac' }, { ...META, slug: 'linux' }];
    expect(unlinkedFromHome('<a href="windows/">W</a><a href="/meetmind/mac/">M</a>', pages)).toEqual(['linux']);
  });
});

describe('site/pages', () => {
  // The real guide pages must all pass the checks the site build applies.
  const dir = path.join(__dirname, '..', 'site', 'pages');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.html') && !f.startsWith('_'));
  const pages = files.map((f) => parsePage(fs.readFileSync(path.join(dir, f), 'utf8'), f));

  it('parses every guide with a unique slug and order', () => {
    expect(pages.length).toBeGreaterThan(0);
    expect(new Set(pages.map((p) => p.slug)).size).toBe(pages.length);
    expect(new Set(pages.map((p) => p.order)).size).toBe(pages.length);
  });

  it('is linked from the home page', () => {
    const home = fs.readFileSync(path.join(__dirname, '..', 'site', 'index.html'), 'utf8');
    expect(unlinkedFromHome(home, pages)).toEqual([]);
  });

  it('renders with the real layout and logos, with FAQ data matching each visible FAQ', () => {
    const root = path.join(__dirname, '..', 'site');
    const layout = fs.readFileSync(path.join(dir, '_layout.html'), 'utf8');
    const library = parseLogoLibrary(fs.readFileSync(path.join(root, 'logos.svg'), 'utf8'));
    for (const page of pages) {
      const html = renderPage(layout, '', page, pages, '2026-12-11', library);
      expect(html, page.slug).not.toMatch(/\{\{\w+\}\}/);
      const faq = extractFaq(page.content);
      expect(faq.length, `${page.slug} has an FAQ`).toBeGreaterThan(0);
      expect(html).toContain(JSON.stringify(faq[0].question));
    }
    const home = finishHomePage(fs.readFileSync(path.join(root, 'index.html'), 'utf8'), library);
    expect(home).toContain('"@type": "FAQPage"');
    expect(home).toContain('<symbol id="l-ollama"');
  });

  it('only links to guides that exist', () => {
    const slugs = new Set(pages.map((p) => p.slug));
    for (const page of pages) {
      for (const [, slug] of page.content.matchAll(/href="\/meetmind\/([a-z0-9-]+)\/"/g)) {
        expect(slugs, `${page.slug} links to /meetmind/${slug}/`).toContain(slug);
      }
    }
  });
});
