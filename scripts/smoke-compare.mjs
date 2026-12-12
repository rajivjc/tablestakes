// Session comparison check (COMPARE-1) at 375x812 and 1280x900 with seeded history. No API calls.
// Usage: start the app (npx next dev -p 3100, or next start), then
//   SMOKE_BASE=http://127.0.0.1:3100 [SMOKE_OUT=/some/dir] node scripts/smoke-compare.mjs
// Needs Playwright with Chromium available globally (it is not a project dependency).
// Exits 1 if any check fails.
import { createRequire } from 'module';
import fs from 'fs';
import os from 'os';
import path from 'path';
const require_ = createRequire(import.meta.url);
const { chromium } = require_('playwright');

const BASE = process.env.SMOKE_BASE || 'http://127.0.0.1:3100';
const OUT = process.env.SMOKE_OUT || fs.mkdtempSync(path.join(os.tmpdir(), 'tablestakes-compare-'));
fs.mkdirSync(OUT, { recursive: true });

const results = [];
const expectTrue = (label, ok, detail = '') => {
  results.push({ label, ok });
  console.log(`  ${ok ? 'PASS' : 'FAIL'} ${label}${detail ? ' — ' + detail : ''}`);
};

const turns = Array.from({ length: 6 }, (_, i) => ({ turnNumber: i + 1, userMessage: `Move ${i + 1}`, aiResponse: `Reply ${i + 1}`, momentum: 50 }));
const plan = (score) => ({ score, assessment: 'Seeded.', stuckTo: [], deviations: [] });
const mk = (id, day, title, strategy, difficulty, score, momentum, used, missed, extra = {}) => ({
  id, timestamp: `2026-12-0${day}T10:00:00.000Z`,
  scenario: { title, description: 'Seeded.', isCustom: false },
  strategy, difficulty, score, momentum, turns,
  debrief: { summary: '', annotations: [], tacticsUsed: used, missedOpportunities: missed, languageFlags: [], keyTakeaway: 'Seeded.' },
  ...extra,
});
const HARDBALL = { id: 'hardball', name: 'Hardball' };
// Newest first, as stored
const sessions = [
  mk('c3', 8, 'Salary Negotiation', HARDBALL, 'hard', 62, [50, 55, 61, 66, 63, 70, 72], ['Silence after the ask', 'Reframing around budget cycles'], ['Never set an opening number', 'Accepted the first deadline'], { planAdherence: plan(65) }),
  mk('c2', 5, 'Vendor Pricing', { id: 'evasive', name: 'Evasive' }, 'medium', 71, [50, 52, 58, 60, 65, 68, 71], ['Pinned them to a number'], []),
  mk('c1', 1, 'Salary Negotiation', HARDBALL, 'medium', 50, [50, 48, 45, 50, 47, 44, 41], ['silence after the ask.'], ['Let them anchor first'], { planAdherence: plan(40) }),
];
const EXPECTED_SUMMARY = 'Score up 12. You missed the anchor both times.';

