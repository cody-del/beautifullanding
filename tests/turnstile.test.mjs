import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {verifyHuman, SITEVERIFY_URL, TOKEN_FIELD} from '../netlify/lib/turnstile.mjs';
import {createConsultationHandler} from '../netlify/lib/consultation-http.mjs';
import {tokenOriginProblem} from '../netlify/lib/turnstile.mjs';

const clientSource = readFileSync(new URL('../dist/form.js', import.meta.url), 'utf8');
const LIVE_HOSTS = ['go.beautifulblindsandshades.com'];
const LIVE_SITE_KEY = '0x4AAAAAAF2px4kB-syt0wNp';

// The secret is passed explicitly, so a build's real TURNSTILE_SECRET_KEY is never read.
const env = {TURNSTILE_SECRET_KEY: 'test-secret-not-real'};
// Answers siteverify with `answer` and records what was asked.
function cloudflare(answer) {
  const calls = [];
  const fetcher = async (url, init) => {
    calls.push({url, body: new URLSearchParams(init.body)});
    if (answer instanceof Error) throw answer;
    if (answer instanceof Response) return answer;
    return Response.json(answer);
  };
  return {calls, fetcher};
}

test('without a secret the check is off and Cloudflare is not called', async () => {
  const {calls, fetcher} = cloudflare({success: false});
  assert.equal(await verifyHuman(undefined, '1.2.3.4', {fetcher, env: {}}), true);
  assert.equal(await verifyHuman(undefined, '1.2.3.4', {fetcher, env: {TURNSTILE_SECRET_KEY: ' '}}), true);
  assert.equal(calls.length, 0);
});

test('a token Cloudflare accepts passes, sent with the secret and the visitor IP', async () => {
  const {calls, fetcher} = cloudflare({success: true, hostname: 'www.beautifulblindsandshades.com'});
  assert.equal(await verifyHuman('token-1', '1.2.3.4', {fetcher, env}), true);
  assert.equal(calls[0].url, SITEVERIFY_URL);
  assert.deepEqual(Object.fromEntries(calls[0].body), {secret: 'test-secret-not-real', response: 'token-1', remoteip: '1.2.3.4'});
  await verifyHuman('token-1', 'unknown', {fetcher, env});
  assert.equal(calls[1].body.has('remoteip'), false);
});

test('missing, oversized or refused tokens fail', async () => {
  const {calls, fetcher} = cloudflare({success: false, 'error-codes': ['invalid-input-response']});
  for (const token of [undefined, '', 42, 'x'.repeat(2049)]) assert.equal(await verifyHuman(token, 'ip', {fetcher, env}), false);
  assert.equal(calls.length, 0);
  assert.equal(await verifyHuman('forged', 'ip', {fetcher, env}), false);
});

test('Cloudflare unreachable, timing out, failing or not answering JSON lets the lead through', async () => {
  for (const answer of [new Error('down'), new DOMException('timed out', 'TimeoutError'), new Response('busy', {status: 503}), new Response('<html>')]) {
    const {fetcher} = cloudflare(answer);
    assert.equal(await verifyHuman('token-1', 'ip', {fetcher, env}), true);
  }
});

const origin = 'https://go.beautifulblindsandshades.com';
const lead = {website: '', fullName: 'Jane Smith', phone: '(260) 555-0123', email: 'jane@example.com', elapsedMs: 20000, smsOptIn: false};
const post = handle => handle(new Request(`${origin}/api/consultation`, {
  method: 'POST', headers: {Origin: origin, 'Content-Type': 'application/json'},
  body: JSON.stringify({...lead, [TOKEN_FIELD]: 'token-1'}),
}), {ip: '203.0.113.7'});

test('a refused check never reaches GHL and tells the visitor to call', async () => {
  const seen = [];
  const response = await post(createConsultationHandler(async data => { seen.push(data); return {status: 200, body: {success: true}}; }, () => false, async () => false));
  assert.equal(response.status, 403);
  const body = await response.json();
  assert.equal(body.success, false);
  assert.match(body.error, /call \(260\) 222-6467/);
  assert.equal(seen.length, 0);
});

test('an accepted check passes the lead on without the token', async () => {
  const seen = [];
  const checked = [];
  const handle = createConsultationHandler(async data => { seen.push(data); return {status: 200, body: {success: true}}; }, () => false,
    async (token, ip) => { checked.push([token, ip]); return true; });
  assert.equal((await post(handle)).status, 200);
  assert.deepEqual(checked, [['token-1', '203.0.113.7']]);
  assert.deepEqual(seen, [lead]);
});

