// RETURN-1 UI check at 375x812 with seeded storage (no API calls): drill picker recommendation
// and Best/Last, single-session trend, session card takeaway line, insight order, Clear History
// link, and the Drills-tab call to action (hidden until page.tsx passes onOpenDrills).
// Usage: start the app (npx next dev -p 3100, or next start), then
//   SMOKE_BASE=http://127.0.0.1:3100 [SMOKE_OUT=/some/dir] node scripts/smoke-return.mjs
// Needs Playwright with Chromium available globally (it is not a project dependency).
// Exits 1 if any check fails.
import { createRequire } from 'module';
import fs from 'fs';
import os from 'os';
import path from 'path';
const require_ = createRequire(import.meta.url);
const { chromium } = require_('playwright');

const BASE = process.env.SMOKE_BASE || 'http://127.0.0.1:3100';
const OUT = process.env.SMOKE_OUT || fs.mkdtempSync(path.join(os.tmpdir(), 'tablestakes-return-'));
fs.mkdirSync(OUT, { recursive: true });

const results = [];
const expectTrue = (label, ok, detail = '') => {
  results.push({ label, ok });
  console.log(`  ${ok ? 'PASS' : 'FAIL'} ${label}${detail ? ' — ' + detail : ''}`);
};

const HARDBALL = { id: 'hardball', name: 'Hardball' };
const LONG_TAKEAWAY = 'You opened strong, held the anchor through two rounds of pushback, then conceded the signing bonus without asking for anything in return, which cost you the final two turns.';
const session = (id, day, score, extra = {}) => ({
  id, timestamp: `2026-12-${String(day).padStart(2, '0')}T10:00:00.000Z`,
  scenario: { title: 'Salary Negotiation', description: 'Seeded.', isCustom: false },
  strategy: HARDBALL, difficulty: 'hard', score, momentum: [50, 55, 60, 58, 62, 64], turns: [],
  debrief: { summary: '', annotations: [], tacticsUsed: [], missedOpportunities: [], languageFlags: [], keyTakeaway: 'Seeded takeaway.' },
  ...extra,
});
// A Personal scorecard session (the current scoring method): six competency levels quoting its own
// turns; the overall is recomputed from the levels on read (all 1 → 33; one 2 → 39; two 2s → 44)
const scTurns = Array.from({ length: 6 }, (_, i) => ({ turnNumber: i + 1, userMessage: `Move ${i + 1}`, aiResponse: 'No.', momentum: 50 }));
const scSession = (id, day, levels, extra = {}) => ({
  ...session(id, day, 0, extra), mode: 'personal', schemaVersion: 2, turns: scTurns,
  scorecard: { rubricVersion: 1, competencies: ['discovery', 'listening', 'value', 'objections', 'positions', 'closing'].map((cid, i) => ({ id: cid, level: levels[i],
    evidence: levels[i] ? [{ turn: i + 1, quote: `Move ${i + 1}` }] : [], why: levels[i] ? 'Seen.' : 'Not observed in this conversation.' })), rewrites: [], nextTime: 'x', languageFlags: [] },
});
const drill = (id, type, score, ago) => ({ id, timestamp: Date.now() - ago, type, scenarioId: `${type}-1`, scenarioTitle: 'x', userResponse: 'x', score, verdict: 'x', whatWorked: [], whatToImprove: [] });

async function open(seed) {
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const page = await (await browser.newContext({ viewport: { width: 375, height: 812 }, deviceScaleFactor: 2 })).newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  await page.route('**/api/**', (r) => r.fulfill({ status: 500, body: '{}' }));
  // Anonymous usage events are expected; any other API call here is a mistake (500 above).
  await page.route('**/api/events', (route) => route.fulfill({ status: 204, body: '' }));
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.evaluate(([s, d, m]) => {
    localStorage.clear();
    if (s) localStorage.setItem('tablestakes_sessions', s);
    if (d) localStorage.setItem('tablestakes-drills', d);
    if (m) localStorage.setItem('tablestakes-prefs', JSON.stringify({ planFirst: false, mode: m }));
  }, [seed.sessions ? JSON.stringify(seed.sessions) : null, seed.drills ? JSON.stringify(seed.drills) : null, seed.mode ?? null]);
  await page.reload({ waitUntil: 'networkidle' });
  return { browser, page, errors };
}
const openPicker = async (page) => { await page.getByRole('button', { name: /One-move drills|Practice one moment/ }).click(); await page.waitForTimeout(600); };
const openHistory = async (page) => { await page.getByRole('button', { name: /History/ }).first().click(); await page.waitForTimeout(600); };
const noOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

