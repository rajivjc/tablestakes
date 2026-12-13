// Analytics event-layer acceptance check (ANL-1) at 375x812 with /api/negotiate stubbed.
// Usage: start the app (npx next dev -p 3100), then
//   SMOKE_BASE=http://127.0.0.1:3100 node scripts/smoke-analytics.mjs
// Optional: SMOKE_REQUESTS_OUT=/path.json writes the request list of the no-debug run, so it
// can be diffed against the same script run on another branch (see docs/STATUS.md).
// Needs Playwright with Chromium available globally (it is not a project dependency).
// Exits 1 if any check fails.
import { createRequire } from 'module';
import fs from 'fs';
const require_ = createRequire(import.meta.url);
const { chromium } = require_('playwright');

const BASE = process.env.SMOKE_BASE || 'http://127.0.0.1:3100';
const ORIGIN = new URL(BASE).origin;
const TOKEN = 'zzqq';
const results = [];
const expectTrue = (label, ok, detail = '') => {
  results.push({ label, ok });
  console.log(`  ${ok ? 'PASS' : 'FAIL'} ${label}${detail ? ' — ' + detail : ''}`);
};

// Scorecard quoting the user's own lines (the client re-verifies quotes). Levels 2, 2, 3, 2 → 75 (60-79).
function debriefPayload(messages) {
  const users = messages.filter(m => m.role === 'user').map(m => m.content);
  const ev = (t) => [{ turn: t, quote: users[t - 1] }];
  const rate = (id, level, t) => ({ id, level, evidence: level ? ev(t) : [], why: level ? 'Seen in the transcript.' : 'Not observed in this conversation.' });
  return {
    scorecard: { rubricVersion: 2, competencies: [rate('discovery', 0), rate('listening', 0), rate('value', 2, 1), rate('objections', 2, 3), rate('positions', 3, 2), rate('closing', 2, 6)],
      rewrites: [], nextTime: 'Pause after the number.', languageFlags: [] },
    overallScore: 75, observed: 4, annotations: Array.from({ length: 6 }, (_, i) => `Turn ${i + 1}: noted.`),
  };
}
const drillPayload = { score: 71, verdict: 'Solid anchor.', whatWorked: ['Specific number'], whatToImprove: ['Pause after the number'] };

