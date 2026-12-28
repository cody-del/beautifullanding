// December 10 CRO + speed pass: the rating beside the form, placeholders, the next-step line,
// the mobile bar staying off the form, and the loading order that keeps the hero poster the LCP.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile, stat} from 'node:fs/promises';
import vm from 'node:vm';

const dist = new URL('../dist/', import.meta.url);
const html = await readFile(new URL('index.html', dist), 'utf8');
const head = html.slice(0, html.indexOf('</head>'));
const form = html.slice(html.indexOf('<form id="consultation-form"'), html.indexOf('</form>'));
const mobileBarSource = await readFile(new URL('mobile-bar.js', dist), 'utf8');

test('one Google rating line sits between the form heading and the first field, linked to the reviews', () => {
  const rating = form.slice(form.indexOf('</h2>'), form.indexOf('<input'));
  assert.match(rating, /<p class="form-rating"><a href="#reviews"><span class="form-rating-stars" aria-hidden="true">★★★★★<\/span> 5\.0 on Google · 35 reviews<\/a><\/p>/);
  assert.equal(html.match(/on Google · \d+ reviews/g).length, 1);
  assert.match(html, /<section id="reviews"/);
});

test('the name field has no example name; phone and email keep their examples', () => {
  assert.doesNotMatch(form, /Smith/);
  assert.match(form, /<input id="fullName" name="fullName" type="text" autocomplete="name" maxlength="100"/);
  assert.match(form, /id="phone"[^>]*placeholder="\(260\) 555-0123"/);
  assert.match(form, /id="email"[^>]*placeholder="jane@example.com"/);
});

test('the button is followed by the next step, then the privacy link', () => {
  const afterButton = form.slice(form.indexOf('type="submit"'));
  assert.match(afterButton, /^type="submit" disabled>Get My Free Quote<\/button><p class="form-next-step">We’ll call to arrange your free in-home consultation\.<\/p><p class="hardwood-form-note form-legal">/);
  // The page does offer the free in-home consultation the line promises.
  assert.match(html, /Free in-home consultations throughout our service area/);
});

function mobileBar({observer = true, viewportHeight = 844} = {}) {
  const bar = {hidden: true};
  const quote = {};
  let notify;
  let onResize;
  const visualViewport = {height: viewportHeight, addEventListener(name, fn) { assert.equal(name, 'resize'); onResize = fn; }};
  const window = {innerHeight: 844, visualViewport};
  if (observer) window.IntersectionObserver = true;
  vm.runInNewContext(mobileBarSource, {
    document: {querySelector: selector => ({'.mobile-conversion-bar': bar, '#consultation': quote})[selector]},
    window,
    IntersectionObserver: class {
      constructor(fn, options) { notify = fn; assert.equal(options.rootMargin, '0px 0px 80px 0px'); }
      observe(target) { assert.equal(target, quote); }
    },
  });
  return {
    bar,
    form(visible) { notify([{isIntersecting: visible}]); },
    keyboard(height) { visualViewport.height = height; onResize(); },
  };
}
test('the mobile Call / Free Quote bar is hidden while the form is on screen and returns once it scrolls away', () => {
  assert.match(html, /<nav class="mobile-conversion-bar" aria-label="Quick contact" hidden><a class="mobile-action mobile-action-call"[^]*<a class="mobile-action mobile-action-quote" href="#consultation">Free Quote<\/a><\/nav>/);
  assert.match(html, /<script src="mobile-bar.js" defer><\/script>/);
  const page = mobileBar();
  assert.equal(page.bar.hidden, true);
  page.form(true); assert.equal(page.bar.hidden, true);
  page.form(false); assert.equal(page.bar.hidden, false);
  page.keyboard(400); assert.equal(page.bar.hidden, true);
  page.keyboard(844); assert.equal(page.bar.hidden, false);
  page.form(true); assert.equal(page.bar.hidden, true);
});

test('the mobile bar call link shows the number it dials, so Google call tracking can swap it', async () => {
  const bar = html.slice(html.indexOf('<nav class="mobile-conversion-bar"'), html.indexOf('</nav>', html.indexOf('<nav class="mobile-conversion-bar"')));
  assert.match(bar, /<a class="mobile-action mobile-action-call" href="tel:\+12602226467" aria-label="Call Beautiful Blinds and Shades at \(260\) 222-6467"><svg[^]*<\/svg><span>Call \(260\) 222-6467<\/span><\/a>/);
  assert.match(html, /'phone_conversion_number': '\(260\) 222-6467'/);
  // One line on small phones: the call side sizes to its text and never wraps.
  const css = await readFile(new URL('conversion-layout.css', dist), 'utf8');
  assert.match(css, /\.mobile-conversion-bar \{ grid-template-columns: auto minmax\(0, 1fr\); \}/);
  assert.match(css, /\.mobile-action-call \{ white-space: nowrap; \}/);
});

test('without IntersectionObserver the mobile bar is simply shown', () => {
  assert.equal(mobileBar({observer: false}).bar.hidden, false);
});

test('the hero poster is preloaded at high priority and the clip has no source in the HTML', () => {
  assert.match(head, /<link rel="preload" as="image" href="assets\/hero\/window-treatments-mobile-poster.webp" media="\(max-width:700px\)" fetchpriority="high">/);
  assert.match(head, /<link rel="preload" as="image" href="assets\/hero\/window-treatments-desktop-poster.webp" media="\(min-width:701px\)" fetchpriority="high">/);
  assert.match(html, /<img src="assets\/hero\/window-treatments-desktop-poster.webp" alt="" width="1280" height="720" fetchpriority="high"/);
  assert.match(html, /<video id="hero-video" muted loop playsinline preload="none"[^>]*data-source-mobile="assets\/hero\/window-treatments-mobile.mp4"/);
  assert.doesNotMatch(html.slice(html.indexOf('<video id="hero-video"'), html.indexOf('</video>')), / src=/);
});