for (const [name, viewport] of [['375', { width: 375, height: 812 }], ['1280', { width: 1280, height: 900 }]]) {
  console.log(`── ${name}px ──`);
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const page = await (await browser.newContext({ viewport, deviceScaleFactor: name === '375' ? 2 : 1 })).newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  await page.route('**/api/**', (route) => route.fulfill({ status: 500, body: '{}' }));
  // Anonymous usage events are expected; any other API call here is a mistake (500 above).
  await page.route('**/api/events', (route) => route.fulfill({ status: 204, body: '' }));
  await page.goto(BASE, { waitUntil: 'networkidle' });
  // Personal history: Personal mode, so History shows the four-skill radar (Client mode draws
  // its own radar from client sessions only)
  await page.evaluate((s) => { localStorage.setItem('tablestakes_sessions', s); localStorage.setItem('tablestakes-prefs', JSON.stringify({ planFirst: false, mode: 'personal' })); }, JSON.stringify(sessions));
  await page.reload({ waitUntil: 'networkidle' });
  await page.getByRole('button', { name: /History/ }).first().click();
  await page.waitForTimeout(600);

  // Enter selection mode
  const compareBtn = page.getByRole('button', { name: 'Compare', exact: true });
  const cb = await compareBtn.boundingBox();
  expectTrue(`${name}: Compare entry is visible and ≥44px tall`, !!cb && cb.height >= 44, cb ? `${Math.round(cb.width)}x${Math.round(cb.height)}` : 'missing');
  await compareBtn.click(); await page.waitForTimeout(300);
  const picker = page.getByTestId('compare-picker');
  expectTrue(`${name}: picker shows one row per session`, (await picker.getByRole('checkbox').count()) === 3);
  const go = picker.getByRole('button', { name: 'Compare', exact: true });
  expectTrue(`${name}: Compare disabled with 0 selected`, await go.isDisabled());

  // Cancel exits, then re-enter
  await picker.getByRole('button', { name: 'Cancel' }).click(); await page.waitForTimeout(200);
  expectTrue(`${name}: Cancel returns to the list`, (await page.getByTestId('compare-picker').count()) === 0 && await page.getByText('Past Sessions').isVisible());
  await page.getByRole('button', { name: 'Compare', exact: true }).click(); await page.waitForTimeout(300);

  const rows = page.getByTestId('compare-picker').getByRole('checkbox');
  await rows.nth(0).click(); // c3 (newest)
  expectTrue(`${name}: Compare disabled with 1 selected`, await page.getByTestId('compare-picker').getByRole('button', { name: 'Compare', exact: true }).isDisabled());
  await rows.nth(2).click(); // c1 (oldest)
  expectTrue(`${name}: Compare enabled with 2 selected`, await page.getByTestId('compare-picker').getByRole('button', { name: 'Compare', exact: true }).isEnabled());
  expectTrue(`${name}: a third row is blocked`, (await rows.nth(1).getAttribute('aria-disabled')) === 'true');
  // Playwright will not click an aria-disabled control; force it to prove the app ignores the tap too
  await rows.nth(1).click({ force: true });
  expectTrue(`${name}: blocked row stays unchecked`, (await rows.nth(1).getAttribute('aria-checked')) === 'false');
  await page.getByTestId('compare-picker').getByRole('button', { name: 'Compare', exact: true }).click(); await page.waitForTimeout(400);

  // Comparison
  const view = page.getByTestId('compare-view');
  expectTrue(`${name}: comparison visible`, await view.isVisible());
  const summary = ((await page.getByTestId('compare-summary').textContent()) || '').trim();
  expectTrue(`${name}: summary line renders`, summary === EXPECTED_SUMMARY, summary);
  const deltas = await view.getByTestId('compare-delta').allTextContents();
  expectTrue(`${name}: score delta reads "+12 (up 12)"`, deltas[0] === '+12 (up 12)', JSON.stringify(deltas));
  expectTrue(`${name}: plan adherence and final momentum deltas present`, deltas.includes('+25 (up 25)') && deltas.includes('+31 (up 31)'), JSON.stringify(deltas));
  expectTrue(`${name}: "both" marker on the shared tactic`, (await view.getByText('both', { exact: true }).count()) === 2);
  const labels = await view.locator('p').filter({ hasText: /^(Earlier|Later) · / }).allTextContents();
  expectTrue(`${name}: older session labelled Earlier · Dec 1`, labels[0] === 'Earlier · Dec 1' && labels[1] === 'Later · Dec 8', labels.slice(0, 2).join(' | '));
  expectTrue(`${name}: two momentum sparklines`, (await view.locator('svg[role="img"]').count()) === 2);
  const headings = await page.evaluate(() => [...document.querySelectorAll('h1,h2,h3,h4,h5,h6')].filter((h) => h.offsetParent !== null).map((h) => Number(h.tagName[1])));
  const jumps = headings.filter((lvl, i) => i > 0 && lvl > headings[i - 1] + 1);
  expectTrue(`${name}: heading levels never skip`, jumps.length === 0, headings.join(','));
  const subtle = await view.evaluate((el) => [...el.querySelectorAll('*')].filter((n) => n.childNodes.length && [...n.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim()) && getComputedStyle(n).color === 'rgb(58, 58, 68)').length);
  expectTrue(`${name}: no text in the subtle colour`, subtle === 0, String(subtle));
  const layout = await view.evaluate((el) => {
    const grid = el.querySelector('section .grid');
    const [c1, c2] = grid.children;
    const a = c1.getBoundingClientRect(), b = c2.getBoundingClientRect();
    return { sideBySide: Math.abs(a.top - b.top) < 2 && b.left > a.left, stacked: b.top > a.top && Math.abs(a.left - b.left) < 2 };
  });
  expectTrue(`${name}: ${name === '375' ? 'stacked, older on top' : 'two columns, older on the left'}`, name === '375' ? layout.stacked : layout.sideBySide, JSON.stringify(layout));
  const o = await page.evaluate(() => ({ s: document.documentElement.scrollWidth, w: window.innerWidth }));
  expectTrue(`${name}: no horizontal overflow`, o.s <= o.w, JSON.stringify(o));
  await page.screenshot({ path: `${OUT}/compare-${name}.png`, fullPage: true });

  // Back
  await page.getByRole('button', { name: 'Back to history' }).click(); await page.waitForTimeout(300);
  expectTrue(`${name}: Back returns to the list on the Negotiations tab`,
    (await page.getByTestId('compare-view').count()) === 0 && await page.getByText('Past Sessions').isVisible() && (await page.getByTestId('skill-radar').count()) === 1);
  expectTrue(`${name}: no console errors`, errors.length === 0, errors.slice(0, 2).join(' | '));
  await browser.close();
}