/** Run the main flow; returns analytics logs, all requests, console errors. */
// client: play a Client conversations pack; otherwise Personal mode (set in tablestakes-prefs before load).
// fairAnswer: press that answer ("Yes" / "Partly" / "No") on the review's fairness question, then try another.
// after: called with the page and the run's logs once the flow is done (browser still open); its result is returned as `after`.
// toHistory: false leaves the page on the review instead of opening History at the end.
async function runFlow(query, { rateLimitTurn = 0, drill = false, planFirst = false, debriefFail = false, guessPick = null, gpc = false, client = false, openFail = false, fairAnswer = null, after = null, toHistory = true } = {}) {
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 375, height: 812 }, deviceScaleFactor: 1 });
  await ctx.addInitScript((mode) => {
    if (!localStorage.getItem('tablestakes-prefs')) localStorage.setItem('tablestakes-prefs', JSON.stringify({ planFirst: false, mode }));
  }, client ? 'client' : 'personal');
  if (gpc) await ctx.addInitScript(() => Object.defineProperty(Navigator.prototype, 'globalPrivacyControl', { get: () => true }));
  const page = await ctx.newPage();
  const analytics = [], requests = [], errors = [], events = [];
  let debriefErrorVisible = false, limitCardVisible = false, offerNoteVisible = false, openErrorVisible = false;
  let fair = null;
  // /api/events is answered here, so the check never writes to a real store; bodies are kept.
  await page.route('**/api/events', (route) => {
    events.push(route.request().postData() || '');
    return route.fulfill({ status: 204, body: '' });
  });
  page.on('console', (m) => {
    const t = m.text();
    if (t.startsWith('[analytics]')) analytics.push(t);
    if (m.type() === 'error') errors.push(t);
  });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('request', (r) => requests.push(`${r.method()} ${r.url()}`));
  let turn = 0, limited = false, openFailed = false;
  await page.route('**/api/negotiate', async (route) => {
    const b = JSON.parse(route.request().postData() || '{}');
    // A client pack opens with the client's line (no model call on the real route): a sealed
    // session and the opening's MAC
    if (b.type === 'open') {
      // openFail: the first opening fails (a 500), and Retry gets it
      if (openFail && !openFailed) {
        openFailed = true;
        return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Something went wrong. Try again.' }) });
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ message: 'Your fee is more than double the other quote.',
        replyMac: 'stubmac0'.padEnd(43, 'A'), sessionToken: 's1.'.padEnd(64, 'S') }) });
    }
    if (b.type === 'turn') {
      if (rateLimitTurn && b.turnNumber === rateLimitTurn && !limited) {
        limited = true;
        return route.fulfill({ status: 429, contentType: 'application/json', body: JSON.stringify({ error: 'Daily limit reached.' }) });
      }
      turn++;
      // Sealed session, as the real route: an opaque token on turn 1 and a MAC with every reply
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ message: `Reply ${turn}`, momentum: 50 + turn,
        replyMac: `stubmac${b.turnNumber}`.padEnd(43, 'A'), ...(b.turnNumber === 1 ? { sessionToken: 's1.'.padEnd(64, 'S') } : {}) }) });
    }
    // The debrief reveals the sealed strategy (Hardball in this stub) and scores the guess
    if (b.type === 'debrief') return debriefFail
      ? route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Something went wrong. Try again.' }) })
      : b.packId
        ? route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...debriefPayload(b.messages), mode: 'client', packId: b.packId,
          clientProfile: { label: 'Risk-averse', summary: 'Stub profile.' } }) })
        : route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...debriefPayload(b.messages), mode: 'personal', strategy: 'hardball', strategyLabel: 'Hardball',
        ...(typeof b.guess === 'string' ? { guess: { guessedId: b.guess, correct: b.guess === 'hardball' } } : {}) }) });
    if (b.type === 'drill') return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(drillPayload) });
    return route.fulfill({ status: 400, body: '{}' });
  });

  await page.goto(`${BASE}/${query}`, { waitUntil: 'networkidle' });
  if (drill) {
    await page.getByRole('button', { name: /One-move drills/ }).click(); await page.waitForTimeout(500);
    await page.getByRole('button', { name: /Anchoring/i }).first().click(); await page.waitForTimeout(600);
    await page.locator('textarea').last().fill(`My number is 11,000 ${TOKEN}.`);
    await page.getByRole('button', { name: /Submit|Grade|Send/i }).first().click();
    await page.waitForTimeout(1500);
  } else {
    if (client) await page.getByRole('button', { name: /too expensive/ }).click();
    else await page.locator('textarea').first().fill(`Custom scenario ${TOKEN}: renegotiating a lease with a landlord.`);
    // SETUP-1: one CTA; the Plan first switch decides prep vs straight in
    if (planFirst) await page.getByRole('switch').click();
    await page.getByRole('button', { name: client ? 'Start conversation' : 'Start negotiation', exact: true }).click(); await page.waitForTimeout(700);
    if (openFail) {
      openErrorVisible = await page.getByRole('alert').first().isVisible().catch(() => false);
      await page.getByRole('button', { name: 'Retry', exact: true }).click(); await page.waitForTimeout(700);
    }
    if (planFirst) {
      await page.getByRole('button', { name: 'Start Negotiation', exact: true }).click(); await page.waitForTimeout(700);
    }
    for (let t = 1; t <= 6; t++) {
      await page.locator('textarea').last().fill(`Turn ${t} ${TOKEN}: my number is 1,800 a month.`);
      await page.keyboard.press('Enter');
      await page.waitForTimeout(700);
      if (rateLimitTurn === t && limited && turn < t) {
        // FAIL-1: a 429 replaces the composer with the limit card for the rest of the game
        limitCardVisible = await page.getByTestId('limit-card').isVisible().catch(() => false);
        break;
      }
    }
    // GUESS-1: Random games ask "What were they playing?" before the reveal. Skip (sends nothing)
    // unless this run picks a strategy.
    const question = page.getByTestId('guess-question');
    if (!limitCardVisible && await question.waitFor({ timeout: 4000 }).then(() => true, () => false)) {
      await (guessPick
        ? question.getByRole('button', { name: guessPick, exact: true })
        : question.getByRole('button', { name: 'Skip', exact: true })).click();
    }
    await page.waitForTimeout(1800);
    if (debriefFail) {
      await page.waitForTimeout(2500);
      debriefErrorVisible = await page.getByTestId('debrief-failure').isVisible().catch(() => false);
    }
    // FAIR-1: one answer per review, then "Thanks." and every button aria-disabled (the pressed one
    // keeps keyboard focus); the feedback link is a mailto with the subject only
    if (fairAnswer && !debriefFail && !limitCardVisible) {
      const q = page.getByTestId('fairness-question');
      await q.scrollIntoViewIfNeeded();
      // Answer from the keyboard, as a keyboard or switch user would
      const chosen = q.getByRole('button', { name: fairAnswer, exact: true });
      await chosen.focus(); await page.keyboard.press('Enter'); await page.waitForTimeout(300);
      const focusAfter = await page.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? document.activeElement?.tagName);
      const other = q.getByRole('button', { name: fairAnswer === 'Yes' ? 'No' : 'Yes', exact: true });
      // A second press is refused: the buttons are aria-disabled, so a forced click does nothing
      await other.click({ force: true, timeout: 1000 }).catch(() => {}); await page.waitForTimeout(300);
      fair = {
        status: (await page.getByTestId('fairness-status').textContent())?.trim(),
        focusAfter,
        chosenId: `fairness-${fairAnswer.toLowerCase()}`,
        ariaDisabled: await q.getByRole('button').evaluateAll((bs) => bs.map((b) => b.getAttribute('aria-disabled'))),
        disabled: await q.getByRole('button').evaluateAll((bs) => bs.map((b) => b.disabled)),
        pressed: await q.getByRole('button').evaluateAll((bs) => bs.map((b) => b.getAttribute('aria-pressed'))),
        heights: await q.getByRole('button').evaluateAll((bs) => bs.map((b) => Math.round(b.getBoundingClientRect().height))),
        href: await page.getByTestId('review-feedback-link').getAttribute('href'),
      };
      await page.evaluate(() => window.scrollTo(0, 0)); await page.waitForTimeout(200);
    }
    // PASS-1: the Week Pass card logs a view when scrolled into sight, and a click explains itself
    const offer = page.getByTestId('pass-offer');
    if (!debriefFail && !limitCardVisible && await offer.isVisible().catch(() => false)) {
      await offer.scrollIntoViewIfNeeded(); await page.waitForTimeout(400);
      await page.getByTestId('pass-offer-button').click(); await page.waitForTimeout(300);
      offerNoteVisible = await page.getByTestId('pass-offer-note').isVisible().catch(() => false);
      await page.evaluate(() => window.scrollTo(0, 0)); await page.waitForTimeout(200);
    }
    if (toHistory) {
      await page.getByRole('button', { name: /History/ }).first().click().catch(() => {});
      await page.waitForTimeout(500);
    }
  }
  const afterResult = after ? await after(page, { analytics, events }) : null;
  await browser.close();
  return { analytics, requests, errors, events, debriefErrorVisible, limitCardVisible, offerNoteVisible, openErrorVisible, fair, after: afterResult };
}

