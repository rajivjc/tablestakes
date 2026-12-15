// Captures the README screenshots into docs/images/ from a running build (next start), with
// /api/negotiate stubbed: the model's replies below are written examples, so the run is free and
// repeatable. Everything else is the real app: the screens, the stance meter, the scorecard's
// quote check (every quote below is verbatim from the user's lines, or it would be dropped), the
// overall computed from the levels, and the Delivery read.
//
//   npx next start -p 3100 &
//   SMOKE_BASE=http://127.0.0.1:3100 node scripts/readme-screens.mjs
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';

// Playwright is installed globally, not as a project dependency (as in the smoke scripts)
const { chromium } = createRequire(import.meta.url)('playwright');

const BASE = process.env.SMOKE_BASE || 'http://127.0.0.1:3100';
const OUT = process.env.SCREENS_OUT || 'docs/images';
mkdirSync(OUT, { recursive: true });

const OPENING = "I'll be straight with you: a 9% increase is going to be a hard sell internally this year.";
const TURNS = [
  {
    user: "I appreciate you raising it early. Before we talk numbers, what's driving the pressure on your side this year?",
    client: "Budgets were set in January and nobody planned for 9%. Finance will ask why we're paying more for the same tool.",
    stance: 44, reason: 'Open about the budget, not yet persuaded.',
  },
  {
    user: "So the issue isn't the value, it's explaining a number finance didn't plan for. Is that fair?",
    client: "That's fair. The teams like it. I just can't walk in with a bigger invoice and no story.",
    stance: 55, reason: 'Felt understood; still needs a story for finance.',
  },
  {
    user: 'Your usage is up 30% this year and two teams run their day on it. At $91,560 the cost per active user actually goes down.',
    client: 'That helps. But my CFO will still ask why we can\'t keep last year\'s price.',
    stance: 61, reason: 'The usage numbers landed.',
  },
  {
    user: "I can't hold last year's price. What I can do is lock $91,560 for two years, so next year's budget has no surprise.",
    client: 'A two-year lock is interesting. Could you do 5% instead of 9% if we sign for two?',
    stance: 66, reason: 'Interested in the lock, testing for a discount.',
  },
  {
    user: 'If we go to two years, I can include the analytics add-on at no charge. The price stays at $91,560.',
    client: 'The add-on is useful, but I was hoping for movement on price.',
    stance: 58, reason: 'Wanted price movement, got an add-on.',
  },
  {
    user: "Then let's do this: $91,560 locked for two years, the add-on included, and I'll send a one-page summary for your CFO by Friday.",
    client: "Send me the summary. If finance signs off, we'll renew on those terms.",
    stance: 74, reason: 'Has a story to take to finance.',
  },
];

const DEBRIEF = {
  mode: 'client',
  packId: 'renewal-price-rise',
  clientProfile: { label: 'Budget-pressured', summary: 'Liked the product; needed a reason finance would accept.' },
  scorecard: {
    rubricVersion: 2,
    competencies: [
      { id: 'discovery', level: 3, evidence: [{ turn: 1, quote: "Before we talk numbers, what's driving the pressure on your side this year?" }], why: 'Asked about their constraint before naming a number.' },
      { id: 'listening', level: 3, evidence: [{ turn: 2, quote: "So the issue isn't the value, it's explaining a number finance didn't plan for." }], why: 'Named the real problem and checked it.' },
      { id: 'value', level: 3, evidence: [{ turn: 3, quote: 'At $91,560 the cost per active user actually goes down.' }], why: 'Tied the price to their own usage.' },
      { id: 'objections', level: 2, evidence: [{ turn: 4, quote: "I can't hold last year's price." }], why: 'Held the price with a reason, but never asked what finance needs.' },
      { id: 'positions', level: 2, evidence: [{ turn: 5, quote: 'I can include the analytics add-on at no charge.' }], why: 'Kept the price, but gave the add-on before it was asked for.' },
      { id: 'closing', level: 2, evidence: [{ turn: 6, quote: "I'll send a one-page summary for your CFO by Friday." }], why: 'A dated next step; no decision owner named.' },
    ],
    rewrites: [{
      turn: 5,
      original: 'If we go to two years, I can include the analytics add-on at no charge.',
      better: 'What would finance need to see to approve $91,560? If a two-year lock gets you there, I can look at the analytics add-on.',
      competency: 'positions',
    }],
    nextTime: 'Ask what the client needs before you offer something for free.',
    languageFlags: [],
  },
  overallScore: 83,
  observed: 6,
  annotations: [
    'Opened with a question about their pressure, not a defence of the price.',
    'Restated the real problem and let Morgan confirm it.',
    'Used their own usage numbers to make the price make sense.',
    'Held the price and offered certainty instead of a discount.',
    'Gave the add-on away before learning what would unlock approval.',
    'Closed with terms and a dated next step for the CFO.',
  ],
};