console.log('── 1 session: no Compare entry ──');
{
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const page = await (await browser.newContext({ viewport: { width: 375, height: 812 } })).newPage();
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.evaluate((s) => localStorage.setItem('tablestakes_sessions', s), JSON.stringify(sessions.slice(0, 1)));
  await page.reload({ waitUntil: 'networkidle' });
  await page.getByRole('button', { name: /History/ }).first().click(); await page.waitForTimeout(500);
  expectTrue('1 session: no Compare button', (await page.getByRole('button', { name: 'Compare', exact: true }).count()) === 0);
  await browser.close();
}

console.log('── Scorecard session beside a legacy one ──');
{
  // A schema-2 session: six competency ratings quoting its own user turns, score computed from the levels.
  const rate = (id, level, turn) => ({ id, level, evidence: level ? [{ turn, quote: `Move ${turn}` }] : [], why: level ? 'Seen in the transcript.' : 'Not observed in this conversation.' });
  const scorecard = { rubricVersion: 1, competencies: [rate('discovery', 0), rate('listening', 1, 2), rate('value', 2, 3), rate('objections', 0), rate('positions', 3, 1), rate('closing', 0)],
    rewrites: [{ turn: 2, original: 'Move 2', better: 'What would make this work on your side?', competency: 'listening' }], nextTime: 'Ask before you counter.', languageFlags: [] };
  const base = mk('s4', 9, 'Salary Negotiation', HARDBALL, 'medium', 99, [50, 52, 55, 58, 60, 62, 64], [], []);
  const annotations = [{ turnNumber: 1, text: 'Opened with a number.' }, { turnNumber: 2, text: 'Asked about their constraint.' }];
  const sc = { ...base, schemaVersion: 2, scorecard, debrief: { ...base.debrief, annotations } };
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const page = await (await browser.newContext({ viewport: { width: 375, height: 812 } })).newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  await page.route('**/api/events', (route) => route.fulfill({ status: 204, body: '' }));
  await page.goto(BASE, { waitUntil: 'networkidle' });
  // Both seeds are Personal (no mode stored): open History on Personal
  await page.evaluate((s) => { localStorage.setItem('tablestakes_sessions', s); localStorage.setItem('tablestakes-prefs', JSON.stringify({ planFirst: false, mode: 'personal' })); }, JSON.stringify([sc, sessions[0]]));
  await page.reload({ waitUntil: 'networkidle' });
  await page.getByRole('button', { name: /History/ }).first().click(); await page.waitForTimeout(600);
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('tablestakes_sessions'))[0]);
  await page.locator('.session-card-enter').first().getByRole('button').first().click(); await page.waitForTimeout(400);
  const card = page.getByTestId('session-scorecard');
  const strip = await card.locator('[data-testid^="competency-"]:not([data-testid="competency-strip"])').count();
  const dial = ((await card.locator('[data-testid="debrief-dial"] svg text').first().textContent().catch(() => '')) || '').trim();
  expectTrue('history card renders the scorecard: 6 competencies, computed overall 67 (stored 99 ignored)', strip === 6 && dial === '67', JSON.stringify({ strip, dial, storedScore: stored.score }));
  const notes = ((await card.getByTestId('session-turn-notes').textContent().catch(() => '')) || '');
  expectTrue('history scorecard card shows the stored turn-by-turn notes', /Turn-by-Turn/.test(notes) && /Opened with a number\./.test(notes) && /Asked about their constraint\./.test(notes), notes.slice(0, 120));
  await page.getByRole('button', { name: 'Compare', exact: true }).click(); await page.waitForTimeout(300);
  const rows = page.getByTestId('compare-picker').getByRole('checkbox');
  await rows.nth(0).click(); await rows.nth(1).click();
  await page.getByTestId('compare-picker').getByRole('button', { name: 'Compare', exact: true }).click(); await page.waitForTimeout(400);
  const lists = await page.getByTestId('compare-levels').allTextContents();
  const compRow = page.getByTestId('compare-competency-row');
  const compCells = await compRow.locator('.grid > div').count();
  const compLabel = ((await compRow.locator('.grid > div p').first().textContent().catch(() => '')) || '').trim();
  expectTrue('comparison shows the Competencies row for the scorecard side only (six levels, no legacy cell)',
    lists.length === 1 && compCells === 1 && /^Later · /.test(compLabel) && /Strong/.test(lists[0]) && (await page.getByTestId('compare-levels').locator('li').count()) === 6,
    JSON.stringify({ lists: lists.map((t) => t.slice(0, 60)), compCells, compLabel }));
  const scoreRow = ((await page.getByTestId('compare-score-row').textContent()) || '').replace(/\s+/g, ' ').trim();
  const scoreDelta = await page.getByTestId('compare-score-row').getByTestId('compare-delta').count();
  const summary2 = ((await page.getByTestId('compare-summary').textContent()) || '').trim();
  expectTrue('legacy beside scorecard: the score row reads "Different scoring methods" with no delta',
    /^Different scoring methods/.test(scoreRow) && /Earlier scoring/.test(scoreRow) && /Scorecard/.test(scoreRow) && scoreDelta === 0 && /^Different scoring methods\./.test(summary2),
    JSON.stringify({ scoreRow, scoreDelta, summary2 }));
  const o = await page.evaluate(() => ({ s: document.documentElement.scrollWidth, w: window.innerWidth }));
  expectTrue('scorecard comparison: no horizontal overflow at 375px', o.s <= o.w, JSON.stringify(o));
  await page.screenshot({ path: `${OUT}/compare-scorecard-375.png`, fullPage: true });
  expectTrue('scorecard session: no console errors', errors.length === 0, errors.slice(0, 2).join(' | '));
  await browser.close();
}