// 1. Empty storage
console.log('── 1. Empty storage ──');
{
  const { browser, page, errors } = await open({});
  await openPicker(page);
  expectTrue('picker: no Recommended tag', (await page.getByTestId('drill-recommended').count()) === 0);
  expectTrue('picker: no Best/Last without drills', (await page.locator('[data-testid^="drill-stats-"]').count()) === 0);
  await page.getByRole('button', { name: 'Back to setup' }).click(); await page.waitForTimeout(400);
  await openHistory(page);
  await page.getByRole('button', { name: 'Drills', exact: true }).click(); await page.waitForTimeout(300);
  const cta = await page.getByRole('button', { name: 'Try a one-move drill' }).count();
  // WIRE-1 passes onOpenDrills from page.tsx, so the empty Drills tab now offers the CTA
  let opensPicker = false;
  if (cta === 1) {
    await page.getByRole('button', { name: 'Try a one-move drill' }).click(); await page.waitForTimeout(500);
    opensPicker = await page.getByRole('button', { name: /Anchoring/ }).first().isVisible().catch(() => false);
  }
  expectTrue('Drills tab CTA shown and opens the picker (WIRE-1 wired onOpenDrills)', cta === 1 && opensPicker, `count=${cta}, opensPicker=${opensPicker}`);
  expectTrue('no console errors', errors.length === 0, errors.slice(0, 2).join(' | '));
  await browser.close();
}

// 2. Rule 'missed' for walking-away (Personal: these are Personal sessions and drills)
console.log('── 2. Recommendation from debriefs (Personal) ──');
{
  const sessions = [
    session('m2', 8, 55, { debrief: { summary: '', annotations: [], tacticsUsed: [], missedOpportunities: ['Never named a BATNA'], languageFlags: [], keyTakeaway: 'x' } }),
    session('m1', 5, 52, { debrief: { summary: '', annotations: [], tacticsUsed: [], missedOpportunities: ['Did not mention the competing offer'], languageFlags: [], keyTakeaway: 'x' } }),
  ];
  const { browser, page, errors } = await open({ sessions, mode: 'personal' });
  await openPicker(page);
  const tags = page.getByTestId('drill-recommended');
  expectTrue('exactly one Recommended tag', (await tags.count()) === 1);
  expectTrue('tag sits on Walking Away', (await page.getByTestId('drill-row-walking-away').getByTestId('drill-recommended').count()) === 1);
  const reason = ((await page.getByTestId('drill-recommended-reason').textContent()) || '').trim();
  expectTrue('reason line from recommendDrill', reason === 'Your debriefs keep flagging a missing walk-away or alternative.', reason);
  const reasonColor = await page.getByTestId('drill-recommended-reason').evaluate((el) => getComputedStyle(el).color);
  expectTrue('reason in muted', reasonColor === 'rgb(139, 139, 152)', reasonColor);
  expectTrue('no overflow', await noOverflow(page));
  await page.screenshot({ path: `${OUT}/picker-recommended.png`, fullPage: true });
  expectTrue('no console errors', errors.length === 0, errors.slice(0, 2).join(' | '));
  await browser.close();
}

