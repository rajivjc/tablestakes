// History export/import acceptance check at 375x812 (EXPORT-1). No API calls are made.
// Usage: start the app (npx next dev -p 3100), then
//   SMOKE_BASE=http://127.0.0.1:3100 [SMOKE_OUT=/some/dir] node scripts/smoke-history-transfer.mjs
// Needs Playwright with Chromium available globally (it is not a project dependency).
// Exits 1 if any check fails.
import { createRequire } from 'module';
import fs from 'fs';
import os from 'os';
import path from 'path';
const require_ = createRequire(import.meta.url);
const { chromium } = require_('playwright');

const BASE = process.env.SMOKE_BASE || 'http://127.0.0.1:3100';
const OUT = process.env.SMOKE_OUT || fs.mkdtempSync(path.join(os.tmpdir(), 'tablestakes-transfer-'));
fs.mkdirSync(OUT, { recursive: true });

const SESSIONS_KEY = 'tablestakes_sessions';
const DRILLS_KEY = 'tablestakes-drills';
const NOT_EXPORT = "That file isn't a TableStakes export.";
const XSS = '<img src=x onerror=alert(1)>';

const results = [], consoleErrors = [], overflows = [], dialogs = [], apiCalls = [];
const log = [];
const rec = (s) => { console.log(s); log.push(s); };
const expectTrue = (label, ok, detail = '') => {
  results.push({ label, ok });
  rec(`  ${ok ? 'PASS' : 'FAIL'} ${label}${detail ? ' — ' + detail : ''}`);
};

const turns = (n) => Array.from({ length: n }, (_, i) => ({ turnNumber: i + 1, userMessage: `Move ${i + 1}`, aiResponse: `Reply ${i + 1}`, momentum: 50 }));
function makeSession(id, iso, score, title, extra = {}) {
  return {
    id, timestamp: iso,
    scenario: { title, description: 'Seeded.', isCustom: false },
    strategy: { id: 'hardball', name: 'Hardball' }, difficulty: 'medium',
    score, momentum: [50, 52, 55, 58, 60, score], turns: turns(6),
    debrief: {
      summary: 'Seeded.', annotations: turns(6).map((t) => ({ turnNumber: t.turnNumber, text: `Annotation ${t.turnNumber}.` })),
      tacticsUsed: ['Anchoring'], missedOpportunities: ['Name a BATNA'], languageFlags: [],
      keyTakeaway: `Takeaway for ${title}.`,
    },
    ...extra,
  };
}
const seedSessions = [
  // Turn 2 keeps the observer's stance reason: it must survive export and import
  makeSession('seed-1', '2026-12-01T10:00:00.000Z', 68, 'Salary Negotiation',
    { turns: turns(6).map((t) => (t.turnNumber === 2 ? { ...t, stanceReason: 'Named a number before they did.' } : t)) }),
  // A Client conversations session: the mode, pack and client profile must survive export and import
  makeSession('seed-2', '2026-12-05T10:00:00.000Z', 81, 'Renewal with a price rise',
    { mode: 'client', packId: 'renewal-price-rise', strategy: { id: 'renewal-price-rise', name: 'Budget-pressured' } }),
  makeSession('seed-3', '2026-12-08T10:00:00.000Z', 55, 'Vendor Pricing'),
];
const now = Date.now();
const seedDrills = [
  { id: 'd1', timestamp: now - 86400000, type: 'anchoring', scenarioId: 'anchor-1', scenarioTitle: 'Opening offer on a used car', userResponse: 'I was thinking 9,500.', score: 64, verdict: 'Anchored, but low.', whatWorked: ['Named a number first'], whatToImprove: ['Anchor higher'] },
  // A client drill (mode and version 2): both must survive export and import; d1 keeps the older shape
  { id: 'd2', schemaVersion: 2, mode: 'client', timestamp: now - 3600000, type: 'walking-away', scenarioId: 'client-walking-away-3', scenarioTitle: 'Vendor renewal', userResponse: 'We will move to another vendor.', score: 88, verdict: 'Credible walk-away.', whatWorked: ['Specific alternative'], whatToImprove: ['Leave a door open'] },
];
const exportFile = (sessions, drills = []) => ({ version: 1, exportedAt: new Date().toISOString(), sessions, drills });

