// Captures every screen of the Claude version at iPhone size, from a local render of the build.
// These are pictures of the app running in a plain browser with stand-ins for what Claude provides
// (storage, the assistant), not pictures of the page inside Claude or on a real phone.
//
// Usage, from coach-src:  npm run build:claude && node tools/lookbook/capture.cjs && node tools/lookbook/build.cjs
//   OUT=dir  DPR=3  Q=84  STEPS=regex (run only matching steps)
// Needs Playwright with Chromium on the machine; it is not a dependency of the app.
const { chromium } = require('playwright');
const fs = require('fs');
const http = require('http');
const path = require('path');
const ROOT = path.join(__dirname, '../../dist-claude');
const OUT = process.env.OUT || path.join(__dirname, 'shots');
fs.mkdirSync(OUT, { recursive: true });
const DPR = Number(process.env.DPR || 3), Q = Number(process.env.Q || 84);
const STEPS = process.env.STEPS ? new RegExp(process.env.STEPS) : null;
// The app's clock is pinned to 06:52 in Dubai on Sunday 13 December 2026, so the sample schedule, and
// with it every step below, is the same on each run and the morning's first session is still ahead.
const START = Date.UTC(2026, 11, 13, 2, 52, 0);

/** Serves the build from this machine on a free port. */
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };
const serve = () => new Promise((resolve, reject) => {
  if (!fs.existsSync(path.join(ROOT, 'index.html'))) { reject(new Error(`no build in ${ROOT}: run "npm run build:claude" first`)); return; }
  const server = http.createServer((req, res) => {
    const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const file = path.join(ROOT, rel === '/' ? 'index.html' : rel);
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  server.on('error', reject);
  server.listen(0, '127.0.0.1', () => resolve(server));
});

const REPLY = [
  'Here is a hinge-led session built from what Layla lifted last week.',
  '',
  '```sable',
  JSON.stringify({ type: 'workout', name: 'Glutes & Hamstrings', minutes: 45, note: 'Hinge first, single-leg work last.', items: [
    { name: 'Barbell Hip Thrust', sets: 4, reps: '8', loadKg: 87.5, rest: 120, note: 'Pause for a second at the top' },
    { name: 'Barbell Romanian Deadlift', sets: 3, reps: '8', loadKg: 65, rest: 120 },
    { name: 'Cable Kickback', sets: 3, reps: '12', rest: 60, superset: 'A' },
    { name: 'Back Extension', sets: 3, reps: '12', rest: 60, superset: 'A' },
    { name: 'Walking Lunge', sets: 3, reps: '10', rest: 75 },
  ] }),
  '```',
].join('\n');
const FOODS = { items: [
  { name: 'Scrambled eggs', qty: 2, unit: 'eggs', grams: 120, kcal: 182, p: 12.5, c: 1.5, f: 14 },
  { name: 'Wholemeal toast', qty: 2, unit: 'slices', grams: 70, kcal: 172, p: 7.5, c: 29, f: 2.4 },
  { name: 'Avocado', qty: 0.5, unit: 'medium', grams: 70, kcal: 112, p: 1.4, c: 6, f: 10.3 },
] };

// Runs in the page before the app: a clock set to the morning, and stand-ins for the services Claude provides.
function boot(START) {
  const RealDate = Date;
  let offset = START - RealDate.now();
  class Clock extends RealDate {
    constructor(...a) { if (a.length) super(...a); else super(RealDate.now() + offset); }
    static now() { return RealDate.now() + offset; }
  }
  window.Date = Clock;
  window.__advance = ms => { offset += ms; };

  const mem = new Map();
  const clone = v => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  const snapOf = path => { const has = mem.has(path); const val = mem.get(path); return { id: path.slice(path.lastIndexOf('/') + 1), exists: has, data: () => clone(val), metadata: { fromCache: false } }; };
  const db = {
    doc: path => ({
      get: async () => snapOf(path),
      set: async data => { mem.set(path, clone(data)); },
      update: async data => { mem.set(path, Object.assign({}, mem.get(path) || {}, clone(data))); },
      delete: async () => { mem.delete(path); },
      onSnapshot: cb => { Promise.resolve().then(() => cb(snapOf(path))); return () => {}; },
    }),
    collection: col => {
      const q = {
        limit: () => q,
        get: async () => ({ docs: [...mem.keys()].filter(p => p.startsWith(col + '/') && p.indexOf('/', col.length + 1) === -1).map(snapOf), metadata: { fromCache: false } }),
        onSnapshot: cb => { q.get().then(cb); return () => {}; },
      };
      return q;
    },
  };
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const sample = async (input, opts = {}) => {
    const text = window.__reply || 'Preview only: no model is connected here.';
    if (opts.onText) for (let i = 1; i <= 5; i++) { await wait(70); opts.onText({ text: text.slice(0, Math.ceil(text.length * i / 5)) }); }
    return { text, truncated: false };
  };
  sample.json = async () => { await wait(350); if (window.__json === undefined) throw Object.assign(new Error('no reply'), { code: 'invalid_json' }); return clone(window.__json); };
  sample.limits = async () => ({ maxPromptBytes: 180000, images: { maxCount: 4, maxInputBytes: 5000000, mediaTypes: ['image/jpeg', 'image/png', 'image/webp'] } });
  let n = 0;
  const assets = { upload: async () => ({ id: 'p' + (++n) }), delete: async () => {} };
  const user = { id: async () => 'u_preview' };
  window.claude = { use: async name => ({ db, user, sample, assets })[name] ?? null };

  // Keep passing notices out of the pictures, and the "sample clients" note off the home screen.
  const tidy = () => {
    if (!document.getElementById('lookbook-css')) { const s = document.createElement('style'); s.id = 'lookbook-css'; s.textContent = '.toasts{display:none!important}' + (window.__old ? '.sheet__body > *, .chat__scroll > * { flex-shrink: 1 !important; }' : ''); document.head?.appendChild(s); }
    for (const b of document.querySelectorAll('.banner')) if (/sample clients/i.test(b.textContent)) b.style.display = 'none';
  };
  new MutationObserver(tidy).observe(document, { childList: true, subtree: true });
}

(async () => {
  const server = await serve();
  const browser = await chromium.launch();
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 }, deviceScaleFactor: DPR, isMobile: true, hasTouch: true, locale: 'en-US', timezoneId: 'Asia/Dubai', colorScheme: 'light',
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  });
  if (process.env.OLD) await ctx.addInitScript(() => { window.__old = true; });
  await ctx.addInitScript(boot, START);
  const page = await ctx.newPage();
  const errors = [], notes = [], made = [];
  page.on('console', m => { if (m.type() === 'error' && !/_blob|favicon/.test(m.text())) errors.push(m.text().slice(0, 240)); });
  page.on('pageerror', e => errors.push('pageerror: ' + String(e.stack || e.message).slice(0, 400)));

  const pause = ms => page.waitForTimeout(ms);
  const cap = async id => {
    await pause(420); await page.screenshot({ path: `${OUT}/${id}.jpg`, type: 'jpeg', quality: Q }); made.push(id);
    const squeezed = await page.evaluate(() => {
      const out = [];
      for (const body of document.querySelectorAll('.sheet__body, .chat__scroll')) for (const k of body.children) {
        const cs = getComputedStyle(k);
        if ((cs.overflowY !== 'visible' || cs.overflowX !== 'visible') && k.scrollHeight - k.clientHeight > 3) out.push(k.className.toString().slice(0, 40) + ' ' + k.clientHeight + '/' + k.scrollHeight);
      }
      return out;
    });
    if (squeezed.length) notes.push(`squeezed in ${id}: ${squeezed.join(', ')}`);
  };
  const top = () => page.evaluate(() => { const m = document.querySelector('.shell__main'); if (m) m.scrollTop = 0; window.scrollTo(0, 0); });
  const go = async (hash, ms = 900) => { await page.evaluate(h => { location.hash = h; }, hash); await pause(ms); await top(); await pause(150); };
  const click = async (sel, o = {}) => page.locator(sel).first().click({ timeout: 6000, ...o });
  const closeSheets = async () => {
    for (let i = 0; i < 8; i++) {
      if (await page.locator('.dialog').count()) await page.locator('.dialog .dialog__actions button').last().click({ timeout: 3000 });
      else if (await page.locator('.sheet').count()) await page.locator('.sheet').last().locator('.sheet__head button[aria-label="Close"]').click({ timeout: 3000 });
      else break;
      await pause(420);
    }
  };
  const step = async (label, fn) => {
    if (STEPS && !STEPS.test(label)) return;
    try { await fn(); } catch (e) { notes.push(`FAILED ${label}: ${String(e.message || e).split('\n')[0].slice(0, 220)}`); }
    try { await closeSheets(); } catch { /* the next step will report */ }
  };
  const toHeading = async (text, pad = 14) => {
    const ok = await page.evaluate(([text, pad]) => {
      const main = document.querySelector('.shell__main');
      const el = [...main.querySelectorAll('h1, h2, h3')].find(h => h.textContent.trim().toLowerCase().startsWith(text.toLowerCase()));
      if (!el) return false;
      const head = el.closest('.sec-head') || el;
      let stuck = 0;
      for (const s of main.querySelectorAll('header, nav, div')) { const cs = getComputedStyle(s); if (cs.position === 'sticky' && parseFloat(cs.top) === 0) { const r = s.getBoundingClientRect(); if (r.height && r.height < 150) stuck = Math.max(stuck, r.height); } }
      main.scrollTop += head.getBoundingClientRect().top - main.getBoundingClientRect().top - stuck - pad;
      return true;
    }, [text, pad]);
    if (!ok) throw new Error('no heading: ' + text);
    await pause(250);
  };
  const say = async (label, sel) => notes.push(`${label}: ` + await page.evaluate(s => { const e = document.querySelector(s); return e ? e.innerText.replace(/\s+/g, ' ').slice(0, 300) : '(none)'; }, sel));
  const idOf = async () => (await page.evaluate(() => location.hash)).replace(/^#client-/, '').replace(/-(training|nutrition|progress|notes)$/, '');
  const openClient = async name => { await go('#clients', 700); await click(`.client-card:has-text("${name}")`); await pause(900); return idOf(); };
  const advance = min => page.evaluate(ms => window.__advance(ms), Math.round(min * 60000));

  // ---------------------------------------------------------------- welcome
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.waitForSelector('.onb', { timeout: 20000 });
  await page.fill('input[placeholder="Coach name"]', 'Coach');
  await pause(300); await cap('welcome-1');
  await click('button:has-text("Continue")'); await cap('welcome-2');
  await click('button:has-text("Continue")'); await pause(300); await cap('welcome-3');
  await click('button:has-text("Open my studio")');
  await page.waitForSelector('.tabbar', { timeout: 20000 }); await pause(1800);
  const layla = await openClient('Layla'), mia = await openClient('Mia');
  await go('#today', 1200);

  // ---------------------------------------------------------------- today
  await step('today', async () => { await cap('today-1'); await toHeading('Quick actions'); await cap('today-2'); });

  // ---------------------------------------------------------------- clients
  await step('clients', async () => { await go('#clients'); await cap('clients'); });
  await step('new client', async () => { await go('#clients'); await click('.page-head .btn--primary'); await pause(600); await cap('client-new'); });
  await step('layla overview', async () => {
    await go(`#client-${layla}`, 1100); await cap('client-1');
    await toHeading('Recent workouts'); await cap('client-2');
    await toHeading('Sessions'); await cap('client-3');
  });
  await step('omar packs', async () => {
    await openClient('Omar'); await toHeading('Sessions'); await cap('packs');
    await click('.pack'); await pause(600); await cap('pack-sheet');
  });
  await step('notes', async () => { await go(`#client-${layla}-notes`, 1100); await cap('notes-1'); await page.evaluate(() => { const m = document.querySelector('.shell__main'); const t = m.querySelector('.tabs'); const bar = m.querySelector('.subbar'); m.scrollTop += t.getBoundingClientRect().top - m.getBoundingClientRect().top - (bar ? bar.getBoundingClientRect().height : 56) - 6; }); await cap('notes-2'); });

  // ---------------------------------------------------------------- training
  await step('training', async () => {
    await go(`#client-${mia}-training`, 1300); await cap('training-1');
    await toHeading('Plan'); await cap('training-2');
    await toHeading('Consistency'); await cap('training-3');
    await toHeading('Personal records'); await cap('training-4');
  });
  await step('start picker', async () => { await go(`#client-${mia}-training`, 1300); await click('.actions .btn:has-text("Start session")'); await pause(700); await cap('start-picker'); });
  await step('live', async () => {
    await go(`#client-${mia}-training`, 1300);
    await click('.tr-day--next .tr-go'); await pause(1500);
    if (!(await page.evaluate(() => location.hash)).startsWith('#live-')) throw new Error('not live: ' + await page.evaluate(() => location.hash));
    await say('live target', '.live-ex--open');
    await advance(9); await pause(1100);
    const sets = [['107.5', '3'], ['107.5', '3'], ['105', '4']];
    for (let i = 0; i < sets.length; i++) {
      const inputs = page.locator(`.live-ex--open input[aria-label^="Set ${i + 1},"]`);
      const n = await inputs.count();
      for (let k = 0; k < n; k++) await inputs.nth(k).fill(sets[i][k] ?? sets[i][1]);
      await page.locator('.live-ex--open .live-tick').nth(i).click(); await pause(600);
      if (i < sets.length - 1) { await advance(3.6); await pause(300); }
    }
    await pause(2200);
    await say('live after 3', '.live-ex--open');
    await cap('live-1');
    await page.evaluate(() => { const s = document.querySelector('.live-add'); if (s) s.scrollIntoView({ block: 'center' }); }); await pause(300); await cap('live-2');
    // the rest of the session, a few minutes a set
    for (let guard = 0; guard < 40; guard++) {
      const pending = page.locator('.live-ex--open .live-tick[aria-pressed="false"]');
      if (await pending.count()) { await advance(3.4); await pending.first().click(); await pause(260); continue; }
      const closed = page.locator('.live-ex--closed:not(.live-ex--done)');
      if (await closed.count()) { await closed.first().click(); await pause(400); continue; }
      break;
    }
    await advance(2); await pause(1200);
    await page.evaluate(() => { for (const s of [document.scrollingElement, document.querySelector('.shell__main'), document.querySelector('.live')]) if (s) s.scrollTop = 0; }); await pause(300);
    await cap('live-3');
  });
  await step('finish', async () => {
    await click('.subbar .btn:has-text("Finish")'); await pause(800);
    await click('.live-effort__btn >> nth=7');
    await page.fill('.sheet textarea', 'Top sets moved fast. Add 2.5 kg next week and keep filming the first one.');
    await cap('finish');
    await click('.sheet__foot .btn--primary'); await pause(2200);
    notes.push('after finish: ' + await page.evaluate(() => location.hash));
  });
  await step('workout detail', async () => {
    await go(`#client-${mia}-training`, 1300); await toHeading('History'); await cap('history');
    await page.locator('.tr-history .row--click').first().click(); await pause(800); await cap('workout-detail');
  });

  // ---------------------------------------------------------------- nutrition
  await step('nutrition day', async () => { await go(`#client-${layla}-nutrition`, 1500); await cap('nutrition-1'); await toHeading('Meals'); await cap('nutrition-2'); });
  await step('food picker', async () => {
    await go(`#client-${layla}-nutrition`, 1500); await toHeading('Meals');
    await click('button[aria-label="Add food to dinner"]'); await pause(900); await cap('food-picker');
    await page.locator('.sheet input[type="search"], .sheet .search input').first().fill('salmon'); await pause(700);
    await page.locator('.nu-food__main').first().click(); await pause(600); await cap('food-amount');
    await page.evaluate(v => { window.__json = v; }, FOODS);
    await page.locator('.sheet .tabs__btn', { hasText: 'Describe it' }).click({ timeout: 6000 }); await pause(500);
    await page.locator('.sheet textarea').first().fill('Two scrambled eggs, two slices of wholemeal toast and half an avocado');
    await page.locator('.sheet__body button', { hasText: 'Estimate' }).first().click({ timeout: 6000 }); await pause(1600);
    await cap('food-describe-1');
    await page.evaluate(() => { const b = document.querySelector('.sheet__body'); const e = b.querySelector('.field'); if (e) b.scrollTop += e.getBoundingClientRect().top - b.getBoundingClientRect().top - 10; }); await cap('food-describe-2');
  });
  await step('nutrition week', async () => { await go(`#client-${layla}-nutrition`, 1500); await page.locator('.nu-bar .seg__btn:has-text("Week")').click(); await pause(900); await cap('nutrition-week-1'); await toHeading('Day by day'); await cap('nutrition-week-2'); await top(); await page.locator('.nu-bar .seg__btn:has-text("Day")').click(); await pause(600); });
  await step('nutrition lower', async () => { await go(`#client-${layla}-nutrition`, 1500); await toHeading('Water'); await cap('nutrition-3'); await toHeading('Meal plan'); await cap('meal-plan'); });
  await step('targets', async () => {
    await go(`#client-${layla}-nutrition`, 1500);
    const b = page.locator('button:has-text("Edit targets")').first();
    await b.scrollIntoViewIfNeeded(); await b.click(); await pause(800); await cap('targets-1');
    await page.evaluate(() => { const b = document.querySelector('.sheet__body'); b.scrollTop = b.scrollHeight; }); await cap('targets-2');
  });

  // ---------------------------------------------------------------- progress
  await step('progress', async () => {
    await go(`#client-${layla}-progress`, 1700); await cap('progress-1');
    await toHeading('Weight'); await cap('progress-2');
    await toHeading('Measurements'); await cap('progress-3');
    await toHeading('Strength');
    await page.locator('.sec-head:has(h2:text-is("Strength")) select').selectOption({ label: 'Barbell Hip Thrust' }).catch(e => notes.push('strength select: ' + String(e.message).split('\n')[0]));
    await pause(700); await cap('progress-4');
    await toHeading('Training volume'); await cap('progress-5');
    await toHeading('Check-ins'); await cap('progress-6');
  });
  await step('check-in', async () => { await go(`#client-${layla}-progress`, 1500); await click('button:has-text("New check-in")'); await pause(800); await cap('checkin'); });

  // ---------------------------------------------------------------- calendar
  await step('calendar', async () => {
    await go('#calendar', 1200); await cap('calendar-week');
    await click('.seg button:has-text("Month")'); await pause(800); await cap('calendar-month');
    await click('.seg button:has-text("Week")'); await pause(600);
  });
  await step('booking', async () => { await go('#calendar', 1200); await click('button:has-text("Book")'); await pause(700); await click('.sheet button:has-text("Layla")'); await pause(400); await cap('calendar-book'); });
  await step('session detail', async () => { await go('#calendar', 1200); await page.locator('.cal-rows button, .cal-rows .row--click, .cal-rows > *').first().click({ timeout: 4000 }); await pause(700); await cap('calendar-detail'); });

  // ---------------------------------------------------------------- library
  await step('library workouts', async () => { await go('#library-workouts', 1100); await cap('library-workouts'); });
  await step('workout editor', async () => {
    await go('#library-workouts', 1100); await click('button[aria-label^="Edit "]'); await pause(900); await cap('workout-editor');
    await page.evaluate(() => { const b = [...document.querySelectorAll('.sheet button')].find(x => /Add (more )?exercises/i.test(x.textContent)); if (b) b.scrollIntoView({ block: 'center' }); });
    await page.locator('.sheet button', { hasText: /Add (more )?exercises/i }).first().click({ timeout: 6000 }); await pause(900); await cap('exercise-picker');
  });
  await step('library programs', async () => { await go('#library-programs', 1000); await cap('library-programs'); });
  await step('program editor', async () => { await go('#library-programs', 1000); await click('button[aria-label^="Edit "]'); await pause(900); await cap('program-editor'); });
  await step('assign', async () => {
    await go('#library-programs', 1000);
    await click('.lib-card__foot .btn:has-text("Assign")'); await pause(700);
    await click('.sheet .row--click:has-text("Daniel")'); await pause(900); await cap('assign');
  });
  await step('library exercises', async () => { await go('#library-exercises', 1100); await cap('library-exercises'); });
  await step('exercise detail', async () => {
    await go('#library-exercises', 1100);
    await page.locator('.shell__main input[type="search"], .shell__main .search input').first().fill('squat'); await pause(700); await cap('exercise-search');
    await page.locator('.wb-ex__main', { hasText: 'Barbell Back Squat' }).first().click(); await pause(900); await cap('exercise-detail');
  });
  await step('library meals', async () => { await go('#library-meals', 1000); await cap('library-meals'); });
  await step('library foods', async () => { await go('#library-foods', 1000); await cap('library-foods'); });

  // ---------------------------------------------------------------- assistant
  await step('assistant home', async () => { await go('#assistant', 1200); await cap('assistant-home'); });
  await step('assistant with a client', async () => {
    await go(`#client-${layla}`, 1100);
    await click('button[aria-label="Ask the assistant about this client"]'); await pause(1100); await page.evaluate(() => { const s = document.querySelector('.chat__scroll'); if (s) s.scrollTop = 0; }); await cap('assistant-client');
    await page.evaluate(v => { window.__reply = v; }, REPLY);
    await page.fill('textarea[aria-label="Message"]', 'Build Layla a 45-minute glute and hamstring session for tomorrow.');
    await click('button[aria-label="Send"]'); await pause(2600);
    await page.evaluate(() => { const s = document.querySelector('.chat__scroll'); const u = [...s.querySelectorAll('.msg--user')].pop(); if (u) s.scrollTop += u.getBoundingClientRect().top - s.getBoundingClientRect().top - 12; }); await pause(400);
    await cap('assistant-reply-1');
    await page.evaluate(() => { const s = document.querySelector('.chat__scroll'); if (s) s.scrollTop = s.scrollHeight; }); await pause(400); await cap('assistant-reply-2');
  });

  // ---------------------------------------------------------------- preferences and the dark look
  await step('prefs', async () => { await go('#prefs', 1100); await cap('prefs-1'); await toHeading('Look'); await cap('prefs-2'); await toHeading('Your data'); await cap('prefs-3'); });
  await step('noir', async () => {
    await go('#prefs', 1100); await page.locator('.look__opt:has-text("Noir")').first().scrollIntoViewIfNeeded(); await click('.look__opt:has-text("Noir")'); await pause(700);
    await go('#today', 1300); await cap('noir-today');
    await go(`#client-${layla}`, 1300); await cap('noir-client');
    await go(`#client-${layla}-progress`, 1700); await toHeading('Weight'); await cap('noir-progress');
    await go(`#client-${layla}-nutrition`, 1500); await cap('noir-nutrition');
    await go(`#client-${mia}-training`, 1300); await toHeading('Plan'); await cap('noir-training');
    await go('#calendar', 1200); await cap('noir-calendar');
    await go('#library-workouts', 1100); await cap('noir-library');
  });

  fs.writeFileSync(`${OUT}/made.json`, JSON.stringify(made));
  console.log('captured', made.length, '| errors:', errors.length ? [...new Set(errors)].join(' || ') : 'none');
  console.log(notes.join('\n'));
  await browser.close();
  server.close();
})().catch(e => { console.error('FAILED', String(e.stack || e).split('\n').slice(0, 5).join(' | ')); process.exit(1); });
