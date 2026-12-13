// Lays the captured screens out as a phone-shaped booklet and prints it to PDF.
// Usage, from coach-src, after capture.cjs:  node tools/lookbook/build.cjs   →  lookbook.html, Sable-phone-lookbook.pdf
//   SHOTS=dir  PDF=file
// Needs Playwright with Chromium on the machine; it is not a dependency of the app.
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const DIR = __dirname;
const SHOTS = process.env.SHOTS || path.join(DIR, 'shots');
const FONTS = path.join(DIR, '../../dist-claude/assets');
const OUT = process.env.PDF || path.join(DIR, 'Sable-phone-lookbook.pdf');
/** The month the booklet is made in, for the cover. */
const ISSUE = new Date().toLocaleString('en-US', { month: 'long', year: 'numeric' });
const W = 420, H = 910;

const font = prefix => 'file://' + path.join(FONTS, fs.readdirSync(FONTS).find(f => f.startsWith(prefix) && f.endsWith('.woff2')));

// [section, shot, title (one *word* set in italics), caption]
const PAGES = [
  ['Welcome', 'welcome-1', 'First *launch*', 'Sable opens with a short welcome: your name, your units and currency, then a choice between sample clients and an empty studio.'],

  ['Home', 'today-1', '*Today*', 'The main page. Your next session with a one-tap start, the week so far, who needs attention and what is still owed.'],
  ['Home', 'today-2', 'What needs *you*', 'Quick actions, then every client with a flag: a payment due, a pack running out, a plan about to end or someone gone quiet.'],

  ['Clients', 'clients', 'Your *roster*', 'One card per client with their goal, their plan, the next booking and any flag. Search by name or tag.'],
  ['Clients', 'client-new', 'Add a *client*', 'Name, photo, goal in their own words, target weight and date, training level and more. Only the name is required.'],
  ['Clients', 'client-1', 'One *profile* each', 'Everything about one person in one place: start a session, book, check in, and five tabs for the detail.'],
  ['Clients', 'client-2', 'At a *glance*', 'Recent workouts with any records, how far the goal weight is, and the pace they are moving at.'],
  ['Clients', 'packs', 'Packs and *payments*', 'Sell sessions in packs. Every finished session counts one down, and an unpaid pack stays flagged until you mark it paid.'],
  ['Clients', 'pack-sheet', 'Edit a *pack*', 'How many sessions, the price, the date and a paid switch. Sessions used are counted for you.'],
  ['Clients', 'notes-2', '*Notes*', 'Session notes, calls and injuries on one timeline, with the important ones pinned. The assistant reads them too.'],

  ['Training', 'training-2', 'Their *plan*', 'The program they are on, week by week, with the day that is up next and a start button on each one.'],
  ['Training', 'training-3', '*Consistency*', 'Workouts a week against the plan, the current streak, and every logged session month by month.'],
  ['Training', 'training-4', 'Personal *records*', 'Best lifts are picked out automatically as you log, with an estimated one-rep max for each.'],
  ['Training', 'start-picker', 'Start a *session*', 'The next day in the plan, another day, a repeat of the last workout, an empty session or anything from your library.'],
  ['Training', 'live-1', 'Logging *live*', 'The target and last time’s numbers sit above the sets. Tick a set and the rest timer starts; records are flagged on the spot.'],
  ['Training', 'live-3', 'The whole *session*', 'Sets done, total weight lifted and records update as you go. Add sets or exercises whenever you need to.'],
  ['Training', 'finish', 'Wrap it *up*', 'A summary, effort out of ten, a note for next time, and one session taken off their pack.'],
  ['Training', 'workout-detail', 'Every set, *kept*', 'Open any past workout to see what was planned and what was done, and repeat it with one tap.'],

  ['Nutrition', 'nutrition-1', 'Food *diary*', 'Calories left for the day, and protein, carbs and fat against their targets. Flip to the week view at any time.'],
  ['Nutrition', 'nutrition-2', '*Meals*', 'Breakfast, lunch, dinner and snacks, each food with its calories and macros. Copy a whole day in one go.'],
  ['Nutrition', 'food-picker', 'Add *food*', '353 foods built in, the client’s recent ones first. Or quick-add calories, save a food of your own, or describe the meal.'],
  ['Nutrition', 'food-amount', '*Portions*', 'Choose a serving or grams, and see the calories and macros before you add it.'],
  ['Nutrition', 'food-describe-2', 'Describe *it*', 'Type what was eaten, or add a photo of the plate, and the assistant splits it into foods for you to check. Example estimate shown.'],
  ['Nutrition', 'nutrition-week-1', 'The *week*', 'Calories each day against the target, and how many days were logged.'],
  ['Nutrition', 'nutrition-3', 'Water and *habits*', 'A water tally, daily habits to tick off, and the calorie and macro targets they are working to.'],
  ['Nutrition', 'meal-plan', 'Meal *plan*', 'A plan with training-day and rest-day versions. Log a planned meal into the diary with one tap.'],
  ['Nutrition', 'targets-1', 'Daily *targets*', 'Work calories out from their stats, activity and goal, then set protein, carbs, fat and water.'],

  ['Progress', 'progress-1', '*Progress*', 'Weight now, the change since they started, the weekly rate, and how long the goal should take at this pace.'],
  ['Progress', 'progress-2', 'Weight *trend*', 'Every weigh-in with a smoothed trend line and the goal marked, from one month to all time.'],
  ['Progress', 'progress-3', '*Measurements*', 'Chest, waist, hips, arm, thigh and body fat, first against latest, with a chart for any one of them.'],
  ['Progress', 'progress-4', '*Strength*', 'Estimated one-rep max over time for any lift, with the heaviest set and their best lifts underneath.'],
  ['Progress', 'progress-5', 'Volume and *photos*', 'Weight lifted each week and weeks trained, then front, side and back photos to compare once you add them.'],
  ['Progress', 'checkin', 'New *check-in*', 'Weight, body fat, measurements and progress photos in one form. The last figures show in grey as a guide.'],

  ['Calendar', 'calendar-week', 'Your *week*', 'Sessions booked, sessions done and hours coached, then each day’s bookings in order.'],
  ['Calendar', 'calendar-month', 'The *month*', 'Every day with its number of sessions. Tap a day to see its bookings or add one.'],
  ['Calendar', 'calendar-book', 'Book a *session*', 'Client, date, time, length and place, plus what you will do. Repeat it every week if you like.'],
  ['Calendar', 'calendar-detail', 'Session *details*', 'A finished session links to its workout and shows the pack it used. Edit it, set it back to booked, or delete it.'],

  ['Library', 'library-workouts', 'Your *workouts*', 'Reusable sessions you can start with any client. Build them yourself or have the assistant draft one.'],
  ['Library', 'workout-editor', 'Build a *workout*', 'Sets, reps, load and rest for each exercise, supersets, and effort, tempo or a note when you want them.'],
  ['Library', 'exercise-picker', '195 *exercises*', 'Filter by muscle and equipment and pick several at once. Your own exercises go in the Library.'],
  ['Library', 'library-programs', '*Programs*', 'Multi-week plans with a goal and a level, ready to give to a client.'],
  ['Library', 'program-editor', 'Build a *program*', 'Length, usual training days, and a workout for each day of the week you train.'],
  ['Library', 'assign', 'Assign a *plan*', 'Choose the start date and training days, see the first week, and add every session to the calendar if you want.'],
  ['Library', 'library-meals', 'Meal plans and *foods*', 'Meal plans to hand to clients, beside the tabs for your exercise list and the 353-food list.'],

  ['Assistant', 'assistant-home', 'The *assistant*', 'Ask about your whole roster: who needs you this week, which check-ins to plan, a quick workout or a new program.'],
  ['Assistant', 'assistant-client', 'One client in *focus*', 'Choose a client and it reads their plan, workouts, food, check-ins and your notes before it answers.'],
  ['Assistant', 'assistant-reply-1', 'It drafts, you *decide*', 'Ask for a session and it comes back as a workout you can start, save or edit. Example answer, shown for illustration.'],

  ['Settings', 'prefs-1', '*Preferences*', 'Your name and studio, kilograms or pounds, the day your week starts, currency for packs, session length and rest.'],
  ['Settings', 'prefs-3', 'Your *data*', 'Saved privately to your Claude account. Download a backup, restore one, or export your client list as a spreadsheet.'],

  ['Noir', 'noir-today', 'The *Noir* look', 'The same app in black. Choose Sand or Noir in Preferences, or let it follow your phone.', 'noir'],
  ['Noir', 'noir-client', 'A profile in *Noir*', 'Every screen has both looks. This is a client’s profile after dark.', 'noir'],
  ['Noir', 'noir-progress', 'Charts in *Noir*', 'Weight and measurements, drawn for a dark screen.', 'noir'],
  ['Noir', 'noir-training', 'Training in *Noir*', 'The plan and consistency, ready for an early morning on the gym floor.', 'noir'],
];

