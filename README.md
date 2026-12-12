# TableStakes

Practice tough negotiations against an AI with a hidden strategy, then see what you missed.

**[tablestakes-sage.vercel.app](https://tablestakes-sage.vercel.app)**

## How it works

1. Pick a scenario (salary, vendor pricing, client pushback) or write your own
2. Choose an opponent strategy, or let the AI pick one at random, and a difficulty
3. Optionally plan first: your BATNA, walk-away point and opening
4. Negotiate for 6 rounds with a live momentum meter
5. Get a full debrief: score, strategy reveal, turn-by-turn analysis, and a read on how direct your wording was
6. Share the result as an image, or drill a single skill in one move

History (trends, skill radar, comparisons, export/import) stays in your browser. No account, no database.

## Stack

Next.js · Claude Haiku · Tailwind · Vercel

## Setup

```bash
cp .env.example .env.local
# Add your ANTHROPIC_API_KEY
npm install
npm run dev
```

Checks: `npm test` (no API key needed), `npm run lint`, `npm run build`. Browser smoke scripts and the debrief-grader eval are described in `CLAUDE.md`; project status is in `docs/STATUS.md`.

## License

MIT
