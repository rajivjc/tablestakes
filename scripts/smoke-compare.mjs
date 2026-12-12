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
  await page.evaluate((s) => localStorage.setItem('tablestakes_sessions', s), JSON.stringify([sc, sessions[0]]));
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
  const legacyNote = await page.getByTestId('compare-view').getByText('Not rated by competency', { exact: true }).count();
  expectTrue('comparison shows a Competencies row: legacy side "Not rated by competency", scorecard side lists six levels',
    lists.length === 1 && legacyNote === 1 && /Strong/.test(lists[0]) && (await page.getByTestId('compare-levels').locator('li').count()) === 6, JSON.stringify({ lists: lists.map((t) => t.slice(0, 60)), legacyNote }));
  const o = await page.evaluate(() => ({ s: document.documentElement.scrollWidth, w: window.innerWidth }));
  expectTrue('scorecard comparison: no horizontal overflow at 375px', o.s <= o.w, JSON.stringify(o));
  await page.screenshot({ path: `${OUT}/compare-scorecard-375.png`, fullPage: true });
  expectTrue('scorecard session: no console errors', errors.length === 0, errors.slice(0, 2).join(' | '));
  await browser.close();
}

const failed = results.filter((r) => !r.ok);
console.log(`── ${results.length - failed.length}/${results.length} checks passed; screenshots in ${OUT} ──`);
process.exit(failed.length ? 1 : 0);