const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const title = s => esc(s).replace(/\*([^*]+)\*/g, '<em>$1</em>');
const plain = s => s.replace(/\*/g, '');
const two = n => String(n).padStart(2, '0');
const rays = (cx, cy, r1, r2, n, from, to) => Array.from({ length: n }, (_, i) => {
  const a = from + ((to - from) * i) / (n - 1);
  const f = v => v.toFixed(2);
  return `<line x1="${f(cx + Math.cos(a) * r1)}" y1="${f(cy + Math.sin(a) * r1)}" x2="${f(cx + Math.cos(a) * r2)}" y2="${f(cy + Math.sin(a) * r2)}"/>`;
}).join('');
const svg = (box, body, w = 1.2) => `<svg viewBox="${box}" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
const MARK = svg('0 0 32 32', '<path d="M6 28V14a10 10 0 0 1 20 0v14"/><path d="M10.5 28a5.5 5.5 0 0 1 11 0"/><path d="M16 19.2v-2.4M11.2 21.4l-1.7-1.7M20.8 21.4l1.7-1.7"/><path d="M3.5 28h25"/>', 1.5);
const ARCH = svg('0 0 200 260', `<path d="M20 250V100a80 80 0 0 1 160 0v150z"/><path d="M32 250V100a68 68 0 0 1 136 0v150" opacity=".5"/><circle cx="100" cy="112" r="26"/>${rays(100, 112, 34, 48, 16, 0, 2 * Math.PI * (15 / 16))}<path d="M32 196c22-16 44-16 68 0s46 16 68 0"/><path d="M32 218c22-14 44-14 68 0s46 14 68 0"/><path d="M32 238c22-12 44-12 68 0s46 12 68 0" opacity=".6"/>`);
const SUN = svg('0 0 200 110', `<path d="M60 100a40 40 0 0 1 80 0"/><path d="M74 100a26 26 0 0 1 52 0"/><path d="M88 100a12 12 0 0 1 24 0"/>${rays(100, 100, 48, 82, 13, Math.PI, 2 * Math.PI)}<path d="M10 100h180"/>`);

// page numbers: cover 1, contents 2, screens from 3
const sections = [];
PAGES.forEach((p, i) => { if (!sections.length || sections[sections.length - 1].name !== p[0]) sections.push({ name: p[0], first: i + 3, count: 0 }); sections[sections.length - 1].count++; });
const secNo = name => sections.findIndex(s => s.name === name);
const SECTION_LINE = {
  Welcome: 'The first screen you meet', Home: 'The main page', Clients: 'A profile for every client', Training: 'Plans, live logging, history',
  Nutrition: 'Food diary, targets, meal plans', Progress: 'Weight, measurements, strength', Calendar: 'Bookings by week and month',
  Library: 'Workouts, programs, exercises', Assistant: 'Drafts and answers on request', Settings: 'Preferences and your data', Noir: 'The same app in black',
};

for (const p of PAGES) if (!fs.existsSync(`${SHOTS}/${p[1]}.jpg`)) throw new Error('missing shot ' + p[1]);

const screen = (p, i) => `
<section class="pg ${p[4] === 'noir' ? 'pg--noir' : ''}">
  <header class="top">
    <div class="tag"><span>${two(secNo(p[0]))} · ${esc(p[0])}</span><span>${i + 3}</span></div>
    <h2>${title(p[2])}</h2>
    <p class="cap">${esc(p[3])}</p>
  </header>
  <figure class="phone"><img src="file://${SHOTS}/${p[1]}.jpg" alt="${esc(plain(p[2]))}: screen of the app"></figure>
