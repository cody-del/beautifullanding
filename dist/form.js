// Cloudflare Turnstile: an invisible human check on the quote form; netlify/lib/turnstile.mjs
// checks its token. The widget is "Beautiful Blinds and Shades lead forms" in the
// gbp@shadestrategy.com Cloudflare account. Other hosts, such as Netlify previews and
// localhost, get Cloudflare's always-pass test key. The server only checks once
// TURNSTILE_SECRET_KEY is set in Netlify.
const TURNSTILE_LIVE_HOSTS = ['go.beautifulblindsandshades.com'];
const TURNSTILE_SITE_KEY = TURNSTILE_LIVE_HOSTS.includes(location.hostname) ? '0x4AAAAAAF2px4kB-syt0wNp' : '1x00000000000000000000AA';
let turnstileLoaded;
function humanCheck(form) {
  let widget;
  let failed = false;
  let needsTick = false;
  // When the current token arrived. Cloudflare honours a token for 300 s; a visitor who leaves
  // the tab open while filling the form could otherwise send a stale one ("timeout-or-duplicate").
  let issuedAt = 0;
  // The polite note under the button and the widget's box. They live out here, not in the try
  // below, so the reset paths can clear them.
  let note;
  let container;
  let challenged = false;
  // A reset (after a send, or to swap an expired token), an error or an expired token ends the
  // current challenge: empty the note and drop the widget's spacing. A later challenge shows the
  // "tick" note again. The note is only emptied, never hidden, so it stays in the accessibility tree.
  function clearNote() {
    challenged = false;
    if (note) note.textContent = '';
    container?.classList.remove('is-interactive');
  }
  try {
    // The widget sits BELOW the submit button. In interaction-only mode it is empty for most
    // visitors; when Cloudflare does ask for a tick (about 65 px), it used to appear above the
    // button and push it down after the page had settled, a layout shift the visitor didn't
    // cause. Below the button nothing moves. It stays inside the form, so the
    // cf-turnstile-response input is still the form's. The polite note says where the box is.
    container = document.createElement('div');
    container.className = 'lead-form-turnstile';
    note = document.createElement('p');
    note.className = 'lead-form-turnstile-note';
    note.setAttribute('aria-live', 'polite');
    form.querySelector('button[type="submit"]').after(note, container);
    turnstileLoaded ??= new Promise((resolve, reject) => {
      window.onTurnstileLoad = resolve;
      const script = document.createElement('script');
      script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=onTurnstileLoad';
      script.async = true;
      script.onerror = reject;
      document.head.append(script);
    });
    turnstileLoaded.then(() => {
      widget = window.turnstile.render(container, {
        sitekey: TURNSTILE_SITE_KEY, action: 'quote', size: 'flexible', appearance: 'interaction-only',
        'refresh-expired': 'auto',
        callback: () => {
          issuedAt = Date.now();
          // Cloudflare confirmed the tick.
          if (challenged) note.textContent = 'Thanks — check complete.';
        },
        'before-interactive-callback': () => {
          needsTick = true;
          challenged = true;
          note.textContent = 'One quick check: tick the box below the button.';
          container.classList.add('is-interactive');
          // Scroll only while the visitor is in the form (typing, or just pressed the button). A
          // challenge that appears while they are still reading must not move the page on its own.
          if (form.contains(document.activeElement)) container.scrollIntoView?.({block: 'nearest'});
        },
        // The challenge has left interactive mode, which can be before Cloudflare confirms the tick
        // (the success callback above says "Thanks"). Cloudflare's box stays on screen, so the note
        // changes instead of emptying: an empty note collapsed its line and margin and the box jumped
        // up about 28 px. Same polite live region, so screen readers hear each step.
        'after-interactive-callback': () => {
          note.textContent = 'Checking…';
        },
        'error-callback': () => { failed = true; clearNote(); },
        'expired-callback': clearNote,
      });
    }).catch(() => { failed = true; });
  } catch {
    failed = true;
  }
  return {
    // The token; '' when the check couldn't run (the server then decides); null while the
    // visitor still has to tick the box.
    async token() {
      try {
        // A token that has expired, or is close to it, is swapped for a fresh one first.
        if (widget !== undefined && !failed && (window.turnstile.isExpired?.(widget) || (issuedAt && Date.now() - issuedAt > 270000))) {
          issuedAt = 0;
          clearNote();
          window.turnstile.reset(widget);
        }
      } catch {}
      for (let waited = 0; waited < 8000; waited += 200) {
        if (failed) return '';
        const token = widget !== undefined && window.turnstile.getResponse(widget);
        if (token) return token;
        await new Promise(resolve => setTimeout(resolve, 200));
      }
      return needsTick ? null : '';
    },
    // Tokens work once, so every send attempt needs a fresh one.
    reset() {
      try { if (widget !== undefined) { issuedAt = 0; clearNote(); window.turnstile.reset(widget); } } catch {}
    },
  };
}

// The ad values in this page's address, which netlify/lib/consultation.mjs writes in a note on the contact.
// Nothing is saved in the browser, and a problem here never holds up the lead. Cut to the 200
// characters the note keeps, so a very long address can't make the request too large.
const AD_CLICK_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'gclid', 'gbraid', 'wbraid', 'fbclid'];
function adClick() {
  try {
    const params = new URLSearchParams(location.search);
    const found = AD_CLICK_KEYS.filter(key => params.get(key)).map(key => [key, params.get(key).slice(0, 200)]);
    return found.length ? Object.fromEntries(found) : undefined;
  } catch {
    return undefined;
  }
}