const names = (logs) => logs.map((l) => l.split(' ')[1]);

// ── 1 + 2: debug on, ref=x ──
console.log('── 1–2. /?debug_analytics=1&ref=x: event order, no typed text ──');
const a = await runFlow('?debug_analytics=1&ref=x');
a.analytics.forEach((l) => console.log('    ' + l));
const flow = names(a.analytics).filter((n) => ['landing_view', 'scenario_selected', 'start', 'turn_sent', 'debrief_viewed'].includes(n));
expectTrue('order: landing_view, scenario_selected, start, turn_sent x6, debrief_viewed',
  JSON.stringify(flow) === JSON.stringify(['landing_view', 'scenario_selected', 'start', ...Array(6).fill('turn_sent'), 'debrief_viewed']), flow.join(', '));
expectTrue('landing_view {"src":"x"} logged once', a.analytics.filter((l) => l.startsWith('[analytics] landing_view')).join('|') === '[analytics] landing_view {"src":"x"}');
expectTrue('scenario_selected is custom', a.analytics.includes('[analytics] scenario_selected {"kind":"custom"}'));
expectTrue('start mode skip, history none (a fresh browser)', a.analytics.includes('[analytics] start {"mode":"skip","history":"none"}'));
const turns = a.analytics.filter((l) => l.startsWith('[analytics] turn_sent')).map((l) => JSON.parse(l.slice(l.indexOf('{'))).n);
expectTrue('turn_sent n = 1..6', JSON.stringify(turns) === '[1,2,3,4,5,6]', JSON.stringify(turns));
expectTrue('debrief_viewed has score_bucket 60-79 and difficulty', a.analytics.includes('[analytics] debrief_viewed {"score_bucket":"60-79","difficulty":"medium","mode":"personal"}'));
expectTrue('history_opened logged once', a.analytics.filter((l) => l === '[analytics] history_opened {}').length === 1);
expectTrue(`token "${TOKEN}" never appears in an analytics log`, !a.analytics.some((l) => l.includes(TOKEN)));
expectTrue('no invalid events dropped', !a.analytics.some((l) => l.includes('dropped invalid')));
expectTrue('no console errors', a.errors.length === 0, a.errors.slice(0, 3).join(' | '));