test('form.js sends the token with the lead, asks for a tick when needed, and resets after a send', () => {
  assert.match(clientSource, /const human = humanCheck\(form\);/);
  assert.match(clientSource, /payload\['cf-turnstile-response'\] = token;/);
  assert.match(clientSource, /if \(token === null\) throw new Error\('Please tick the box/);
  assert.match(clientSource, /if \(attempted\) human\.reset\(\);/);
});

// Runs the page script's humanCheck() on its own, against a stub page and a stub Turnstile.
function loadHumanCheck({hostname = 'example.netlify.app', turnstile, scriptFails = false, focusInForm = true} = {}) {
  const start = clientSource.indexOf('const TURNSTILE_LIVE_HOSTS');
  const end = clientSource.indexOf('\n}\n', clientSource.indexOf('function humanCheck(')) + 3;
  const clock = {now: 1000};
  const scripts = [];
  const window = {location: {hostname}};
  // What humanCheck() put after the submit button, in order, and what it scrolled into view.
  const placed = {before: [], after: [], scrolled: []};
  const element = tag => {
    const classes = new Set();
    const el = {
      tag, className: '', textContent: '', attributes: {},
      setAttribute(name, value) { el.attributes[name] = value; },
      classList: {add: name => classes.add(name), remove: name => classes.delete(name), contains: name => classes.has(name)},
      scrollIntoView(options) { placed.scrolled.push([el.className, options]); },
    };
    return el;
  };
  const context = {
    window, location: window.location,
    document: {
      // A field inside the form has focus, or (focusInForm: false) the visitor is still reading.
      activeElement: focusInForm ? 'field-in-form' : 'body',
      createElement: element,
      head: {append: script => {
        scripts.push(script.src);
        queueMicrotask(() => { if (scriptFails) script.onerror(); else { window.turnstile = turnstile; window.onTurnstileLoad(); } });
      }},
    },
    form: {
      querySelector: () => ({before: (...nodes) => placed.before.push(...nodes), after: (...nodes) => placed.after.push(...nodes)}),
      contains: node => node === 'field-in-form',
    },
    // humanCheck's own waits (the 8-second wait for a token) run instantly here.
    setTimeout: callback => setImmediate(callback),
    Date: {now: () => clock.now},
  };
  vm.runInNewContext(`${clientSource.slice(start, end)}\nthis.siteKey = TURNSTILE_SITE_KEY; this.check = humanCheck(form);`, context);
  return {check: context.check, siteKey: context.siteKey, scripts, clock, placed};
}

// A stub widget that issues token-1, token-2, ... and counts resets; each reset issues the next token.
function stubWidget({expired = false, token = 'token-1', tick = false} = {}) {
  const state = {resets: 0, options: null, token, expired};
  state.turnstile = {
    render: (container, options) => {
      state.options = options;
      if (tick) options['before-interactive-callback']();
      else options.callback(state.token);
      return 'w1';
    },
    getResponse: () => state.token,
    isExpired: () => state.expired,
    reset: () => { state.resets++; state.expired = false; state.token = `token-${state.resets + 1}`; state.options.callback(state.token); },
  };
  return state;
}
const settle = () => new Promise(resolve => setImmediate(resolve));

test('the widget uses the live key only on the live hosts, invisible unless Cloudflare wants a tick', async () => {
  for (const hostname of LIVE_HOSTS) assert.equal(loadHumanCheck({hostname, turnstile: stubWidget().turnstile}).siteKey, LIVE_SITE_KEY, hostname);
  for (const hostname of ['localhost', '127.0.0.1', 'deploy-preview-9--example.netlify.app', `${LIVE_HOSTS[0]}.evil.example`]) {
    assert.equal(loadHumanCheck({hostname, turnstile: stubWidget().turnstile}).siteKey, '1x00000000000000000000AA', hostname);
  }
  const widget = stubWidget();
  const {check, scripts} = loadHumanCheck({hostname: LIVE_HOSTS[0], turnstile: widget.turnstile});
  await settle();
  assert.deepEqual(scripts, ['https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=onTurnstileLoad']);
  assert.equal(widget.options.size, 'flexible');
  assert.equal(widget.options.appearance, 'interaction-only');
  assert.equal(widget.options['refresh-expired'], 'auto');
  assert.equal(await check.token(), 'token-1');
  check.reset();
  assert.equal(widget.resets, 1);
});

test('the widget goes below the submit button, still in the form, with a note shown only during a challenge', async () => {
  // Above the button, a challenge appearing (about 65 px) pushed the button down after the page
  // had settled: a layout shift the visitor didn't cause.
  const widget = stubWidget({tick: true, token: ''});
  const {placed} = loadHumanCheck({turnstile: widget.turnstile, focusInForm: true});
  assert.deepEqual(placed.before, []);
  assert.deepEqual(placed.after.map(el => el.className), ['lead-form-turnstile-note', 'lead-form-turnstile']);
  const [note, container] = placed.after;
  assert.equal(note.tag, 'p');
  assert.equal(note.attributes['aria-live'], 'polite');
  assert.equal(note.textContent, '');
  await settle();
  // stubWidget({tick: true}) calls before-interactive-callback from render().
  assert.equal(note.textContent, 'One quick check: tick the box below the button.');
  assert.ok(container.classList.contains('is-interactive'));
  assert.equal(JSON.stringify(placed.scrolled), JSON.stringify([['lead-form-turnstile', {block: 'nearest'}]]));
  // The challenge leaves interactive mode: "Checking…", not an empty note, so the box below
  // doesn't jump up; the widget keeps its spacing. Cloudflare's success callback then says "Thanks".
  widget.options['after-interactive-callback']();
  assert.equal(note.textContent, 'Checking…');
  assert.ok(container.classList.contains('is-interactive'));
  widget.options.callback('token-ok');
  assert.equal(note.textContent, 'Thanks — check complete.');
  assert.ok(container.classList.contains('is-interactive'));
});

test('a reset after a send, an expired token or an error clears the note and spacing; a new challenge shows the tick note again', async () => {
  const widget = stubWidget({tick: true, token: ''});
  const {check, placed} = loadHumanCheck({turnstile: widget.turnstile});
  await settle();
  const [note, container] = placed.after;
  const cleared = () => { assert.equal(note.textContent, ''); assert.ok(!container.classList.contains('is-interactive')); };
  widget.options['after-interactive-callback']();
  widget.options.callback('token-ok');
  assert.equal(note.textContent, 'Thanks — check complete.');
  // A failed send resets the widget. The note is cleared first, so the stub's fresh token
  // (reset() calls callback) doesn't bring "Thanks" back next to the error.
  check.reset();
  assert.equal(widget.resets, 1);
  cleared();
  widget.options['before-interactive-callback']();
  assert.equal(note.textContent, 'One quick check: tick the box below the button.');
  assert.ok(container.classList.contains('is-interactive'));
  // token() swaps an expired token for a fresh one: same clearing.
  widget.expired = true;
  assert.equal(await check.token(), 'token-3');
  cleared();
  widget.options['before-interactive-callback']();
  widget.options['expired-callback']();
  cleared();
  widget.options['before-interactive-callback']();
  widget.options['error-callback']();
  cleared();
});

test('a challenge that appears while the visitor is not in the form shows the note but does not scroll the page', async () => {
  // Scrolling on its own while someone is still reading is a layout shift they didn't cause.
  const widget = stubWidget({tick: true, token: ''});
  const {placed} = loadHumanCheck({turnstile: widget.turnstile, focusInForm: false});
  await settle();
  const [note, container] = placed.after;
  assert.equal(note.textContent, 'One quick check: tick the box below the button.');
  assert.ok(container.classList.contains('is-interactive'));
  assert.deepEqual(placed.scrolled, []);
});

test('without a challenge the note stays empty and nothing scrolls', async () => {
  const {placed} = loadHumanCheck({turnstile: stubWidget().turnstile});
  await settle();
  assert.equal(placed.after[0].textContent, '');
  assert.deepEqual(placed.scrolled, []);
});

test('the Turnstile styles give the widget a small gap below the button only once it shows', () => {
  const css = readFileSync(new URL('../dist/landing.css', import.meta.url), 'utf8');
  assert.match(css, /\.lead-form-turnstile\.is-interactive\{margin-top:8px;min-height:65px\}/);
  assert.match(css, /\.conversion-hero-grid \.lead-form-turnstile \{ margin-top: 0; \}/);
  assert.match(css, /\.hardwood-form \.lead-form-turnstile-note:empty\{margin:0\}/);
  assert.doesNotMatch(css, /\.lead-form-turnstile\{margin-top/);
});

test('a script that fails to load gives an empty token, so the lead still goes to the server', async () => {
  const {check} = loadHumanCheck({scriptFails: true});
  await settle();
  assert.equal(await check.token(), '');
});

test('while Cloudflare is asking for a tick there is no token to send', async () => {
  const widget = stubWidget({tick: true, token: ''});
  const {check} = loadHumanCheck({turnstile: widget.turnstile});
  await settle();
  assert.equal(await check.token(), null);
});

test('an expired token, or one older than 270 s, is swapped for a fresh one; a newer one is kept', async () => {
  const expired = stubWidget({expired: true});
  let loaded = loadHumanCheck({turnstile: expired.turnstile});
  await settle();
  assert.equal(await loaded.check.token(), 'token-2');
  assert.equal(expired.resets, 1);
  for (const [age, expected] of [[271000, 'token-2'], [200000, 'token-1']]) {
    const widget = stubWidget();
    loaded = loadHumanCheck({turnstile: widget.turnstile});
    await settle();
    loaded.clock.now += age;
    assert.equal(await loaded.check.token(), expected, `age ${age}`);
  }
});

test('accepts tokens solved on beautifulblindsandshades.com, www. or go.', () => {
  for (const hostname of ['beautifulblindsandshades.com', 'www.beautifulblindsandshades.com', 'go.beautifulblindsandshades.com', 'WWW.BEAUTIFULBLINDSANDSHADES.COM']) assert.equal(tokenOriginProblem({success: true, hostname}), null);
});

test('refuses tokens Cloudflare accepted on any other host, or with no hostname', async () => {
  for (const hostname of ['evil.example', 'beautifulblindsandshades.com.evil.example', 'notbeautifulblindsandshades.com', undefined]) {
    assert.match(tokenOriginProblem({success: true, hostname}), /unexpected hostname/);
  }
  const {fetcher} = cloudflare({success: true, hostname: 'evil.example'});
  assert.equal(await verifyHuman('token-1', '203.0.113.1', {fetcher, env: {TURNSTILE_SECRET_KEY: 'test-secret-not-real'}}), false);
});