// 3. One session
console.log('── 3. One session ──');
{
  const { browser, page, errors } = await open({ sessions: [scSession('one', 3, [2, 2, 1, 1, 0, 0], { debrief: { summary: '', annotations: [], tacticsUsed: [], missedOpportunities: [], languageFlags: [], keyTakeaway: LONG_TAKEAWAY } })], mode: 'personal' });
  await openHistory(page);
  await page.waitForTimeout(1200);
  const trend = page.locator('div', { has: page.getByRole('heading', { name: 'Score Trend' }) }).last();
  expectTrue('trend plots one point', (await trend.locator('svg circle').count()) === 1);
  expectTrue('trend says "1 down. Trend appears after 2."', ((await page.getByTestId('trend-single').textContent()) || '').trim() === '1 down. Trend appears after 2.');

  // 5. Session card: primary line and one clamped takeaway line
  const primary = ((await page.getByTestId('session-primary').first().textContent()) || '').trim();
  expectTrue('card primary line is strategy · difficulty · date', /^Hardball · Hard · (Today|Yesterday|\d+ days ago|[A-Z][a-z]{2} \d{1,2})$/.test(primary), primary);
  const take = page.getByTestId('session-takeaway').first();
  const m = await take.evaluate((el) => { const cs = getComputedStyle(el); const r = el.getBoundingClientRect(); return { h: r.height, lh: parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.5, clipped: el.scrollHeight > el.clientHeight + 1, right: r.right }; });
  expectTrue('takeaway renders on one line and is clipped', m.h <= m.lh * 1.25 && m.clipped, JSON.stringify(m));
  expectTrue('takeaway stays inside the viewport', m.right <= 375, String(m.right));
  expectTrue('GUESS-1 tag position kept (no tag without a guess)', (await page.getByTestId('guess-tag').count()) === 0);
  await page.screenshot({ path: `${OUT}/history-one-session.png`, fullPage: true });
  await page.getByTestId('session-primary').first().click(); await page.waitForTimeout(300);
  expectTrue('full takeaway shown when expanded', await page.getByText(LONG_TAKEAWAY, { exact: true }).last().isVisible());
  expectTrue('no overflow', await noOverflow(page));

  // 6. Clear History is a quiet link with a 44px tap height and still confirms
  const clear = page.getByRole('button', { name: 'Clear History', exact: true });
  const box = await clear.boundingBox();
  const border = await clear.evaluate((el) => getComputedStyle(el).borderTopWidth);
  expectTrue('Clear History: text link, ≥44px tall', box.height >= 44 && border === '0px', `${Math.round(box.width)}x${Math.round(box.height)} border=${border}`);
  await clear.click(); await page.waitForTimeout(200);
  expectTrue('Clear History still asks to confirm', await page.getByRole('button', { name: 'Delete All' }).isVisible());
  expectTrue('Export · Import row kept', await page.getByRole('button', { name: 'Export', exact: true }).isVisible());
  expectTrue('no console errors', errors.length === 0, errors.slice(0, 2).join(' | '));
  await browser.close();
}

// 4. Drills: Best and Last (Personal)
console.log('── 4. Drill history in the picker (Personal) ──');
{
  const drills = [drill('a3', 'anchoring', 64, 1000), drill('a2', 'anchoring', 82, 2000), drill('a1', 'anchoring', 50, 3000), drill('r1', 'reframing', 71, 4000)];
  const { browser, page, errors } = await open({ drills, mode: 'personal' });
  await openPicker(page);
  const a = ((await page.getByTestId('drill-stats-anchoring').textContent()) || '').trim();
  const r = ((await page.getByTestId('drill-stats-reframing').textContent()) || '').trim();
  expectTrue('anchoring shows Best 82 · Last 64', a === 'Best 82 · Last 64', a);
  expectTrue('reframing shows Best 71 · Last 71', r === 'Best 71 · Last 71', r);
  expectTrue('types without history show no stats', (await page.getByTestId('drill-stats-countering').count()) === 0);
  const tagRow = await page.getByTestId('drill-recommended').count();
  expectTrue('drill history alone still gives one recommendation (rule untried)', tagRow === 1 && (await page.getByTestId('drill-row-countering').getByTestId('drill-recommended').count()) === 1);
  expectTrue('no overflow', await noOverflow(page));
  await page.screenshot({ path: `${OUT}/picker-stats.png`, fullPage: true });
  expectTrue('no console errors', errors.length === 0, errors.slice(0, 2).join(' | '));
  await browser.close();
}

// Client conversations with Personal history only: no recommendation (no default tag)
console.log('── Client conversations, Personal history only ──');
{
  const sessions = [
    session('p2', 8, 55, { debrief: { summary: '', annotations: [], tacticsUsed: [], missedOpportunities: ['Never named a BATNA'], languageFlags: [], keyTakeaway: 'x' } }),
    session('p1', 5, 52),
  ];
  const drills = [drill('pa1', 'anchoring', 90, 3000)];
  const { browser, page, errors } = await open({ sessions, drills, mode: 'client' });
  await openPicker(page);
  expectTrue('client picker with Personal history only: no Recommended tag', (await page.getByTestId('drill-recommended').count()) === 0);
  expectTrue('no console errors', errors.length === 0, errors.slice(0, 2).join(' | '));
  await browser.close();
}

