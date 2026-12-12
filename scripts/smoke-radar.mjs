// Skill radar check (RADAR-1) at 375x812 and 1280x900 with seeded history. No API calls.
// Usage: start the app (npx next dev -p 3100, or next start), then
//   SMOKE_BASE=http://127.0.0.1:3100 [SMOKE_OUT=/some/dir] node scripts/smoke-radar.mjs
// Needs Playwright with Chromium available globally (it is not a project dependency).
// Exits 1 if any check fails.
import { createRequire } from 'module';
import fs from 'fs';
import os from 'os';
import path from 'path';
const require_ = createRequire(import.meta.url);
const { chromium } = require_('playwright');

const BASE = process.env.SMOKE_BASE || 'http://127.0.0.1:3100';
const OUT = process.env.SMOKE_OUT || fs.mkdtempSync(path.join(os.tmpdir(), 'tablestakes-radar-'));
fs.mkdirSync(OUT, { recursive: true });

const results = [];
const expectTrue = (label, ok, detail = '') => {
  results.push({ label, ok });
  console.log(`  ${ok ? 'PASS' : 'FAIL'} ${label}${detail ? ' — ' + detail : ''}`);
};

const turns = Array.from({ length: 6 }, (_, i) => ({ turnNumber: i + 1, userMessage: `Move ${i + 1}`, aiResponse: `Reply ${i + 1}`, momentum: 50 }));
const mk = (i, score, used, missed) => ({
  id: `r${i}`, timestamp: `2026-12-0${i}T10:00:00.000Z`,
  scenario: { title: 'Salary Negotiation', description: 'Seeded.', isCustom: false },
  strategy: { id: 'hardball', name: 'Hardball' }, difficulty: 'medium', score,
  momentum: [50, 52, 55, 58, 60, 61, score], turns,
  debrief: { summary: '', annotations: [], tacticsUsed: used, missedOpportunities: missed, languageFlags: [], keyTakeaway: 'Seeded.' },
});
const sessions = [
  mk(3, 64, ['Strong opening anchor', 'Pushed back on the first offer'], ['Never named a BATNA']),
  mk(2, 58, ['Anchored with market data'], ['No walk-away point stated', 'Conceded without a trade']),
  mk(1, 52, ['Reframed around shared goals'], ['Did not mention the competing offer']),
];
const now = Date.now();
const drills = [
  { id: 'd1', timestamp: now - 1000, type: 'anchoring', scenarioId: 'anchoring-1', scenarioTitle: 'x', userResponse: 'x', score: 78, verdict: 'x', whatWorked: [], whatToImprove: [] },
  { id: 'd2', timestamp: now - 2000, type: 'walking-away', scenarioId: 'walking-away-1', scenarioTitle: 'x', userResponse: 'x', score: 38, verdict: 'x', whatWorked: [], whatToImprove: [] },
];

// Personal history unless the seed says otherwise: Client mode draws its own six-axis radar
// from client sessions and client drills only (checked at the end).
async function open(viewport, seed, { scale = 1, mode = 'personal' } = {}) {
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const page = await (await browser.newContext({ viewport, deviceScaleFactor: scale })).newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  await page.route('**/api/**', (route) => route.fulfill({ status: 500, body: '{}' }));
  // Anonymous usage events are expected; any other API call here is a mistake (500 above).
  await page.route('**/api/events', (route) => route.fulfill({ status: 204, body: '' }));
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.evaluate(([s, d, m]) => {
    localStorage.setItem('tablestakes_sessions', s);
    localStorage.setItem('tablestakes-drills', d);
    localStorage.setItem('tablestakes-prefs', JSON.stringify({ planFirst: false, mode: m }));
  }, [JSON.stringify(seed.sessions), JSON.stringify(seed.drills), mode]);
  await page.reload({ waitUntil: 'networkidle' });
  await page.getByRole('button', { name: /History/ }).first().click();
  await page.waitForTimeout(600);
  return { browser, page, errors };
}

async function overflow(page) {
  return page.evaluate(() => {
    const vw = window.innerWidth;
    const radar = document.querySelector('[data-testid="skill-radar"]');
    // Elements inside the visually hidden (.sr-only, clipped to 1px) table are not visible and are excluded
    const offEls = radar ? [...radar.querySelectorAll('*')].filter((el) => { const b = el.getBoundingClientRect(); return b.width > 0 && (b.right > vw + 1 || b.left < -1); }) : [];
    const off = offEls.filter((el) => !el.closest('.sr-only')).length;
    const offHidden = offEls.length - off;
    return { scroll: document.documentElement.scrollWidth, vw, off, offHidden };
  });
}