// ── 3: ref=evil ──
console.log('── 3. /?debug_analytics=1&ref=evil ──');
{
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const page = await (await browser.newContext({ viewport: { width: 375, height: 812 } })).newPage();
  const logs = [];
  page.on('console', (m) => { if (m.text().startsWith('[analytics]')) logs.push(m.text()); });
  await page.goto(`${BASE}/?debug_analytics=1&ref=evil`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(300);
  await browser.close();
  expectTrue('ref=evil logs src "direct"', logs.join('|') === '[analytics] landing_view {"src":"direct"}', logs.join(' | '));
}

// ── Drill + rate limit (debug on) ──
console.log('── Drill flow and a 429 ──');
const d = await runFlow('?debug_analytics=1', { drill: true });
expectTrue('drill: start{drill}, drill_started, drill_completed',
  JSON.stringify(d.analytics.slice(1)) === JSON.stringify([
    '[analytics] start {"mode":"drill","history":"none"}',
    '[analytics] drill_started {"type":"anchoring"}',
    '[analytics] drill_completed {"type":"anchoring","score_bucket":"60-79"}',
  ]), d.analytics.slice(1).join(' | '));
expectTrue(`drill: token "${TOKEN}" never logged`, !d.analytics.some((l) => l.includes(TOKEN)));
const r = await runFlow('?debug_analytics=1', { rateLimitTurn: 2 });
expectTrue('429 on a turn logs rate_limited', r.analytics.includes('[analytics] rate_limited {}'));
expectTrue('429 on a turn shows the limit card (FAIL-1)', r.limitCardVisible);
const df = await runFlow('?debug_analytics=1', { debriefFail: true });
expectTrue('debrief 500: failure card shown (FAIL-1 path)', df.debriefErrorVisible);
expectTrue('debrief 500: api_error {debrief} then debrief_failed, no debrief_viewed',
  df.analytics.includes('[analytics] api_error {"kind":"debrief"}') && df.analytics.includes('[analytics] debrief_failed {}') &&
  df.analytics.indexOf('[analytics] api_error {"kind":"debrief"}') < df.analytics.indexOf('[analytics] debrief_failed {}') &&
  !df.analytics.some((l) => l.includes('debrief_viewed')), df.analytics.slice(-3).join(' | '));
const pf = await runFlow('?debug_analytics=1', { planFirst: true });
expectTrue('Plan first on: CTA logs start {"mode":"prep","history":"none"} once', pf.analytics.filter((l) => l.startsWith('[analytics] start ')).join('|') === '[analytics] start {"mode":"prep","history":"none"}', pf.analytics.filter((l) => l.includes(' start ')).join(' | '));
expectTrue('Plan first on: turns and debrief still logged', pf.analytics.filter((l) => l.includes('turn_sent')).length === 6 && pf.analytics.some((l) => l.includes('debrief_viewed')));

const g = await runFlow('?debug_analytics=1', { guessPick: 'Evasive' });
const guessLogs = g.analytics.filter((l) => l.includes('strategy_guessed'));
// The stub's sealed strategy is Hardball, so the server scores the "Evasive" pick as a miss
expectTrue('GUESS-1: a pick logs strategy_guessed once with the server-scored "correct", before debrief_viewed',
  guessLogs.length === 1 && guessLogs[0] === '[analytics] strategy_guessed {"correct":false}' &&
  g.analytics.findIndex((l) => l.includes('strategy_guessed')) < g.analytics.findIndex((l) => l.includes('debrief_viewed')), guessLogs.join(' | '));
expectTrue('GUESS-1: Skip sends nothing', !a.analytics.some((l) => l.includes('strategy_guessed')));
expectTrue('PASS-1: pass_offer_viewed then pass_offer_clicked, once each, after debrief_viewed',
  a.analytics.filter((l) => l === '[analytics] pass_offer_viewed {}').length === 1 &&
  a.analytics.filter((l) => l === '[analytics] pass_offer_clicked {}').length === 1 &&
  a.analytics.indexOf('[analytics] debrief_viewed {"score_bucket":"60-79","difficulty":"medium","mode":"personal"}') < a.analytics.indexOf('[analytics] pass_offer_viewed {}') &&
  a.analytics.indexOf('[analytics] pass_offer_viewed {}') < a.analytics.indexOf('[analytics] pass_offer_clicked {}'),
  a.analytics.filter((l) => l.includes('pass_offer')).join(' | '));
expectTrue('PASS-1: pressing the pass shows the "not available yet" note', a.offerNoteVisible);

// Sent bodies of a run, and the debug-log form of a body
const sent = (run) => run.events.map((b) => { try { return JSON.parse(b); } catch { return null; } });
const asLog = (b) => `[analytics] ${b.e} ${JSON.stringify(b.p)}`;

// ── Client conversations (a pack) ──
console.log('── Client conversations: a pack, no guess, no Week Pass ──');
const c = await runFlow('?debug_analytics=1', { client: true });
c.analytics.forEach((l) => console.log('    ' + l));
const cflow = names(c.analytics).filter((x) => ['landing_view', 'scenario_selected', 'start', 'turn_sent', 'debrief_viewed'].includes(x));
expectTrue('client: landing_view, scenario_selected, start, turn_sent x6, debrief_viewed',
  JSON.stringify(cflow) === JSON.stringify(['landing_view', 'scenario_selected', 'start', ...Array(6).fill('turn_sent'), 'debrief_viewed']), cflow.join(', '));
expectTrue('client: scenario_selected is a pack', c.analytics.includes('[analytics] scenario_selected {"kind":"pack"}'));
expectTrue('client: start {"mode":"skip","history":"none"} once', c.analytics.filter((l) => l.startsWith('[analytics] start ')).join('|') === '[analytics] start {"mode":"skip","history":"none"}',
  c.analytics.filter((l) => l.startsWith('[analytics] start ')).join(' | '));
expectTrue('client: debrief_viewed carries mode "client"', c.analytics.includes('[analytics] debrief_viewed {"score_bucket":"60-79","difficulty":"medium","mode":"client"}'));
expectTrue('client: no strategy guess, no Week Pass events', !c.analytics.some((l) => /strategy_guessed|pass_offer/.test(l)));
expectTrue('client: sent events equal the logged events', JSON.stringify(sent(c).map(asLog)) === JSON.stringify(c.analytics));
expectTrue('client: no console errors', c.errors.length === 0, c.errors.slice(0, 3).join(' | '));
// A failed opening is counted under its own kind, then Retry opens the conversation
const of = await runFlow('?debug_analytics=1', { client: true, openFail: true });
expectTrue('failed opening: error with Retry shown', of.openErrorVisible);
expectTrue('failed opening: api_error {"kind":"open"} once, before the first turn_sent, and no api_error {"kind":"turn"}',
  of.analytics.filter((l) => l === '[analytics] api_error {"kind":"open"}').length === 1 &&
  of.analytics.indexOf('[analytics] api_error {"kind":"open"}') < of.analytics.findIndex((l) => l.startsWith('[analytics] turn_sent')) &&
  !of.analytics.includes('[analytics] api_error {"kind":"turn"}'), of.analytics.filter((l) => l.includes('api_error')).join(' | '));
expectTrue('failed opening: the event is sent as {"e":"api_error","p":{"kind":"open"}}', of.events.includes('{"e":"api_error","p":{"kind":"open"}}'), of.events.filter((b) => b.includes('api_error')).join(' | '));
expectTrue('failed opening: after Retry the game plays to its review', of.analytics.some((l) => l.includes('debrief_viewed')));

// ── FAIR-1: "Was this feedback fair?" on the review, both modes ──
console.log('── Fairness question: one answer per review, one enum-only event ──');
const MAILTO = 'mailto:hello@kitarun.com?subject=TableStakes%20feedback';
for (const [label, opts, answer, mode] of [['personal', {}, 'Partly', 'personal'], ['client', { client: true }, 'No', 'client']]) {
  const f = await runFlow('?debug_analytics=1', { ...opts, fairAnswer: answer });
  const logs = f.analytics.filter((l) => l.startsWith('[analytics] feedback_fair'));
  const want = `[analytics] feedback_fair {"answer":"${answer.toLowerCase()}","mode":"${mode}"}`;
  expectTrue(`${label}: feedback_fair logged once with the answer and the mode, after debrief_viewed`,
    logs.length === 1 && logs[0] === want &&
    f.analytics.findIndex((l) => l.includes('debrief_viewed')) < f.analytics.indexOf(want), logs.join(' | '));
  const bodies = f.events.filter((b) => b.includes('feedback_fair'));
  expectTrue(`${label}: sent once as exactly {e, p} with the answer and the mode`,
    bodies.length === 1 && bodies[0] === `{"e":"feedback_fair","p":{"answer":"${answer.toLowerCase()}","mode":"${mode}"}}`, bodies.join(' | '));
  expectTrue(`${label}: then "Thanks.", the three buttons aria-disabled (not disabled), the chosen one pressed, 44px tall`,
    f.fair && f.fair.status === 'Thanks.' && f.fair.ariaDisabled.length === 3 && f.fair.ariaDisabled.every((x) => x === 'true') &&
    f.fair.disabled.every((x) => x === false) &&
    f.fair.pressed.filter((x) => x === 'true').length === 1 && f.fair.heights.every((h) => h >= 44), JSON.stringify(f.fair));
  expectTrue(`${label}: answered from the keyboard, focus stays on the chosen button`, f.fair && f.fair.focusAfter === f.fair.chosenId,
    f.fair && `${f.fair.focusAfter} vs ${f.fair.chosenId}`);
  expectTrue(`${label}: the review's Send feedback link is the mailto with the subject only`, f.fair && f.fair.href === MAILTO, f.fair && f.fair.href);
  expectTrue(`${label}: no console errors`, f.errors.length === 0, f.errors.slice(0, 3).join(' | '));
}
expectTrue('no fairness answer, no feedback_fair event', ![a, c].some((run) => run.analytics.some((l) => l.includes('feedback_fair'))));
{
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const page = await (await browser.newContext({ viewport: { width: 375, height: 812 } })).newPage();
  await page.route('**/api/events', (route) => route.fulfill({ status: 204, body: '' }));
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  const link = page.getByTestId('footer-feedback-link');
  const box = await link.boundingBox();
  expectTrue('setup footer: Send feedback is the same mailto, 44px tall', (await link.getAttribute('href')) === MAILTO && !!box && box.height >= 44,
    `${await link.getAttribute('href')} ${box && box.height}`);
  await browser.close();
}

// ── HIST-1: the start event's history band, from this browser's saved games (replays not counted) ──
console.log('── HIST-1. start carries this browser\'s saved games as a band ──');
{
  // After one finished game: Start over from the review's first turn row (band 1-4); open the drills
  // (1-4); then the same game plus four replays of it (still 1-4: replays are not counted); then
  // five games (5+), from the drills and from a new game.
  const startsSince = (analytics, from) => analytics.slice(from).filter((l) => l.startsWith('[analytics] start '));
  const h = await runFlow('?debug_analytics=1', {
    toHistory: false,
    after: async (page, { analytics, events }) => {
      const out = {};
      const reopen = async () => { await page.reload({ waitUntil: 'networkidle' }); await page.waitForTimeout(300); };
      const drills = async () => {
        const from = analytics.length;
        await page.getByRole('button', { name: /One-move drills/ }).click(); await page.waitForTimeout(400);
        return startsSince(analytics, from);
      };
      out.saved = await page.evaluate(() => JSON.parse(localStorage.getItem('tablestakes_sessions') || '[]').length);
      // Start over on the review (turn 1's row): a new game from the same scenario, one game saved
      {
        const from = analytics.length;
        await page.getByTestId('turn-row-1').getByRole('button').first().click(); await page.waitForTimeout(200);
        await page.getByTestId('start-over-1').click(); await page.waitForTimeout(500);
        out.startOver = startsSince(analytics, from);
      }
      await reopen();
      out.oneGame = await drills();
      // Four replays of the saved game, made from the game the app itself saved
      out.withReplays = await page.evaluate(() => {
        const [g] = JSON.parse(localStorage.getItem('tablestakes_sessions'));
        const replays = [1, 2, 3, 4].map((i) => ({ ...g, id: `${g.id}-r${i}`, replayFromTurn: 2, replayOf: g.id }));
        localStorage.setItem('tablestakes_sessions', JSON.stringify([...replays, g]));
        return JSON.parse(localStorage.getItem('tablestakes_sessions')).length;
      });
      await reopen();
      out.replaysIgnored = await drills();
      // The app read the four replays back (they are shown in History, under their game), so the
      // band above left them out rather than storage dropping them
      await reopen();
      await page.getByRole('button', { name: /History/ }).first().click(); await page.waitForTimeout(500);
      out.replayTags = await page.getByTestId('replay-tag').count();
      await page.evaluate(() => {
        const all = JSON.parse(localStorage.getItem('tablestakes_sessions'));
        const g = all.find((s) => s.replayFromTurn === undefined);
        const games = [1, 2, 3, 4].map((i) => ({ ...g, id: `${g.id}-g${i}` }));
        localStorage.setItem('tablestakes_sessions', JSON.stringify([...all, ...games]));
      });
      await reopen();
      out.fiveGames = await drills();
      await reopen();
      const from = analytics.length;
      await page.locator('textarea').first().fill(`Custom scenario ${TOKEN}: a second lease negotiation.`);
      await page.getByRole('button', { name: 'Start negotiation', exact: true }).click(); await page.waitForTimeout(700);
      out.fiveGamesGame = startsSince(analytics, from);
      out.startBodies = events.filter((b) => b.includes('"e":"start"'));
      return out;
    },
  });
  const x = h.after;
  console.log('    ' + JSON.stringify(x));
  expectTrue('HIST-1: the finished game was saved', x.saved === 1, String(x.saved));
  expectTrue('HIST-1: Start over on the review after one saved game → start {"mode":"skip","history":"1-4"}', x.startOver.join('|') === '[analytics] start {"mode":"skip","history":"1-4"}', x.startOver.join(' | '));
  expectTrue('HIST-1: one saved game → start {"mode":"drill","history":"1-4"}', x.oneGame.join('|') === '[analytics] start {"mode":"drill","history":"1-4"}', x.oneGame.join(' | '));
  expectTrue('HIST-1: one game and four replays of it → still 1-4 (replays not counted)',
    x.withReplays === 5 && x.replayTags === 4 && x.replaysIgnored.join('|') === '[analytics] start {"mode":"drill","history":"1-4"}',
    `${x.withReplays} saved, ${x.replayTags} replays in History; ${x.replaysIgnored.join(' | ')}`);
  expectTrue('HIST-1: five saved games → 5+ from the drills', x.fiveGames.join('|') === '[analytics] start {"mode":"drill","history":"5+"}', x.fiveGames.join(' | '));
  expectTrue('HIST-1: five saved games → 5+ from a new game', x.fiveGamesGame.join('|') === '[analytics] start {"mode":"skip","history":"5+"}', x.fiveGamesGame.join(' | '));
  expectTrue('HIST-1: each start is sent as exactly {e, p} with mode and history, nothing else',
    JSON.stringify(x.startBodies) === JSON.stringify([
      '{"e":"start","p":{"mode":"skip","history":"none"}}',
      '{"e":"start","p":{"mode":"skip","history":"1-4"}}',
      '{"e":"start","p":{"mode":"drill","history":"1-4"}}',
      '{"e":"start","p":{"mode":"drill","history":"1-4"}}',
      '{"e":"start","p":{"mode":"drill","history":"5+"}}',
      '{"e":"start","p":{"mode":"skip","history":"5+"}}',
    ]), x.startBodies.join(' | '));
  expectTrue(`HIST-1: token "${TOKEN}" never sent`, !h.events.some((b) => b.includes(TOKEN)));
  expectTrue('HIST-1: no invalid events dropped, no console errors', !h.analytics.some((l) => l.includes('dropped invalid')) && h.errors.length === 0, h.errors.slice(0, 3).join(' | '));
}

// ── 4 + 5: no debug ──
console.log('── 4–5. Without debug_analytics ──');
const n = await runFlow('?ref=x');
expectTrue('no [analytics] logs without debug_analytics', n.analytics.length === 0, n.analytics.join(' | '));
const offOrigin = [...a.requests, ...n.requests, ...d.requests].filter((x) => !x.split(' ')[1].startsWith(ORIGIN));
expectTrue('no off-origin requests', offOrigin.length === 0, offOrigin.slice(0, 3).join(', '));
const apiCalls = (reqs) => reqs.filter((x) => x.includes('/api/negotiate')).length;
expectTrue('model API calls are exactly 6 turns + 1 debrief', apiCalls(n.requests) === 7 && apiCalls(a.requests) === 7, `${apiCalls(n.requests)} / ${apiCalls(a.requests)}`);
const analyticsRequests = [...a.requests, ...n.requests].filter((x) => /analytics|collect|beacon|track/i.test(new URL(x.split(' ')[1]).pathname));
expectTrue('no analytics-looking requests besides our own /api/events', analyticsRequests.length === 0, analyticsRequests.join(', '));
const eventRequests = [...a.requests, ...n.requests].filter((x) => x.includes('/api/events'));
expectTrue('every /api/events request is a same-origin POST', eventRequests.length > 0 && eventRequests.every((x) => x === `POST ${ORIGIN}/api/events`), eventRequests.slice(0, 2).join(', '));
// ANL-2: each sent body is exactly {e, p} with enum props, and the debug log and the sends match one for one
const allBodies = [...a.events, ...n.events, ...d.events];
expectTrue(`token "${TOKEN}" never appears in a sent event`, allBodies.length > 0 && !allBodies.some((b) => b.includes(TOKEN)));
expectTrue('every sent body is exactly {e, p}', [a, n, d].every((run) => sent(run).every((b) => b && JSON.stringify(Object.keys(b).sort()) === '["e","p"]')));
expectTrue('debug run: sent events equal the logged events, in order', JSON.stringify(sent(a).map(asLog)) === JSON.stringify(a.analytics), `${a.events.length} sent / ${a.analytics.length} logged`);
expectTrue('no-debug run: the same events are sent without logging', JSON.stringify(sent(n).map((b) => b.e)) === JSON.stringify(names(a.analytics)), sent(n).map((b) => b.e).join(','));

// ── 6: Global Privacy Control ──
console.log('── 6. Global Privacy Control set ──');
const gp = await runFlow('?debug_analytics=1', { gpc: true });
expectTrue('GPC: events are still logged locally with debug on', gp.analytics.some((l) => l.includes('debrief_viewed')));
expectTrue('GPC: nothing is sent to /api/events', gp.events.length === 0 && !gp.requests.some((x) => x.includes('/api/events')), `${gp.events.length} sent`);
if (process.env.SMOKE_REQUESTS_OUT) {
  const normalised = n.requests
    .map((x) => x.replace(ORIGIN, ''))
    .filter((x) => !/\/_next\/|__nextjs|webpack-hmr|\.hot-update\./.test(x))
    .sort();
  fs.writeFileSync(process.env.SMOKE_REQUESTS_OUT, JSON.stringify(normalised, null, 2));
  console.log(`  wrote request list (${normalised.length}) to ${process.env.SMOKE_REQUESTS_OUT}`);
}

const failed = results.filter((x) => !x.ok);
console.log(`── ${results.length - failed.length}/${results.length} checks passed ──`);
process.exit(failed.length ? 1 : 0);