console.log('── History by mode: 2 client scorecard, 1 personal scorecard, 2 legacy ──');
{
  // Stored newest first. Scorecard scores are recomputed from the levels on read:
  // client A (positions 3, value 2) → 83, client B (listening 1, value 1) → 33, personal (positions 2, value 2) → 67.
  const rate = (id, level, turn = 1) => ({ id, level, evidence: level ? [{ turn, quote: `Move ${turn}` }] : [], why: level ? 'Seen.' : 'Not observed in this conversation.' });
  const card = (levels) => ({ rubricVersion: 1, competencies: ['discovery', 'listening', 'value', 'objections', 'positions', 'closing'].map((id, i) => rate(id, levels[id] || 0, (i % 6) + 1)),
    rewrites: [], nextTime: 'Ask first.', languageFlags: [] });
  const reasonTurns = turns.map((t, i) => ({ ...t, momentum: 50 + (i + 1) * 3, ...(i === 0 ? { stanceReason: 'Heard the value, still worried about the budget.' } : {}) }));
  const scoredSession = (id, day, extra, levels) => ({ ...mk(id, day, 'Renewal with a price rise', { id: 'renewal-price-rise', name: 'Budget-pressured' }, 'medium', 0, [53, 56, 59, 62, 65, 68], [], []),
    schemaVersion: 2, scorecard: card(levels), turns: reasonTurns,
    debrief: { summary: 'Ask first.', annotations: [{ turnNumber: 1, text: 'Opened with the value.' }], tacticsUsed: [], missedOpportunities: [], languageFlags: [], keyTakeaway: 'Ask first.' }, ...extra });
  const mixed = [
    scoredSession('mc2', 9, { mode: 'client', packId: 'renewal-price-rise' }, { positions: 3, value: 2 }),
    scoredSession('mp1', 8, { mode: 'personal', scenario: { title: 'Salary Negotiation', description: 'Seeded.', isCustom: false }, strategy: HARDBALL }, { positions: 2, value: 2 }),
    scoredSession('mc1', 7, { mode: 'client', packId: 'renewal-price-rise' }, { listening: 1, value: 1 }),
    mk('ml2', 4, 'Salary Negotiation', HARDBALL, 'medium', 95, [50, 55, 60, 65, 70, 75], ['Anchored high'], []),
    mk('ml1', 2, 'Vendor Pricing', { id: 'evasive', name: 'Evasive' }, 'medium', 15, [50, 45, 40, 35, 30, 25], [], ['Never anchored']),
  ];
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const page = await (await browser.newContext({ viewport: { width: 375, height: 812 }, deviceScaleFactor: 2 })).newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  await page.route('**/api/**', (route) => route.fulfill({ status: 500, body: '{}' }));
  await page.route('**/api/events', (route) => route.fulfill({ status: 204, body: '' }));
  await page.goto(BASE, { waitUntil: 'networkidle' });
  // Client mode is current (the default): History opens on Client conversations
  await page.evaluate((s) => { localStorage.setItem('tablestakes_sessions', s); localStorage.removeItem('tablestakes-prefs'); }, JSON.stringify(mixed));
  await page.reload({ waitUntil: 'networkidle' });
  await page.getByRole('button', { name: /History/ }).first().click(); await page.waitForTimeout(600);

  const sw = page.getByTestId('history-mode');
  const pressed = async () => (await sw.locator('button[aria-pressed="true"]').textContent() || '').trim();
  const swBox = await sw.getByRole('button', { name: 'Personal', exact: true }).boundingBox();
  expectTrue('History opens on the current mode (Client conversations); switch buttons ≥44px', (await pressed()) === 'Client conversations' && !!swBox && swBox.height >= 44, JSON.stringify({ pressed: await pressed(), h: swBox && swBox.height }));
  const read = async () => ({
    cards: await page.locator('.session-card-enter').count(),
    stats: ((await page.locator('.grid.grid-cols-3').first().evaluate((el) => el.innerText)) || '').replace(/\s+/g, ' ').trim(),
    scoredNote: ((await page.getByTestId('stats-scored').textContent().catch(() => '')) || '').trim(),
    points: await page.locator('[data-testid="trend-point"]').count(),
    earlierPoints: await page.locator('[data-testid="trend-earlier"] circle').count(),
    earlierLabel: ((await page.getByTestId('trend-earlier-label').textContent().catch(() => '')) || '').trim(),
    tags: await page.getByTestId('earlier-scoring-tag').count(),
    radar: await page.getByTestId('skill-radar').count(),
  });
  const client = await read();
  expectTrue('Client tab: 2 sessions, average 58 over the two client scorecards, two trend points, no Earlier scoring',
    client.cards === 2 && /^2 Sessions 58 Avg Score 83 Best Score$/i.test(client.stats) && client.points === 2 && client.earlierPoints === 0 && client.earlierLabel === '' && client.tags === 0 && client.scoredNote === '',
    JSON.stringify(client));

  // The Personal tab: 1 scorecard + 2 legacy; the average is the scorecard's 67 alone, never (67 + 95 + 15) / 3
  await sw.getByRole('button', { name: 'Personal', exact: true }).click(); await page.waitForTimeout(400);
  const personal = await read();
  expectTrue('Personal tab: 3 sessions, average and best 67 from the one scorecard session (legacy 95 and 15 not averaged)',
    (await pressed()) === 'Personal' && personal.cards === 3 && /^3 Sessions 67 Avg Score 67 Best Score$/i.test(personal.stats)
      && personal.scoredNote === '1 scored. 2 with earlier scoring, not averaged.' && personal.tags === 2,
    JSON.stringify(personal));
  expectTrue('Personal trend: one point on the line, the two legacy points as the faint "Earlier scoring" series, no average line',
    personal.points === 1 && personal.earlierPoints === 2 && /^Earlier scoring: a different method, not in the line or the average\.$/.test(personal.earlierLabel)
      && (await page.getByText('avg', { exact: true }).count()) === 0,
    JSON.stringify(personal));
  const prefs = JSON.parse(await page.evaluate(() => localStorage.getItem('tablestakes-prefs')) || '{}');
  expectTrue('the History choice is saved in tablestakes-prefs (historyMode), the setup mode untouched', prefs.historyMode === 'personal' && prefs.mode === 'client', JSON.stringify(prefs));

  // Compare in Personal lists Personal sessions only; legacy beside scorecard is labelled
  await page.getByRole('button', { name: 'Compare', exact: true }).click(); await page.waitForTimeout(300);
  const pickRows = page.getByTestId('compare-picker').getByRole('checkbox');
  const pickCount = await pickRows.count();
  const pickText = (await page.getByTestId('compare-picker').textContent() || '');
  await pickRows.nth(0).click(); await pickRows.nth(1).click();
  await page.getByTestId('compare-picker').getByRole('button', { name: 'Compare', exact: true }).click(); await page.waitForTimeout(400);
  const scoreRow = ((await page.getByTestId('compare-score-row').textContent()) || '').replace(/\s+/g, ' ').trim();
  const compCells = await page.getByTestId('compare-competency-row').locator('.grid > div').count();
  expectTrue('Compare picker shows the 3 Personal sessions only; legacy vs scorecard reads "Different scoring methods", competencies for the scorecard side only',
    pickCount === 3 && !/Budget-pressured/.test(pickText) && /Earlier scoring/.test(pickText) && /^Different scoring methods/.test(scoreRow)
      && (await page.getByTestId('compare-score-row').getByTestId('compare-delta').count()) === 0 && compCells === 1,
    JSON.stringify({ pickCount, scoreRow, compCells }));
  await page.screenshot({ path: `${OUT}/history-mixed-compare-375.png`, fullPage: true });
  await page.getByRole('button', { name: 'Back to history' }).click(); await page.waitForTimeout(300);

  // The stance reason is kept in the expanded History card
  await page.locator('.session-card-enter').first().getByRole('button').first().click(); await page.waitForTimeout(400);
  const reasonLine = ((await page.getByTestId('session-turn-reason-1').first().textContent().catch(() => '')) || '').replace(/\s+/g, ' ').trim();
  expectTrue('expanded History card shows turn 1\'s change and reason (Personal wording: Momentum)', reasonLine === 'Momentum +3 · Heard the value, still worried about the budget.', reasonLine);
  await page.screenshot({ path: `${OUT}/history-mixed-personal-375.png`, fullPage: true });

  // Reopen History: the saved choice wins over the current mode
  await page.getByRole('button', { name: 'Back to setup' }).click(); await page.waitForTimeout(400);
  await page.getByRole('button', { name: /History/ }).first().click(); await page.waitForTimeout(500);
  expectTrue('reopening History keeps the Personal choice', (await pressed()) === 'Personal');
  // Drills tab follows the switch too (no drills seeded in either mode)
  await page.getByRole('button', { name: 'Drills', exact: true }).click(); await page.waitForTimeout(300);
  expectTrue('Drills tab renders under the Personal choice', await page.getByText('No drills yet').isVisible());
  // Changing the mode on setup clears History's own choice: History opens on the new mode
  await page.getByRole('button', { name: 'Back to setup' }).click(); await page.waitForTimeout(400);
  await page.getByTestId('mode-toggle').getByRole('button', { name: 'Personal' }).click(); await page.waitForTimeout(200);
  await page.getByTestId('mode-toggle').getByRole('button', { name: 'Client conversations' }).click(); await page.waitForTimeout(200);
  await page.getByRole('button', { name: /History/ }).first().click(); await page.waitForTimeout(500);
  const prefs2 = JSON.parse(await page.evaluate(() => localStorage.getItem('tablestakes-prefs')) || '{}');
  expectTrue('after a mode change on setup, History opens on the current mode again', (await pressed()) === 'Client conversations' && !('historyMode' in prefs2), JSON.stringify(prefs2));

  // Clear History in Client clears client sessions only
  await page.getByRole('button', { name: 'Clear History', exact: true }).click(); await page.waitForTimeout(200);
  const confirmText = ((await page.getByText(/This will delete your saved/).textContent().catch(() => '')) || '').trim();
  await page.getByRole('button', { name: 'Delete All', exact: true }).click(); await page.waitForTimeout(300);
  const left = await page.evaluate(() => JSON.parse(localStorage.getItem('tablestakes_sessions') || '[]').map((s) => s.id));
  const otherNote = ((await page.getByTestId('history-other-mode').textContent().catch(() => '')) || '').trim();
  expectTrue('Clear History in Client deletes client sessions only and points to the Personal ones',
    confirmText === 'This will delete your saved client conversations. This cannot be undone.' && JSON.stringify(left) === JSON.stringify(['mp1', 'ml2', 'ml1']) && otherNote === '3 sessions under Personal.',
    JSON.stringify({ confirmText, left, otherNote }));
  const o = await page.evaluate(() => ({ s: document.documentElement.scrollWidth, w: window.innerWidth }));
  expectTrue('History by mode: no horizontal overflow at 375px', o.s <= o.w, JSON.stringify(o));
  expectTrue('History by mode: no console errors', errors.length === 0, errors.slice(0, 2).join(' | '));
  await browser.close();
}