</section>`;

const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Sable · the phone version, screen by screen</title>
<style>
@font-face { font-family: 'Fraunces'; src: url('${font('fraunces-latin-full-normal')}') format('woff2'); font-weight: 100 900; font-style: normal; }
@font-face { font-family: 'Fraunces'; src: url('${font('fraunces-latin-full-italic')}') format('woff2'); font-weight: 100 900; font-style: italic; }
@font-face { font-family: 'Jost'; src: url('${font('jost-latin-wght-normal')}') format('woff2'); font-weight: 100 900; font-style: normal; }
@page { size: ${W}px ${H}px; margin: 0; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: #ece2d0; }
body { font-family: 'Jost', sans-serif; -webkit-font-smoothing: antialiased; }
.pg { --bg: #ece2d0; --ink: #1b1611; --ink-2: #5a4f42; --ink-3: #6f6353; --line: rgba(27, 22, 17, .16); --bezel: #17120e; --edge: rgba(27, 22, 17, .3);
  position: relative; width: ${W}px; height: ${H}px; overflow: hidden; break-after: page; page-break-after: always; background: var(--bg); color: var(--ink); }
.pg--noir { --bg: #0f0d0a; --ink: #efe6d5; --ink-2: #b6a994; --ink-3: #8d8170; --line: rgba(236, 226, 208, .16); --bezel: #2b241d; --edge: rgba(236, 226, 208, .22); }
.pg:last-child { break-after: auto; page-break-after: auto; }
h1, h2, h3, p, figure, ol { margin: 0; padding: 0; }
.display, h1, h2 { font-family: 'Fraunces', serif; font-optical-sizing: auto; font-variation-settings: 'SOFT' 100, 'WONK' 1; font-weight: 340; letter-spacing: -.012em; }
h1 em, h2 em { font-style: italic; font-weight: 300; }
.tag { display: flex; justify-content: space-between; font-size: 9.5px; font-weight: 500; letter-spacing: .2em; text-transform: uppercase; color: var(--ink-3); font-variant-numeric: tabular-nums; }

/* a screen */
.top { position: absolute; left: 44px; right: 44px; top: 30px; }
.top h2 { font-size: 29px; line-height: 1.08; margin-top: 12px; white-space: nowrap; }
.cap { margin-top: 8px; font-size: 12.6px; line-height: 1.45; color: var(--ink-2); max-width: 332px; }
.phone { position: absolute; left: 42px; bottom: 26px; width: 336px; padding: 5px; border-radius: 40px; background: var(--bezel); box-shadow: 0 0 0 1px var(--edge); }
.phone img { display: block; width: 326px; height: 705.5px; border-radius: 35px; }

/* cover */
.cover .brand { position: absolute; left: 44px; top: 34px; right: 44px; display: flex; align-items: center; justify-content: space-between; }
.cover .brand__name { display: flex; align-items: center; gap: 10px; font-family: 'Fraunces', serif; font-variation-settings: 'SOFT' 100, 'WONK' 1; font-weight: 340; font-size: 22px; }
.cover .brand__name svg { width: 26px; height: 26px; }
.cover h1 { position: absolute; left: 44px; right: 30px; top: 118px; font-size: 43px; line-height: 1.04; white-space: nowrap; }
.cover .lede { position: absolute; left: 44px; top: 232px; width: 300px; font-size: 13.4px; line-height: 1.5; color: var(--ink-2); }
.cover .art { position: absolute; right: -34px; top: 84px; width: 190px; color: var(--ink); opacity: .13; }
.cover .phone { bottom: auto; top: 344px; }

/* contents */
.inside .top h2 { font-size: 34px; }
.inside .intro { margin-top: 12px; font-size: 13.2px; line-height: 1.5; color: var(--ink-2); }
.toc { position: absolute; left: 44px; right: 44px; top: 212px; list-style: none; border-top: 1px solid var(--line); }
.toc li { display: grid; grid-template-columns: 28px 94px 1fr auto; align-items: baseline; column-gap: 6px; padding: 11px 0 10px; border-bottom: 1px solid var(--line); }
.toc .n { font-size: 9.5px; font-weight: 500; letter-spacing: .16em; color: var(--ink-3); font-variant-numeric: tabular-nums; }
.toc .name { font-family: 'Fraunces', serif; font-variation-settings: 'SOFT' 100, 'WONK' 1; font-weight: 340; font-size: 18.5px; letter-spacing: -.01em; line-height: 1.15; }
.toc .what { font-size: 11.4px; color: var(--ink-2); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.toc .p { font-size: 12px; font-weight: 500; color: var(--ink-2); font-variant-numeric: tabular-nums; padding-left: 8px; }
.about { position: absolute; left: 44px; right: 44px; bottom: 34px; padding-top: 12px; border-top: 1px solid var(--line); font-size: 10.8px; line-height: 1.5; color: var(--ink-3); }
.about b { font-weight: 500; color: var(--ink-2); }

/* last page */
.end { display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; }
.end .sun { width: 210px; color: var(--ink); opacity: .7; }
.end h2 { font-size: 40px; margin-top: 26px; }
.end p { margin-top: 12px; font-size: 13.4px; line-height: 1.5; color: var(--ink-2); max-width: 280px; }
.end .small { position: absolute; left: 44px; right: 44px; bottom: 34px; font-size: 9.5px; font-weight: 500; letter-spacing: .2em; text-transform: uppercase; color: var(--ink-3); }
</style></head><body>

<section class="pg pg--noir cover">
  <div class="brand"><span class="brand__name">${MARK}Sable</span><span class="tag"><span>Lookbook · ${ISSUE}</span></span></div>
  <div class="art">${ARCH}</div>
  <h1>Your studio,<br><em>screen by screen.</em></h1>
  <p class="lede">The phone version of the app, from the main page through every feature: clients, training, food, progress, calendar, library and the assistant.</p>
  <figure class="phone"><img src="file://${SHOTS}/today-1.jpg" alt="The Today screen of the app"></figure>
</section>

<section class="pg inside">
  <header class="top">
    <div class="tag"><span>Inside</span><span>2</span></div>
    <h2>What you will <em>see</em></h2>
    <p class="intro">${PAGES.length} screens in the order you would meet them, each one the working app at iPhone size with the four sample clients it comes with.</p>
  </header>
  <ol class="toc">
    ${sections.map((s, i) => `<li><span class="n">${two(i)}</span><span class="name">${esc(s.name)}</span><span class="what">${esc(SECTION_LINE[s.name])}</span><span class="p">${s.first}</span></li>`).join('\n    ')}
  </ol>
  <p class="about"><b>About these pictures.</b> They were captured from the app running at iPhone size (390 × 844), not from your own phone, so the status bar at the top is missing. Every name, number and note belongs to an invented sample client. Where the assistant answers, the answer is an example written for this booklet.</p>
</section>
${PAGES.map(screen).join('\n')}

<section class="pg pg--noir end">
  <div class="sun">${SUN}</div>
  <h2>That is <em>Sable.</em></h2>
  <p>One private studio, one profile for every client, and everything you track about them in the same place.</p>
  <div class="small">Sable · coaching studio</div>
</section>
</body></html>`;