const DRILL = {
  score: 84,
  verdict: 'A real question about their situation, before any pitch.',
  whatWorked: ['You asked about the impact, not the server', 'You kept your own offer out of it'],
  whatToImprove: ['Ask one question at a time', 'Leave room for the answer'],
};

const mac = (n) => `readme${n}`.padEnd(43, 'A');
const TOKEN = 's1.readmesession'.padEnd(64, 'A');

const browser = await chromium.launch({ args: ['--no-sandbox'] });

async function newPage(viewport) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2 });
  await ctx.route('**/api/events', (r) => r.fulfill({ status: 204, body: '' }));
  await ctx.route('**/api/negotiate', async (route) => {
    const b = JSON.parse(route.request().postData() || '{}');
    const json = (body) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    if (b.type === 'open') return json({ message: OPENING, replyMac: mac(0), sessionToken: TOKEN });
    if (b.type === 'turn') {
      const t = TURNS[b.turnNumber - 1];
      await new Promise((r) => setTimeout(r, 300));
      return json({ message: t.client, momentum: t.stance, reason: t.reason, replyMac: mac(b.turnNumber) });
    }
    if (b.type === 'debrief') { await new Promise((r) => setTimeout(r, 800)); return json(DEBRIEF); }
    if (b.type === 'drill') return json(DRILL);
    return route.fulfill({ status: 400, body: '{}' });
  });
  return ctx.newPage();
}

const settle = (page, ms = 500) => page.waitForTimeout(ms);
// JPEG: the page's noise texture makes a PNG of a dark screen several megabytes
const shot = (page, name, opts = {}) => page.screenshot({ path: `${OUT}/${name}.jpg`, type: 'jpeg', quality: 85, ...opts });

// 1. Setup, desktop
{
  const page = await newPage({ width: 1280, height: 900 });
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await settle(page, 900);
  await shot(page, 'setup', { fullPage: true });
  await page.context().close();
}

// 2. Conversation on a phone, 3. the review on desktop
{
  const page = await newPage({ width: 390, height: 844 });
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Medium', exact: true }).click();
  await page.getByRole('button', { name: 'Start conversation', exact: true }).click();
  await settle(page, 800);
  for (let i = 0; i < TURNS.length; i++) {
    await page.locator('textarea').last().fill(TURNS[i].user);
    if (i === 3) {
      // The phone shot: right after turn 4's reply
      await page.getByTestId('send-button').click();
      await settle(page, 900);
      await shot(page, 'conversation');
      continue;
    }
    await page.getByTestId('send-button').click();
    await settle(page, 900);
  }
  await page.waitForSelector('text=Say this instead', { timeout: 15000 });
  await page.setViewportSize({ width: 1280, height: 1180 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await settle(page, 700);
  await shot(page, 'review');
  await page.context().close();
}

// 4. A client drill on a phone
{
  const page = await newPage({ width: 390, height: 844 });
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: /Practice one moment/ }).click();
  await settle(page, 600);
  await page.getByTestId('drill-row-discovery').click();
  await settle(page, 700);
  await page.locator('textarea').last().fill('Before I tell you what we do: what happened when the server went down, and what did it cost the studio?');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await settle(page, 1500);
  await page.evaluate(() => window.scrollTo(0, 0));
  await settle(page, 300);
  await shot(page, 'drill');
  await page.context().close();
}

await browser.close();
console.log(`Screens written to ${OUT}/`);