// 2c/4c. Client conversations: recommendations and stats read client results only
console.log('── Client conversations: recommendation, stats and the recommended drill ──');
{
  const rate = (id, level) => ({ id, level, evidence: level ? [{ turn: 1, quote: 'My first move' }] : [], why: level ? 'Seen.' : 'Not observed in this conversation.' });
  const turns = Array.from({ length: 6 }, (_, i) => ({ turnNumber: i + 1, userMessage: i === 0 ? 'My first move' : `Move ${i + 1}`, aiResponse: 'x', momentum: 50 }));
  const clientSession = {
    ...session('cs1', 10, 67), mode: 'client', packId: 'renewal-price-rise', schemaVersion: 2, turns,
    scenario: { title: 'Renewal with a price rise', description: 'Seeded.', isCustom: false },
    scorecard: { rubricVersion: 1, competencies: [rate('discovery', 3), rate('listening', 1), rate('value', 2), rate('objections', 2), rate('positions', 3), rate('closing', 2)], rewrites: [], nextTime: 'x', languageFlags: [] },
  };
  const cdrill = (id, type, n, score, ago) => ({ ...drill(id, type, score, ago), schemaVersion: 2, mode: 'client', scenarioId: `client-${type}-${n}` });
  // Personal drills (no mode) must not count here; one client listening drill already done
  const drills = [cdrill('cl1', 'listening', 1, 45, 1000), cdrill('cd1', 'discovery', 2, 80, 2000), drill('pa1', 'anchoring', 90, 3000)];
  const { browser, page, errors } = await open({ sessions: [clientSession], drills, mode: 'client' });
  // Return strip: the competency reason, and it opens the recommended client drill
  const strip = ((await page.getByTestId('return-strip').textContent()) || '').trim();
  expectTrue('client return strip names the weakest competency', /Listening rates lowest on your scorecards\. Say back what you heard\./.test(strip), strip);
  await openPicker(page);
  const rows = await page.locator('[data-testid^="drill-row-"]').evaluateAll((els) => els.map((e) => e.dataset.testid.replace('drill-row-', '')));
  expectTrue('client picker: seven moments in conversation order', rows.join(',') === 'discovery,listening,reframing,countering,anchoring,walking-away,closing', rows.join(','));
  expectTrue('client picker: Recommended sits on Showing you heard them', (await page.getByTestId('drill-row-listening').getByTestId('drill-recommended').count()) === 1 && (await page.getByTestId('drill-recommended').count()) === 1);
  const ls = ((await page.getByTestId('drill-stats-listening').textContent()) || '').trim();
  expectTrue('client stats read client drills only (no anchoring stats from the Personal drill)', ls === 'Best 45 · Last 45' && (await page.getByTestId('drill-stats-anchoring').count()) === 0, ls);
  const count = ((await page.getByTestId('drill-count-listening').textContent()) || '').trim();
  expectTrue('client row says how many of its 3 drills are done', count === 'Listening · 1 of 3 done', count);
  expectTrue('no overflow', await noOverflow(page));
  await page.screenshot({ path: `${OUT}/picker-client-recommended.png`, fullPage: true });
  // The recommended row opens the first listening drill not yet practised (client-listening-2)
  await page.getByTestId('drill-row-listening').click(); await page.waitForTimeout(500);
  const scenarioTitle = await page.getByText('Invoice Nobody Can Explain').count();
  const heading = ((await page.locator('h2').first().textContent()) || '').trim();
  expectTrue('recommended row opens the unpractised client drill', scenarioTitle === 1 && heading === 'Showing you heard them', `${heading} ${scenarioTitle}`);
  expectTrue('no console errors', errors.length === 0, errors.slice(0, 2).join(' | '));
  await browser.close();
}

// Pattern insights: weakness first (display order only)
console.log('── Insight order ──');
{
  // Improving scorecard scores (33 → 39 → 44) against Hardball, average 39: detectPatterns returns improvement,
  // then weakness. A legacy 95 in between is Earlier scoring and does not join the run or the average.
  const sessions = [scSession('p3', 9, [2, 2, 1, 1, 1, 1]), session('legacy', 8, 95), scSession('p2', 8, [2, 1, 1, 1, 1, 1]), scSession('p1', 7, [1, 1, 1, 1, 1, 1])];
  const { browser, page } = await open({ sessions, mode: 'personal' });
  await openHistory(page);
  const items = await page.locator('h3', { hasText: 'Pattern Insights' }).locator('xpath=..').locator(':scope > div').allTextContents();
  const first = items.find((t) => /struggle|on a roll/.test(t)) || '';
  expectTrue('weakness insight listed before the improvement insight', /struggle against Hardball/.test(first), items.join(' | '));
  await browser.close();
}

const failed = results.filter((r) => !r.ok);
console.log(`── ${results.length - failed.length}/${results.length} checks passed; screenshots in ${OUT} ──`);
process.exit(failed.length ? 1 : 0);