for (const [name, viewport] of [['375', { width: 375, height: 812 }], ['1280', { width: 1280, height: 900 }]]) {
  console.log(`── ${name}px, 3 sessions + 2 drills ──`);
  const { browser, page, errors } = await open(viewport, { sessions, drills }, { scale: name === '375' ? 2 : 1 });
  const radar = page.getByTestId('skill-radar');
  expectTrue(`${name}: radar visible`, await radar.isVisible());
  const svg = radar.locator('svg[role="img"]');
  const label = (await svg.getAttribute('aria-label')) || '';
  expectTrue(`${name}: svg role=img with an aria-label naming all four skills`,
    /^Skill radar\. Anchoring \d+, Countering \d+, Walking Away \d+, Reframing \d+\. Weakest: walking away \(\d+\)\.$/.test(label), label);
  expectTrue(`${name}: visually hidden table has 4 rows`, (await radar.locator('table.sr-only tbody tr').count()) === 4);
  const caption = ((await page.getByTestId('skill-radar-caption').textContent()) || '').trim();
  expectTrue(`${name}: caption names the weakest axis`, /^Weakest: walking away \(\d+\)$/.test(caption), caption);
  const o = await overflow(page);
  expectTrue(`${name}: no horizontal overflow`, o.scroll <= o.vw && o.off === 0, JSON.stringify(o));
  const fills = await svg.evaluate((el) => [...el.querySelectorAll('text')].map((t) => getComputedStyle(t).fill));
  expectTrue(`${name}: no radar text in the subtle colour`, !fills.includes('rgb(58, 58, 68)'), [...new Set(fills)].join(' '));
  const box = await svg.boundingBox();
  expectTrue(`${name}: radar keeps a readable size`, box.width >= 280 && box.width <= 362, `${Math.round(box.width)}x${Math.round(box.height)}`);
  await radar.screenshot({ path: `${OUT}/radar-${name}.png` });
  await page.screenshot({ path: `${OUT}/history-${name}.png`, fullPage: true });
  expectTrue(`${name}: no console errors`, errors.length === 0, errors.slice(0, 2).join(' | '));
  await browser.close();
}

console.log('── 375px, thresholds and null axes ──');
{
  const { browser, page } = await open({ width: 375, height: 812 }, { sessions: sessions.slice(0, 2), drills: drills.slice(0, 1).concat(drills.slice(0, 1).map((d) => ({ ...d, id: 'd9' }))) });
  expectTrue('2 sessions + 2 drills: no radar', (await page.getByTestId('skill-radar').count()) === 0);
  await browser.close();
}
{
  const fourDrills = ['anchoring', 'anchoring', 'countering', 'countering'].map((type, i) => ({ ...drills[0], id: `x${i}`, type, score: 60 + i * 5 }));
  const { browser, page, errors } = await open({ width: 375, height: 812 }, { sessions: [], drills: fourDrills });
  const radar = page.getByTestId('skill-radar');
  expectTrue('0 sessions + 4 drills: radar visible', await radar.isVisible());
  const label = (await radar.locator('svg').getAttribute('aria-label')) || '';
  expectTrue('null axes read "no data" in the label', label.includes('Walking Away no data') && label.includes('Reframing no data'), label);
  expectTrue('null axes draw dashed spokes', (await radar.locator('line[stroke-dasharray]').count()) === 2);
  const o = await overflow(page);
  expectTrue('drills-only: no horizontal overflow', o.scroll <= o.vw && o.off === 0, JSON.stringify(o));
  await radar.screenshot({ path: `${OUT}/radar-375-null-axes.png` });
  // Clearing drill history must refresh the radar at once (STATUS §5 #22)
  await page.getByRole('button', { name: 'Drills', exact: true }).click(); await page.waitForTimeout(300);
  await page.getByRole('button', { name: 'Clear Drill History' }).click();
  await page.getByRole('button', { name: 'Delete All' }).click(); await page.waitForTimeout(300);
  expectTrue('clearing drill history removes the radar immediately', (await page.getByTestId('skill-radar').count()) === 0);
  expectTrue('drills-only: no console errors', errors.length === 0, errors.slice(0, 2).join(' | '));
  await browser.close();
}

