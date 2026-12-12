import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "About — TableStakes",
  description:
    "How TableStakes works: one API route, two parallel Claude Haiku calls per turn, an independent momentum evaluator, server-side prompt resolution, and history that never leaves your browser.",
};

type Item = { term: string; detail: string };

const STATS: { value: string; label: string }[] = [
  { value: "6", label: "Turns per game" },
  { value: "13", label: "Claude calls per game" },
  { value: "1", label: "Claude call per drill" },
  { value: "0", label: "Accounts" },
];

const CALL_FLOW: { when: string; calls: string; detail: string }[] = [
  {
    when: "Turns 1–6",
    calls: "2 × 6",
    detail:
      "Negotiator and momentum evaluator, fired in parallel. One replies in character, the other scores the exchange.",
  },
  {
    when: "After turn 6",
    calls: "1",
    detail:
      "Debrief. Six competency ratings, each with your own words as evidence, up to three rewrites, one change for next time, client-language flags and six turn annotations.",
  },
  {
    when: "Quick Drill",
    calls: "1",
    detail: "Grader. Score, one-line verdict, what worked, what to improve.",
  },
];

const PROMPT_DESIGN: Item[] = [
  {
    term: "Two modes",
    detail:
      "Client conversations is the default: six client packs (a renewal with a price rise, a fee objection, a discount request at signing, service recovery after a missed deadline, discovery in a quarterly review, scope creep mid-project) or your own scenario. Personal keeps the original presets, the strategy guess, the share image and the Week Pass offer.",
  },
  {
    term: "The client has a brief you cannot see",
    detail:
      "Each pack has a fictional client with a hidden brief on the server: the real concern behind the stated one, limits, a budget or alternative, objections and when to raise them, what would move them and where they would walk away. The browser sends only the pack id. The client's profile is named after the review.",
  },
  {
    term: "Strategy is a behaviour, not a label",
    detail:
      "Each of the four opponents (Hardball, Collaborative, Evasive, Emotional) is a short list of behavioural rules, most with a hidden floor or goal it will not reveal. The negotiator is told how to act, not what to call itself. Pick Random and the strategy is only named in the debrief.",
  },
  {
    term: "Difficulty is a separate dial",
    detail:
      "Easy, Medium and Hard are modifiers layered on top of the strategy. Easy concedes on reasonable logic. Medium adds nothing. Hard resists, deflects questions about its bottom line and invents time pressure. Any strategy can run at any difficulty.",
  },
  {
    term: "The curveball",
    detail:
      "On Hard, one of six events (budget cut, competing offer, deadline moved up, scope change, stakeholder objection, market shift) lands on turn 3 or 4. The opponent is told to weave it in without announcing it. The debrief is told which one it was, as context for its notes.",
  },
  {
    term: "Momentum is not self-graded",
    detail:
      "The opponent never scores its own performance. A second call with its own prompt reads the same transcript as a neutral analyst and returns a number from 0 to 100 with a reason of at most 12 words, shown under the meter. In Personal mode the number is the balance of power. In Client conversations it is the client's stance, from Resistant to Receptive, with no winner or loser.",
  },
  {
    term: "Role assignment is explicit",
    detail:
      "Scenarios are written from your side. The negotiator is told to play the other party and given examples, so a raise request gets a manager, not a second employee.",
  },
  {
    term: "Pacing is in the prompt",
    detail:
      "The negotiator knows which turn it is. On turn 5 it starts moving toward a conclusion. On turn 6 it must accept, counter or walk away.",
  },
  {
    term: "JSON only, parsed defensively",
    detail:
      "Every call is asked for a single JSON object. The parser strips code fences, retries on the first object it can find, clamps scores to 0–100 and defaults missing lists to empty. An unreadable momentum score falls back to 50. An unreadable debrief or drill grade returns an honest error instead of a made-up score.",
  },
  {
    term: "Every rating cites your words",
    detail:
      "The debrief rates six competencies (discovery, listening, value framing, objections, positions and concessions, closing) from 0 not observed to 3 strong, against written anchors, at temperature 0. Each rating of 1 or more must quote what you wrote. The server checks every quote against your message for that turn, character for character apart from spacing, in whole words and at least two words long unless it is your entire message; a quote it cannot find is dropped, and a rating left without one becomes not observed. A suggested rewrite is kept only if the line it rewrites is really yours.",
  },
  {
    term: "The overall score is arithmetic",
    detail:
      "The model gives no number. The overall is the mean of the observed levels, scaled to 100, with equal weights, shown with how many of the six were observed. With fewer than two observed there is no overall score. Difficulty is not in the grader's prompt and is shown beside the score as a label. It is practice feedback, not a performance rating.",
  },
  {
    term: "Short by design",
    detail:
      "The opponent gets 2–3 sentences, under 60 words, with a little more room on a curveball turn. The next-time line is one sentence, each rating's reason under 20 words, each rewrite under 40. Drill verdicts stay under 20 words. Token caps back the word limits up.",
  },
  {
    term: "Direct, not kind",
    detail:
      "The debrief is told to judge observable behaviour, not intentions, to use not observed rather than guess, and not to soften a rating or congratulate anyone. Earlier versions asked it for a single 0–100 number with an expected spread; that is gone.",
  },
  {
    term: "Your plan is graded against you",
    detail:
      "If you fill in the prep screen (BATNA, walk-away point, opening strategy), the debrief adds a plan adherence score. It is told to separate a smart pivot from a weak capitulation, so abandoning a plan is not automatically a mark down.",
  },
  {
    term: "Prompt content is resolved on the server",
    detail:
      "The opponent's behavioural rules, the client packs' briefs, the difficulty modifiers and the drill scenarios are picked by id and looked up on the server, so the request cannot rewrite them. A curveball is only used if it matches one of the six known events exactly.",
  },
];