const browser = await chromium.launch({ args: ['--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 375, height: 812 }, deviceScaleFactor: 1, acceptDownloads: true });
const page = await ctx.newPage();
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
page.on('pageerror', (e) => consoleErrors.push('pageerror: ' + e.message));
page.on('dialog', async (d) => { dialogs.push(d.message()); await d.dismiss(); });
const analyticsLogs = [];
page.on('console', (m) => { if (m.text().startsWith('[analytics]')) analyticsLogs.push(m.text()); });
// Imported data must never be sent anywhere: record any API call and fail it
await page.route('**/api/**', (route) => { apiCalls.push(route.request().url()); return route.fulfill({ status: 500, body: '{}' }); });
// Anonymous usage events are expected; any other API call here is a mistake (500 above).
await page.route('**/api/events', (route) => route.fulfill({ status: 204, body: '' }));

async function check(label) {
  const r = await page.evaluate(() => ({ s: document.documentElement.scrollWidth, c: document.documentElement.clientWidth }));
  const bad = r.s > r.c + 1;
  rec(`  [375px] ${label}: scrollW=${r.s} clientW=${r.c} ${bad ? '!! OVERFLOW' : 'ok'}`);
  if (bad) overflows.push(label);
}
const shot = (n) => page.screenshot({ path: `${OUT}/${n}.png`, fullPage: true });
const counts = () => page.evaluate(([s, d]) => ({
  sessions: JSON.parse(localStorage.getItem(s) || '[]').length,
  drills: JSON.parse(localStorage.getItem(d) || '[]').length,
}), [SESSIONS_KEY, DRILLS_KEY]);
const status = page.getByRole('status');
async function importFile(name, contents, mimeType = 'application/json') {
  await page.getByTestId('history-import-input').setInputFiles({ name, mimeType, buffer: Buffer.from(contents) });
  await page.waitForTimeout(400);
  return (await status.textContent().catch(() => '')) || '';
}

// ── Seed and open History ──
rec('── 0. Seed 3 sessions + 2 drills, open History ──');
// debug_analytics=1 so the export event can be checked (ANL-1); it only adds console.debug lines
await page.goto(`${BASE}/?debug_analytics=1`, { waitUntil: 'networkidle' });
// Personal mode: History opens on Personal (two of the three sessions); the client ones sit under the switch
await page.evaluate(([sk, dk, s, d]) => { localStorage.setItem(sk, s); localStorage.setItem(dk, d); localStorage.setItem('tablestakes-prefs', JSON.stringify({ planFirst: false, mode: 'personal' })); },
  [SESSIONS_KEY, DRILLS_KEY, JSON.stringify(seedSessions), JSON.stringify(seedDrills)]);
await page.reload({ waitUntil: 'networkidle' });
await page.getByRole('button', { name: /History/ }).first().click();
await page.waitForTimeout(600);
const exportBtn = page.getByRole('button', { name: 'Export', exact: true });
const importBtn = page.getByRole('button', { name: 'Import', exact: true });
const exportBox = await exportBtn.boundingBox();
const importBox = await importBtn.boundingBox();
expectTrue('Export and Import tap targets are at least 44px tall',
  !!exportBox && !!importBox && exportBox.height >= 44 && importBox.height >= 44,
  `export ${exportBox?.width.toFixed(0)}x${exportBox?.height.toFixed(0)}, import ${importBox?.width.toFixed(0)}x${importBox?.height.toFixed(0)}`);
await check('history with export/import'); await shot('01-history');

// ── 1. Export ──
rec('── 1. Export ──');
const dlP = page.waitForEvent('download', { timeout: 10000 });
await exportBtn.click();
const download = await dlP;
const exportPath = path.join(OUT, download.suggestedFilename());
await download.saveAs(exportPath);
const exported = JSON.parse(fs.readFileSync(exportPath, 'utf8'));
expectTrue('download filename is tablestakes-history-YYYY-MM-DD.json', /^tablestakes-history-\d{4}-\d{2}-\d{2}\.json$/.test(download.suggestedFilename()), download.suggestedFilename());
expectTrue('Export logs history_exported once (no props)', analyticsLogs.filter((l) => l.startsWith('[analytics] history_exported')).join('|') === '[analytics] history_exported {}', analyticsLogs.join(' | '));
expectTrue('export has version 1, exportedAt, 3 sessions and 2 drills',
  exported.version === 1 && typeof exported.exportedAt === 'string' && exported.sessions.length === 3 && exported.drills.length === 2,
  `version=${exported.version} sessions=${exported.sessions?.length} drills=${exported.drills?.length}`);

// ── 2. Clear both histories, import ──
rec('── 2. Clear History (each mode), then Import ──');
const historySwitch = (name) => page.getByTestId('history-mode').getByRole('button', { name, exact: true });
await page.getByRole('button', { name: 'Clear History', exact: true }).click();
await page.getByRole('button', { name: 'Delete All' }).click();
await page.getByRole('button', { name: 'Drills', exact: true }).click(); await page.waitForTimeout(300);
await page.getByRole('button', { name: 'Clear Drill History' }).click();
await page.getByRole('button', { name: 'Delete All' }).click();
const personalCleared = await counts();
expectTrue('clearing in Personal keeps the client session and drill', personalCleared.sessions === 1 && personalCleared.drills === 1, JSON.stringify(personalCleared));
await historySwitch('Client conversations').click(); await page.waitForTimeout(300);
// An open drill clear confirm does not carry over to the other mode
await page.getByRole('button', { name: 'Clear Drill History' }).click();
await historySwitch('Personal').click(); await page.waitForTimeout(300);
expectTrue('switching the History mode closes an open Clear Drill History confirm', (await page.getByRole('button', { name: 'Delete All' }).count()) === 0);
await historySwitch('Client conversations').click(); await page.waitForTimeout(300);
await page.getByRole('button', { name: 'Clear Drill History' }).click();
await page.getByRole('button', { name: 'Delete All' }).click();
await page.getByRole('button', { name: 'Negotiations', exact: true }).click(); await page.waitForTimeout(300);
await page.getByRole('button', { name: 'Clear History', exact: true }).click();
await page.getByRole('button', { name: 'Delete All' }).click();
const cleared = await counts();
expectTrue('both histories cleared', cleared.sessions === 0 && cleared.drills === 0, JSON.stringify(cleared));
await historySwitch('Personal').click(); await page.waitForTimeout(300);
expectTrue('Import is reachable from the empty state', await importBtn.isVisible());
const msg2 = await importFile('history.json', fs.readFileSync(exportPath));
const restored = await counts();
expectTrue('counts restored (3 sessions, 2 drills)', restored.sessions === 3 && restored.drills === 2, JSON.stringify(restored));
expectTrue('status reads "Imported 3 sessions, 2 drills. Skipped 0."', msg2.trim() === 'Imported 3 sessions, 2 drills. Skipped 0.', msg2);
expectTrue('session list re-rendered', (await page.getByText('Vendor Pricing').count()) > 0);
{
  const back = await page.evaluate(() => JSON.parse(localStorage.getItem('tablestakes_sessions') || '[]').find((x) => x.id === 'seed-2'));
  expectTrue('the client session keeps its mode, pack and profile through export and import',
    !!back && back.mode === 'client' && back.packId === 'renewal-price-rise' && back.strategy.name === 'Budget-pressured',
    JSON.stringify(back && { mode: back.mode, packId: back.packId, strategy: back.strategy }));
  const first = await page.evaluate(() => JSON.parse(localStorage.getItem('tablestakes_sessions') || '[]').find((x) => x.id === 'seed-1'));
  expectTrue('a turn\'s stance reason survives export and import; turns without one have none',
    !!first && first.turns[1].stanceReason === 'Named a number before they did.' && !('stanceReason' in first.turns[0]),
    JSON.stringify(first && first.turns.slice(0, 2)));
}
{
  const back = await page.evaluate(() => JSON.parse(localStorage.getItem('tablestakes-drills') || '[]'));
  const d1 = back.find((x) => x.id === 'd1'), d2 = back.find((x) => x.id === 'd2');
  expectTrue('drills keep their mode through export and import (client stays client, the older one has none)',
    !!d1 && !!d2 && d2.mode === 'client' && d2.schemaVersion === 2 && !('mode' in d1) && !('schemaVersion' in d1),
    JSON.stringify({ d1: d1 && d1.mode, d2: d2 && [d2.mode, d2.schemaVersion] }));
}
await page.getByRole('button', { name: 'Drills', exact: true }).click(); await page.waitForTimeout(300);
const personalDrill = (await page.getByText('Opening offer on a used car').count()) > 0 && (await page.getByText('Vendor renewal').count()) === 0;
await historySwitch('Client conversations').click(); await page.waitForTimeout(300);
const clientDrill = (await page.getByText('Vendor renewal').count()) > 0 && (await page.getByText('Opening offer on a used car').count()) === 0;
expectTrue('drill list re-rendered, each drill under its own mode', personalDrill && clientDrill, JSON.stringify({ personalDrill, clientDrill }));
await check('after import'); await shot('02-after-import');
await historySwitch('Personal').click(); await page.waitForTimeout(300);
await page.getByRole('button', { name: 'Negotiations', exact: true }).click(); await page.waitForTimeout(300);

// ── 3. Import again ──
rec('── 3. Import the same file again ──');
const msg3 = await importFile('history.json', fs.readFileSync(exportPath));
expectTrue('status shows Skipped 5', /Skipped 5\.$/.test(msg3.trim()) && msg3.includes('Imported 0 sessions, 0 drills'), msg3);
const again = await counts();
expectTrue('no duplicates stored', again.sessions === 3 && again.drills === 2, JSON.stringify(again));

// ── 4. Bad files ──
rec('── 4. Import .txt and broken JSON ──');
const msg4a = await importFile('notes.txt', 'just some notes', 'text/plain');
expectTrue('.txt shows the error message', msg4a.trim() === NOT_EXPORT, msg4a);
const msg4b = await importFile('broken.json', '{"version": 1, "sessions": [');
expectTrue('broken JSON shows the error message', msg4b.trim() === NOT_EXPORT, msg4b);
const msg4c = await importFile('other.json', JSON.stringify({ version: 2, sessions: [], drills: [] }));
expectTrue('wrong version shows the error message', msg4c.trim() === NOT_EXPORT, msg4c);
await check('import error'); await shot('04-import-error');
const unchanged = await counts();
expectTrue('bad files leave history unchanged', unchanged.sessions === 3 && unchanged.drills === 2, JSON.stringify(unchanged));

// ── 5. Markup in imported text ──
rec('── 5. Markup in keyTakeaway renders as text ──');
const xssSession = makeSession('xss-1', '2026-12-11T10:00:00.000Z', 72, 'Markup Check', {});
xssSession.debrief.keyTakeaway = XSS;
xssSession.debrief.annotations = [{ turnNumber: 1, text: '<script>alert(2)</script>' }];
await importFile('xss.json', JSON.stringify(exportFile([xssSession])));
await page.getByText('Markup Check').first().click(); await page.waitForTimeout(800);
// The takeaway appears twice once expanded: the card's one-line summary and the full Key Takeaway box
const xssCopies = page.getByText(XSS, { exact: true });
expectTrue('keyTakeaway shown as literal text', (await xssCopies.count()) >= 1 && (await xssCopies.last().isVisible().catch(() => false)), `${await xssCopies.count()} copies`);
expectTrue('no injected <img src=x> element', (await page.locator('img[src="x"]').count()) === 0);
expectTrue('no dialog fired', dialogs.length === 0, dialogs.join(' | '));
await check('markup card expanded'); await shot('05-markup');
await page.getByText('Markup Check').first().click(); await page.waitForTimeout(300);

// ── 6. 60 sessions ──
rec('── 6. Import 60 sessions ──');
const sixty = Array.from({ length: 60 }, (_, i) =>
  makeSession(`bulk-${i}`, new Date(Date.UTC(2026, 9, 1) + i * 3600000).toISOString(), 40 + (i % 50), `Bulk ${i}`));
const msg6 = await importFile('sixty.json', JSON.stringify(exportFile(sixty)));
const capped = await counts();
expectTrue('only 50 sessions kept', capped.sessions === 50, `${JSON.stringify(capped)} / ${msg6}`);
await check('after 60-session import');

// ── 7. Malformed nested fields ──
rec('── 7. Malformed nested fields ──');
await page.evaluate((k) => localStorage.removeItem(k), SESSIONS_KEY);
await page.reload({ waitUntil: 'networkidle' });
await page.getByRole('button', { name: /History/ }).first().click(); await page.waitForTimeout(500);
const malformed = makeSession('bad-nested', '2026-12-11T12:00:00.000Z', 61, 'Malformed Nested', {
  scenario: { title: { nested: true } },
  strategy: 'hardball',
  planAdherence: { score: 70, assessment: { x: 1 }, stuckTo: 'nope', deviations: null },
  curveballLabel: { label: 'x' },
});
malformed.debrief = {
  annotations: 'not an array', tacticsUsed: { a: 1 }, missedOpportunities: [1, null, 'Kept item'],
  languageFlags: 'hedging', keyTakeaway: ['not', 'a', 'string'], summary: 5,
};
const errorsBefore = consoleErrors.length;
const msg7 = await importFile('malformed.json', JSON.stringify(exportFile([malformed])));
expectTrue('malformed session imported (repaired, not dropped)', msg7.startsWith('Imported 1 session,'), msg7);
await page.getByText('Untitled scenario').first().click(); await page.waitForTimeout(800);
expectTrue('expanded card renders repaired content', await page.getByText('Kept item').isVisible().catch(() => false));
expectTrue('History still on screen', await page.getByRole('heading', { name: 'History' }).isVisible());
expectTrue('no page errors from malformed data', consoleErrors.length === errorsBefore, consoleErrors.slice(errorsBefore).join(' | '));
await check('malformed card expanded'); await shot('07-malformed');

// ── 8. A finished game's sealed session (replay from History) never leaves the browser ──
rec('── 8. Sealed sessions: kept 24 hours, never exported or imported ──');
{
  const TOKEN = 's1.' + 'T'.repeat(80);
  const macs = Array.from({ length: 6 }, (_, i) => String.fromCharCode(66 + i).repeat(43));
  const scorecard = { rubricVersion: 2, competencies: ['discovery', 'listening', 'value', 'objections', 'positions', 'closing'].map((id) => ({ id, level: 0, evidence: [], why: 'Not observed.' })),
    rewrites: [], nextTime: 'Ask one question before your number.', languageFlags: [] };
  const sealedGame = (id, startedAt) => makeSession(id, new Date(Date.now() - 60 * 60 * 1000).toISOString(), 0, `Sealed ${id}`, {
    schemaVersion: 3, mode: 'personal', score: null, scorecard,
    sealedSession: { token: TOKEN, replyMacs: macs, startedAt, strategyChoice: 'random', scenario: 'A seeded scenario.' },
  });
  await page.evaluate(([k, v]) => localStorage.setItem(k, v), [SESSIONS_KEY, JSON.stringify([sealedGame('fresh', Date.now() - 60 * 60 * 1000), sealedGame('stale', Date.now() - 25 * 60 * 60 * 1000)])]);
  await page.reload({ waitUntil: 'networkidle' });
  await page.getByRole('button', { name: /History/ }).first().click(); await page.waitForTimeout(600);
  const kept = await page.evaluate((k) => JSON.parse(localStorage.getItem(k) || '[]').map((x) => [x.id, 'sealedSession' in x]), SESSIONS_KEY);
  expectTrue('a sealed session under 24 hours is kept; one over 24 hours is removed from storage on read',
    JSON.stringify(kept) === JSON.stringify([['fresh', true], ['stale', false]]), JSON.stringify(kept));
  const dl = page.waitForEvent('download', { timeout: 10000 });
  await exportBtn.click();
  const file = await dl;
  const sealedPath = path.join(OUT, 'sealed-' + file.suggestedFilename());
  await file.saveAs(sealedPath);
  const text = fs.readFileSync(sealedPath, 'utf8');
  const parsed = JSON.parse(text);
  expectTrue('the export carries no session token or reply MACs', parsed.sessions.length === 2 && !text.includes(TOKEN) && !text.includes('sealedSession') && !text.includes(macs[0]),
    `sessions=${parsed.sessions.length}`);
  // An import ignores a sealed session in the file
  await page.evaluate((k) => localStorage.removeItem(k), SESSIONS_KEY);
  await page.reload({ waitUntil: 'networkidle' });
  await page.getByRole('button', { name: /History/ }).first().click(); await page.waitForTimeout(500);
  const msg8 = await importFile('sealed.json', JSON.stringify(exportFile([sealedGame('in-file', Date.now() - 60 * 1000)])));
  const imported = await page.evaluate((k) => JSON.parse(localStorage.getItem(k) || '[]'), SESSIONS_KEY);
  expectTrue('an import ignores a sealed session in the file (the session itself is imported)',
    msg8.startsWith('Imported 1 session,') && imported.length === 1 && !('sealedSession' in imported[0]) && !JSON.stringify(imported).includes(TOKEN), msg8);
}

await browser.close();
rec('');
expectTrue('no API calls made', apiCalls.length === 0, apiCalls.join(', '));
expectTrue('no console errors overall', consoleErrors.length === 0, [...new Set(consoleErrors)].slice(0, 5).join(' | '));
expectTrue('no 375px overflow', overflows.length === 0, overflows.join('; '));
const failed = results.filter((r) => !r.ok);
rec(`── ${results.length - failed.length}/${results.length} checks passed; screenshots in ${OUT} ──`);
fs.writeFileSync(OUT + '/run.log', log.join('\n'));
process.exit(failed.length ? 1 : 0);