// Client conversations: six competency axes from client sessions and client drills
const rate = (id, level) => ({ id, level, evidence: level ? [{ turn: 1, quote: 'Move 1' }] : [], why: level ? 'Seen.' : 'Not observed in this conversation.' });
const clientSession = (i, levels) => ({
  ...mk(i, 60, [], []), mode: 'client', packId: 'renewal-price-rise', schemaVersion: 2,
  scenario: { title: 'Renewal with a price rise', description: 'Seeded.', isCustom: false },
  scorecard: { rubricVersion: 1, competencies: ['discovery', 'listening', 'value', 'objections', 'positions', 'closing'].map((id, k) => rate(id, levels[k])), rewrites: [], nextTime: 'x', languageFlags: [] },
});
const clientSeed = {
  sessions: [clientSession(3, [3, 1, 2, 0, 2, 2]), clientSession(2, [2, 1, 2, 2, 3, 1]), clientSession(1, [3, 2, 0, 1, 2, 0])],
  drills: [
    { ...drills[0], id: 'c1', mode: 'client', schemaVersion: 2, type: 'closing', scenarioId: 'client-closing-1', score: 40 },
    { ...drills[0], id: 'c2', mode: 'client', schemaVersion: 2, type: 'walking-away', scenarioId: 'client-walking-away-1', score: 70 },
    ...drills, // Personal drills: not read by the client radar
  ],
};
for (const [name, viewport] of [['375', { width: 375, height: 812 }], ['1280', { width: 1280, height: 900 }]]) {
  console.log(`── ${name}px, Client conversations: 3 client sessions + 2 client drills ──`);
  const { browser, page, errors } = await open(viewport, clientSeed, { scale: name === '375' ? 2 : 1, mode: 'client' });
  const radar = page.getByTestId('skill-radar');
  expectTrue(`${name}: client radar visible with six axes`, (await radar.isVisible()) && (await radar.getAttribute('data-axes')) === '6');
  const label = (await radar.locator('svg[role="img"]').getAttribute('aria-label')) || '';
  expectTrue(`${name}: aria-label names the six competencies in rubric order`,
    /^Skill radar\. Discovery \d+, Listening \d+, Value framing \d+, Objections \d+, Positions \d+, Closing \d+\. Weakest: listening \(\d+\)\.$/.test(label), label);
  expectTrue(`${name}: visually hidden table has 6 rows`, (await radar.locator('table.sr-only tbody tr').count()) === 6);
  const o = await overflow(page);
  expectTrue(`${name}: no horizontal overflow`, o.scroll <= o.vw && o.off === 0, JSON.stringify(o));
  const box = await radar.locator('svg[role="img"]').boundingBox();
  expectTrue(`${name}: radar keeps a readable size`, box.width >= 280 && box.width <= 362, `${Math.round(box.width)}x${Math.round(box.height)}`);
  await radar.screenshot({ path: `${OUT}/radar-client-${name}.png` });
  expectTrue(`${name}: no console errors`, errors.length === 0, errors.slice(0, 2).join(' | '));
  await browser.close();
}
{
  // Client mode with Personal history only: no client evidence, so no radar
  const { browser, page } = await open({ width: 375, height: 812 }, { sessions, drills }, { mode: 'client' });
  expectTrue('Client mode, Personal history only: no radar', (await page.getByTestId('skill-radar').count()) === 0);
  const note = ((await page.getByTestId('history-other-mode').textContent()) || '').trim();
  expectTrue('Client mode, Personal history only: History opens on Client and says where the Personal sessions are', note === `${sessions.length} sessions under Personal.`, note);
  await page.getByTestId('history-mode').getByRole('button', { name: 'Personal', exact: true }).click(); await page.waitForTimeout(400);
  const radar = page.getByTestId('skill-radar');
  expectTrue('switching History to Personal shows the four-skill radar from that history', (await radar.count()) === 1 && (await radar.getAttribute('data-axes')) !== '6');
  await browser.close();
}
{
  // Both modes in storage: each History view's radar reads its own mode only
  const { browser, page } = await open({ width: 375, height: 812 }, { sessions: [...clientSeed.sessions, ...sessions], drills: clientSeed.drills }, { mode: 'client' });
  const clientLabel = (await page.getByTestId('skill-radar').locator('svg[role="img"]').getAttribute('aria-label')) || '';
  await page.getByTestId('history-mode').getByRole('button', { name: 'Personal', exact: true }).click(); await page.waitForTimeout(400);
  const personalLabel = (await page.getByTestId('skill-radar').locator('svg[role="img"]').getAttribute('aria-label')) || '';
  // Personal history alone (the drills-and-sessions seed above) gives the same Personal radar
  const { browser: b2, page: p2 } = await open({ width: 375, height: 812 }, { sessions, drills }, { mode: 'personal' });
  const personalOnly = (await p2.getByTestId('skill-radar').locator('svg[role="img"]').getAttribute('aria-label')) || '';
  expectTrue('mixed history: Client shows six competencies; Personal shows the same radar as Personal history alone (client sessions not read)',
    /Discovery \d+/.test(clientLabel) && /Anchoring/.test(personalLabel) && personalLabel === personalOnly, JSON.stringify({ clientLabel, personalLabel, personalOnly }));
  await b2.close();
  await browser.close();
}

const failed = results.filter((r) => !r.ok);
console.log(`── ${results.length - failed.length}/${results.length} checks passed; screenshots in ${OUT} ──`);
process.exit(failed.length ? 1 : 0);