(() => {
  const form = document.querySelector('#consultation-form');
  if (!form) return;
  const fields = [...form.querySelectorAll('input[required]')];
  const status = document.querySelector('#form-status');
  const button = form.querySelector('button[type="submit"]');
  const success = document.querySelector('#consultation-success');
  const CALL_US = 'We couldn’t confirm your request. Please call (260) 222-6467 before submitting again.';
  // netlify/lib/consultation.mjs rejects anything sent sooner than this after the page loads.
  const MIN_FILL_MS = 3000;
  let pending = false;
  const human = humanCheck(form);
  function validate(field) {
    const value = field.value.trim();
    let error = '';
    if (!value) error = 'Please enter your ' + field.labels[0].textContent.toLowerCase() + '.';
    else if (field.type === 'email' && !field.validity.valid) error = 'Please enter a valid email address.';
    else if (field.type === 'tel') {
      const digits = value.replace(/\D/g, '');
      if (!(digits.length === 10 || (digits.length === 11 && digits.startsWith('1')))) error = 'Please enter a 10-digit US phone number.';
    }
    field.setAttribute('aria-invalid', String(!!error));
    const message = document.getElementById(field.id + '-error');
    message.textContent = error; message.hidden = !error;
    return !error;
  }
  // Google Ads "Submit Lead Forms" conversion, with enhanced-conversion user data set first,
  // and the GA4 lead event on the production host.
  // Called only for a lead GHL confirmed. The transaction id is keyed by the contact id,
  // which GHL reuses when the same person submits again, so Google counts that person once.
  // Tracking must never hold up or break the form.
  function reportLeadConversion(contactId) {
    try {
      if (typeof gtag !== 'function') return;
      const digits = form.phone.value.replace(/\D/g, '');
      gtag('set', 'user_data', {email: form.email.value.trim().toLowerCase(), phone_number: '+' + (digits.length === 10 ? '1' + digits : digits)});
      gtag('event', 'conversion', {send_to: 'AW-18483436683/KcYjCIqetaIdEIu5y-1E', transaction_id: 'lead_' + contactId});
      // GA4 (www.beautifulblindsandshades.com's property) gets one generate_lead, to GA4 only
      // (send_to), from the production host only, where index.html configures it. No name,
      // email or phone in these parameters: they go to Google Analytics.
      if (location.hostname === 'go.beautifulblindsandshades.com') gtag('event', 'generate_lead', {send_to: 'G-TBE6JC5ZYG', form_name: 'landing_page_form'});
    } catch {
      // A blocked or broken tag skips the conversion; the lead is already in GHL.
    }
  }
  fields.forEach(field => {
    field.addEventListener('blur', () => {if (field.value || field.getAttribute('aria-invalid') === 'true') validate(field);});
    field.addEventListener('input', () => {if (field.getAttribute('aria-invalid') === 'true') validate(field); status.hidden = true;});
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (pending) return;
    status.hidden = true;
    const valid = fields.map(validate);
    if (valid.some(result => !result)) {fields[valid.indexOf(false)].focus(); return;}
    pending = true;
    button.disabled = true;
    button.textContent = 'Sending your request…';
    form.setAttribute('aria-busy', 'true');
    let attempted = false;
    try {
      // Someone whose browser autofills the form can be faster than the minimum;
      // wait it out rather than have the lead rejected.
      const wait = MIN_FILL_MS + 100 - performance.now();
      const [token] = await Promise.all([human.token(), wait > 0 && new Promise(resolve => setTimeout(resolve, wait))]);
      if (token === null) throw new Error('Please tick the box to confirm you’re a person, then send again.');
      const payload = Object.fromEntries(new FormData(form));
      // Time since the page started loading, on this browser's own clock.
      payload.elapsedMs = Math.round(performance.now());
      // This quote form does not request SMS consent. A phone number never opts a visitor into texts.
      payload.smsOptIn = false;
      payload.adClick = adClick();
      payload['cf-turnstile-response'] = token;
      attempted = true;
      const response = await fetch('/api/consultation', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(payload),
        // AbortSignal.timeout is missing before Safari 16; send without a timeout there rather than fail.
        signal: AbortSignal.timeout?.(20000),
      });
      const result = await response.json();
      if (!response.ok || result.success !== true) throw new Error(result.error || CALL_US);
      reportLeadConversion(result.contactId);
      form.hidden = true;
      form.reset();
      success.hidden = false;
      success.focus();
    } catch (error) {
      status.textContent = error.name === 'TimeoutError' || error instanceof TypeError || error instanceof SyntaxError ? CALL_US : error.message;
      status.hidden = false;
      status.focus();
    } finally {
      if (attempted) human.reset();
      pending = false;
      button.disabled = false;
      button.textContent = 'Get My Free Quote';
      form.removeAttribute('aria-busy');
    }
  });
  // The button is off in the HTML until this script can handle the form. Sent any earlier, the browser
  // would load the page again with the visitor's name, phone and email in its address, which Google
  // Analytics and Google Ads record.
  button.disabled = false;
})();