const SAFETY: Item[] = [
  {
    term: "Origin check",
    detail: "In production, requests that do not come from the app itself are refused.",
  },
  {
    term: "Injection detection",
    detail:
      "Your scenario, every message in the conversation, prep fields and drill answers are screened for attempts to override the model's instructions. Matches are rejected before any model call.",
  },
  {
    term: "Input wrapping",
    detail:
      "Your scenario, messages, prep plan and drill answers reach the model inside XML tags, so they read as content to respond to rather than instructions to follow.",
  },
  {
    term: "Conversation checks",
    detail:
      "Each turn must carry the right number of messages in strict user, opponent order. Anything else is rejected.",
  },
  {
    term: "Sealed sessions",
    detail:
      "The server picks a Random opponent and any curveball and keeps them in a sealed token your browser cannot read or change, and every reply is signed, so a transcript with an invented or edited reply is refused before it is scored.",
  },
  {
    term: "Rate limits",
    detail:
      "15 games and 100 requests per IP per day, plus daily ceilings across everyone. Every server instance counts against the same shared totals, and only valid requests count.",
  },
  {
    term: "Size limits",
    detail: "Requests over 50KB and inputs over 2,000 characters are refused.",
  },
  {
    term: "PII redaction",
    detail:
      "Anything in a reply, debrief or drill grade shaped like an email address, phone number, card number or US Social Security number is replaced with a placeholder.",
  },
  {
    term: "Generic errors",
    detail: "Failures return a plain message. No stack traces, no internals.",
  },
  {
    term: "Security headers",
    detail:
      "A Content Security Policy limits where scripts, styles, fonts and connections can come from. The app cannot be framed, and camera, microphone and location are switched off.",
  },
];

const PRIVACY: string[] = [
  "No accounts, no cookies, no database of games. Nothing you type is stored on the server.",
  "Your negotiations and drill results are saved in this browser's localStorage and nowhere else. Up to 50 games and 100 drills.",
  "Clear them from History. The Negotiations and Drills tabs each have their own clear button.",
  "To generate replies and scores, your scenario and messages are sent to Anthropic's API for that request.",
  "A game in progress is kept in this tab's sessionStorage so a reload can resume it. It is cleared when the debrief arrives or you start over.",
  "Share result asks the server to draw an image from numbers and ids only: score, opponent, difficulty, scenario type and momentum. Nothing you wrote is sent.",
  "Usage is counted as anonymous daily totals of fixed event names: no IP, no id, nothing you typed. Browsers with Global Privacy Control or Do Not Track send nothing.",
];

function SectionLabel({ index, children }: { index: string; children: React.ReactNode }) {
  return (
    <h2 className="flex items-baseline gap-2 text-xs font-mono text-gray-400 tracking-wider uppercase">
      <span className="text-accent">{index}</span>
      {children}
    </h2>
  );
}

function ItemList({ items }: { items: Item[] }) {
  return (
    <dl className="space-y-4">
      {items.map((item) => (
        <div key={item.term} className="pl-4 border-l border-subtle">
          <dt className="text-sm font-medium text-gray-200">{item.term}</dt>
          <dd className="mt-1 text-sm text-gray-400 leading-relaxed">{item.detail}</dd>
        </div>
      ))}
    </dl>
  );
}