test('one render-blocking stylesheet, generated from the part files in cascade order', async () => {
  assert.deepEqual([...head.matchAll(/<link rel="stylesheet" href="([^"]+)">/g)].map(([, href]) => href), ['landing.css']);
  const landing = await readFile(new URL('landing.css', dist), 'utf8');
  const parts = ['styles.css', 'reviews.css', 'gallery.css', 'beautiful.css', 'owner-video.css', 'hero-video.css', 'conversion-layout.css'];
  let expected = `/* Generated by scripts/build-page.py from ${parts.join(', ')}. Edit those files, then rebuild. */\n`;
  for (const name of parts) expected += `/* --- ${name} --- */\n` + (await readFile(new URL(name, dist), 'utf8')).replace(/\n+$/, '') + '\n';
  assert.equal(landing, expected, 'dist/landing.css is stale: run python3 scripts/build-page.py');
});

test('Leaflet, the owner-video poster and the old TTF font are not part of the first load', async () => {
  assert.doesNotMatch(html, /leaflet/);
  const service = await readFile(new URL('service-area.js', dist), 'utf8');
  assert.match(service, /href: 'vendor\/leaflet\/leaflet.css'/);
  assert.match(service, /src: 'vendor\/leaflet\/leaflet.js'/);
  const owner = html.slice(html.indexOf('<video id="owner-video-player"'), html.indexOf('</video>', html.indexOf('<video id="owner-video-player"')));
  assert.doesNotMatch(owner, / poster=/);
  assert.match(owner, /data-poster="assets\/david-fear-video-poster-720.webp"/);
  assert.match(head, /<link rel="preload" as="font" href="assets\/manrope-500.woff2" type="font\/woff2" crossorigin>/);
  for (const asset of ['manrope-400.woff2', 'manrope-500.woff2', 'logo.webp', 'david-fear-video-poster-480.webp', 'david-fear-video-poster-720.webp']) {
    assert.ok((await stat(new URL('assets/' + asset, dist))).size > 1000, asset);
  }
});

test('tracking and the spam check are unchanged in the head', () => {
  assert.match(head, /<script async src="https:\/\/ob.belvionetta.com\/i\/0e13a86f5e1ddc25e31480c0ba4dc8d3.js" class="ct_clicktrue"><\/script>/);
  assert.match(head, /<script async src="https:\/\/www.googletagmanager.com\/gtag\/js\?id=AW-18483436683"><\/script>/);
  assert.match(head, /gtag\('config', 'AW-18483436683'\);gtag\('config', 'AW-18483436683\/u3LoCM_FtaIdEIu5y-1E', \{'phone_conversion_number': '\(260\) 222-6467'\}\);/);
  assert.match(head, /if \(location.hostname === 'go.beautifulblindsandshades.com'\) gtag\('config', 'G-TBE6JC5ZYG'\);/);
  assert.match(head, /<meta name="robots" content="noindex,nofollow">/);
});

test('gallery dots keep their 10 px look but get 24x24 px tap areas that do not overlap (WCAG 2.2 2.5.8)', async () => {
  const css = await readFile(new URL('landing.css', dist), 'utf8');
  const rule = selector => css.match(new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\{([^}]*)\\}`))?.[1] ?? '';
  const dot = rule('.product-motorized-shades .shade-carousel-dot');
  assert.match(dot, /position:relative;width:10px;height:10px/);
  // inset -7 px around a 10 px dot = 24 px; a 14 px gap means two 24 px areas only touch.
  assert.match(rule('.product-motorized-shades .shade-carousel-dot::before'), /content:'';position:absolute;inset:-7px/);
  assert.match(rule('.product-motorized-shades .shade-carousel-dots'), /gap:14px/);
});

// December 12 quick fixes: placeholder contrast, a link back to the main site, a 12 px hero eyebrow.
const luminance = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
  .map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
  .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
const contrast = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };

test('form placeholders reach 4.5:1 on the white field but stay lighter than typed text (WCAG 2.2 1.4.3)', async () => {
  const css = await readFile(new URL('conversion-layout.css', dist), 'utf8');
  const color = css.match(/\.conversion-hero-grid \.hardwood-field input::placeholder \{ color: (#[0-9a-f]{6}); opacity: 1; \}/)?.[1];
  assert.ok(color, 'placeholder rule');
  assert.match(css, /\.conversion-hero-grid \.hardwood-field input \{[^}]*background: #fff;/);
  assert.ok(contrast(color, '#ffffff') >= 4.5, `${color} is ${contrast(color, '#ffffff').toFixed(2)}:1`);
  assert.ok(contrast(color, '#ffffff') < contrast('#262623', '#ffffff') / 2, 'placeholder still reads lighter than typed text');
});

test('the footer links back to the main website, same tab, like the other footer links', () => {
  const footer = html.slice(html.indexOf('<footer'), html.indexOf('</footer>'));
  assert.ok(footer.includes('<a href="/terms-of-service/">Terms of Service</a><a href="https://www.beautifulblindsandshades.com/">beautifulblindsandshades.com</a></div>'));
});

test('the hero eyebrow stays at least 12 px on phones', async () => {
  const css = await readFile(new URL('beautiful.css', dist), 'utf8');
  const sizes = [...css.matchAll(/\.paper-hero-content \.paper-eyebrow\{[^}]*font-size:(\d+)px/g)].map(([, px]) => +px);
  assert.deepEqual(sizes, [13, 12]);
});