fs.writeFileSync(`${DIR}/lookbook.html`, html);

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: W, height: H } });
  await page.goto(`file://${DIR}/lookbook.html`);
  await page.evaluate(async () => { await document.fonts.ready; await Promise.all([...document.images].map(i => i.decode().catch(() => {}))); });
  // layout checks: one-line titles, captions clear of the phone
  const lint = await page.evaluate(() => {
    const out = [];
    document.querySelectorAll('.pg').forEach((pg, i) => {
      const h = pg.querySelector('.top h2'), cap = pg.querySelector('.cap'), ph = pg.querySelector('.phone'), top = pg.querySelector('.top');
      if (h && h.scrollWidth > top.clientWidth + 1) out.push(`page ${i + 1}: title too wide (${h.scrollWidth}px)`);
      if (cap && ph && cap.getBoundingClientRect().bottom > ph.getBoundingClientRect().top - 10) out.push(`page ${i + 1}: caption ${Math.round(cap.getBoundingClientRect().bottom - pg.getBoundingClientRect().top)} reaches the phone ${Math.round(ph.getBoundingClientRect().top - pg.getBoundingClientRect().top)}`);
      if (cap) { const lines = Math.round(cap.getBoundingClientRect().height / (12.6 * 1.45)); if (lines > 3) out.push(`page ${i + 1}: caption runs to ${lines} lines`); }
    });
    const h1 = document.querySelector('.cover h1'); if (h1.scrollWidth > h1.clientWidth + 1) out.push(`cover headline too wide (${h1.scrollWidth} of ${h1.clientWidth})`);
    document.querySelectorAll('.toc .what').forEach(w => { if (w.scrollWidth > w.clientWidth + 1) out.push('contents line cut: ' + w.textContent); });
    const toc = document.querySelector('.toc'), about = document.querySelector('.about');
    if (toc.getBoundingClientRect().bottom > about.getBoundingClientRect().top - 12) out.push(`contents list (${Math.round(toc.getBoundingClientRect().bottom)}) meets the note (${Math.round(about.getBoundingClientRect().top)})`);
    return { pages: document.querySelectorAll('.pg').length, fonts: [...document.fonts].filter(f => f.status === 'loaded').map(f => f.family + ' ' + f.style), out };
  });
  console.log(JSON.stringify(lint));
  await page.pdf({ path: OUT, width: `${W}px`, height: `${H}px`, printBackground: true, preferCSSPageSize: true, tagged: true, outline: true });
  await browser.close();
  console.log('wrote', OUT, (fs.statSync(OUT).size / 1048576).toFixed(1) + ' MB');
})().catch(e => { console.error('FAILED', e); process.exit(1); });