export default function AboutPage() {
  return (
    <main className="min-h-dvh flex flex-col overflow-x-hidden max-w-full">
      <header className="sticky top-0 z-50 bg-surface/80 backdrop-blur-md border-b border-subtle/30">
        <div className="max-w-lg mx-auto px-4 py-3 flex items-center justify-between">
          <Link href="/" className="flex items-baseline gap-1.5 hover:opacity-80 transition-opacity">
            <span className="font-display text-xl text-accent italic">TableStakes</span>
          </Link>
          <Link
            href="/"
            className="text-xs font-mono text-muted hover:text-accent transition-colors tracking-wide uppercase"
          >
            Play
          </Link>
        </div>
      </header>

      <div className="flex-1 max-w-lg mx-auto w-full">
        <article className="screen-enter px-4 py-6 space-y-10">
          {/* Intro */}
          <div className="space-y-3 pt-4">
            <p className="text-xs font-mono text-muted tracking-wider uppercase">About</p>
            <h1 className="font-display text-3xl sm:text-4xl text-gray-100 leading-tight">
              How it <span className="italic text-accent">works</span>
            </h1>
            <p className="text-sm text-gray-400 leading-relaxed">
              The architecture and prompt design behind the opponent, the score and the debrief.
              Everything here is read from the code, not the pitch deck.
            </p>
          </div>

          {/* 01 What it is */}
          <section className="space-y-3">
            <SectionLabel index="01">What it is</SectionLabel>
            <div className="space-y-2 text-sm text-gray-400 leading-relaxed">
              <p>
                A negotiation simulator. You get six turns against an AI opponent playing a
                strategy you can choose or leave hidden. A momentum meter moves after every
                exchange. At the end you get a scorecard: six competencies rated from your own
                quoted words, stronger rewrites of your weakest lines, and a turn-by-turn debrief.
              </p>
              <p>
                Quick Drills are the short version: one prompt, one reply, one grade. Four skills
                (anchoring, countering, walking away, reframing), four scenarios each.
              </p>
            </div>
          </section>

          {/* 02 Architecture */}
          <section className="space-y-4">
            <SectionLabel index="02">Architecture</SectionLabel>

            <div className="grid grid-cols-2 gap-2">
              {STATS.map((s) => (
                <div
                  key={s.label}
                  className="bg-surface-raised border border-subtle rounded-lg px-3 py-3"
                >
                  <div className="font-display text-3xl text-accent leading-none">{s.value}</div>
                  <div className="mt-1.5 text-[11px] font-mono text-gray-400 tracking-wider uppercase">
                    {s.label}
                  </div>
                </div>
              ))}
            </div>

            <div className="space-y-2 text-sm text-gray-400 leading-relaxed">
              <p>
                One Next.js page with seven screens, switched by state. One API route,{" "}
                <code className="font-mono text-xs text-gray-300">/api/negotiate</code>, with three
                handlers picked by a <code className="font-mono text-xs text-gray-300">type</code>{" "}
                field: turn, debrief and drill. Every model call is Claude Haiku.
              </p>
            </div>

            <ol className="border border-subtle rounded-lg divide-y divide-subtle overflow-hidden">
              {CALL_FLOW.map((step) => (
                <li key={step.when} className="px-3 py-3 bg-surface-raised">
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="text-xs font-mono text-gray-300 tracking-wide uppercase">
                      {step.when}
                    </span>
                    <span className="text-xs font-mono text-accent whitespace-nowrap">
                      {step.calls} {step.calls === "1" ? "call" : "calls"}
                    </span>
                  </div>
                  <p className="mt-1.5 text-sm text-gray-400 leading-relaxed">{step.detail}</p>
                </li>
              ))}
            </ol>

            <p className="text-sm text-gray-400 leading-relaxed">
              No accounts, no auth. Between requests the server keeps only daily rate-limit
              counters, keyed by a one-way hash of the IP address and deleted within 2 days. History
              lives in the browser.
            </p>
          </section>

          {/* 03 Prompt design */}
          <section className="space-y-4">
            <SectionLabel index="03">Prompt design</SectionLabel>
            <ItemList items={PROMPT_DESIGN} />
          </section>

          {/* 04 Safety */}
          <section className="space-y-4">
            <SectionLabel index="04">Safety</SectionLabel>
            <p className="text-sm text-gray-400 leading-relaxed">
              Applied from the first commit. What each layer does, not how it does it.
            </p>
            <ItemList items={SAFETY} />
          </section>

          {/* 05 Privacy */}
          <section className="space-y-3">
            <SectionLabel index="05">Privacy</SectionLabel>
            <ul className="space-y-2">
              {PRIVACY.map((line) => (
                <li key={line} className="flex gap-2 text-sm text-gray-400 leading-relaxed">
                  <span className="text-accent font-mono shrink-0" aria-hidden="true">
                    —
                  </span>
                  <span>{line}</span>
                </li>
              ))}
            </ul>
            <nav aria-label="Legal" className="flex items-center gap-2 font-mono text-[11px] text-muted">
              <Link href="/privacy" className="min-h-[44px] inline-flex items-center hover:text-accent transition-colors">
                Privacy
              </Link>
              <span aria-hidden="true">·</span>
              <Link href="/terms" className="min-h-[44px] inline-flex items-center hover:text-accent transition-colors">
                Terms
              </Link>
            </nav>
          </section>

          {/* Back */}
          <div className="pt-2 pb-4">
            <Link
              href="/"
              className="btn-primary block w-full py-3.5 rounded-lg text-sm tracking-wide text-center"
            >
              Start a negotiation
            </Link>
          </div>
        </article>
      </div>
    </main>
  );
}