console.log('── Rubric v1 beside rubric v2 (both scorecards) ──');
{
  // A stored v1 scorecard stays readable after rubric v2: History shows both, and Compare keeps
  // the delta (same levels, same maths) and notes "Rubric v1" on the older side.
  const rate = (id, level, turn = 1) => ({ id, level, evidence: level ? [{ turn, quote: `Move ${turn}` }] : [], why: level ? 'Seen.' : 'Not observed in this conversation.' });
  const card = (rubricVersion, levels) => ({ rubricVersion, competencies: ['discovery', 'listening', 'value', 'objections', 'positions', 'closing'].map((id, i) => rate(id, levels[id] || 0, (i % 6) + 1)),
    rewrites: [], nextTime: 'Ask first.', languageFlags: [] });
  const scored = (id, day, rubricVersion, levels) => ({ ...mk(id, day, 'Salary Negotiation', HARDBALL, 'medium', 0, [50, 52, 55, 58, 60, 62], [], []),
    mode: 'personal', schemaVersion: 2, scorecard: card(rubricVersion, levels) });
  // v1: positions 2, value 1 → 50; v2: positions 3, value 2 → 83
  const pair = [scored('rv2', 6, 2, { positions: 3, value: 2 }), scored('rv1', 3, 1, { positions: 2, value: 1 })];
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const page = await (await browser.newContext({ viewport: { width: 375, height: 812 } })).newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  await page.route('**/api/**', (route) => route.fulfill({ status: 500, body: '{}' }));
  await page.route('**/api/events', (route) => route.fulfill({ status: 204, body: '' }));
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.evaluate((s) => { localStorage.setItem('tablestakes_sessions', s); localStorage.setItem('tablestakes-prefs', JSON.stringify({ planFirst: false, mode: 'personal' })); }, JSON.stringify(pair));
  await page.reload({ waitUntil: 'networkidle' });
  await page.getByRole('button', { name: /History/ }).first().click(); await page.waitForTimeout(600);
  const cards = await page.locator('.session-card-enter').count();
  const stats = ((await page.locator('.grid.grid-cols-3').first().evaluate((el) => el.innerText)) || '').replace(/\s+/g, ' ').trim();
  const tags = await page.getByTestId('earlier-scoring-tag').count();
  expectTrue('History reads the v1 and v2 scorecards alike: 2 sessions, average 67 of 50 and 83, best 83, no Earlier scoring tag',
    cards === 2 && /^2 Sessions 67 Avg Score 83 Best Score$/i.test(stats) && tags === 0, JSON.stringify({ cards, stats, tags }));
  await page.getByRole('button', { name: 'Compare', exact: true }).click(); await page.waitForTimeout(300);
  const rows = page.getByTestId('compare-picker').getByRole('checkbox');
  await rows.nth(0).click(); await rows.nth(1).click();
  await page.getByTestId('compare-picker').getByRole('button', { name: 'Compare', exact: true }).click(); await page.waitForTimeout(400);
  const scoreRow = ((await page.getByTestId('compare-score-row').textContent()) || '').replace(/\s+/g, ' ').trim();
  const delta = ((await page.getByTestId('compare-score-row').getByTestId('compare-delta').textContent().catch(() => '')) || '').trim();
  const notes = await page.getByTestId('compare-rubric-note').allTextContents();
  const levels = await page.getByTestId('compare-levels').count();
  const summary = ((await page.getByTestId('compare-summary').textContent()) || '').trim();
  expectTrue('Compare v1 vs v2: "Rubric v1" under the older score and its levels only, the delta kept, both level lists',
    /^Score\s*Earlier · Dec 3\s*50\s*Rubric v1\s*Later · Dec 6\s*83/.test(scoreRow) && /33/.test(delta) && notes.length === 2 && notes.every((t) => t.trim() === 'Rubric v1')
      && levels === 2 && /^Score up 33\./.test(summary) && !/Rubric v2/.test(scoreRow),
    JSON.stringify({ scoreRow, delta, notes, levels, summary }));
  const o = await page.evaluate(() => ({ s: document.documentElement.scrollWidth, w: window.innerWidth }));
  expectTrue('rubric v1/v2 comparison: no horizontal overflow at 375px', o.s <= o.w, JSON.stringify(o));
  await page.screenshot({ path: `${OUT}/compare-rubric-versions-375.png`, fullPage: true });
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('tablestakes_sessions')).map((x) => x.scorecard && x.scorecard.rubricVersion));
  expectTrue('the stored rubric versions are left as they were (2, 1)', JSON.stringify(stored) === '[2,1]', JSON.stringify(stored));
  expectTrue('rubric v1/v2: no console errors', errors.length === 0, errors.slice(0, 2).join(' | '));
  await browser.close();
}

const failed = results.filter((r) => !r.ok);
console.log(`── ${results.length - failed.length}/${results.length} checks passed; screenshots in ${OUT} ──`);
process.exit(failed.length ? 1 : 0);
