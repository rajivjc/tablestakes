import type { Metadata } from "next";
import Link from "next/link";
import { COMPETENCIES, LEVEL_LABELS, MIN_OBSERVED_FOR_SCORE } from "@/lib/rubric";
import { CONTACT_EMAIL, OPERATOR_NAME, OPERATOR_URL } from "@/lib/legal";
import { feedbackMailto } from "@/lib/feedback";
// The rubric's written anchors (server-only prompt material); this page is a server component
import { RUBRIC_ANCHORS } from "@/lib/server/rubric";

export const metadata: Metadata = {
  title: "About — TableStakes",
  description:
    "How TableStakes works: how the assessment works and how the judge is tested, one API route, two parallel Claude Haiku calls per turn, an independent stance observer, server-side prompt resolution, and history that never leaves your browser.",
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
    calls: "2 per turn",
    detail:
      "Negotiator and momentum evaluator, fired in parallel. One replies in character, the other scores the exchange. In Client conversations you can wrap up from turn 4, so a game there has 4 to 6 turns.",
  },
  {
    when: "After the last turn",
    calls: "1",
    detail:
      "Debrief. Six competency ratings, each with your own words as evidence, up to three rewrites, one change for next time, client-language flags and one annotation per turn.",
  },
  {
    when: "Quick Drill",
    calls: "1",
    detail:
      "Grader. Score, one-line verdict, what worked, what to improve. A client drill is graded against the one rubric competency it practises, at temperature 0.",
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
      "On Hard, one of six events (budget cut, competing offer, deadline moved up, scope change, stakeholder objection, market shift) lands on turn 3 or 4. The opponent is told to weave it in without announcing it. The debrief is told which one it was, as context for its notes. If you wrap up a client conversation on the curveball's turn, it is skipped, so the game never ends on a development you had no turn to answer.",
  },
  {
    term: "Role assignment is explicit",
    detail:
      "Scenarios are written from your side. The negotiator is told to play the other party and given examples, so a raise request gets a manager, not a second employee.",
  },
  {
    term: "Pacing is in the prompt",
    detail:
      "The negotiator knows which turn it is. On turn 5 it starts moving toward a conclusion. On turn 6 it must accept, counter or walk away. When you wrap up a client conversation early, the client is told that turn is the last and answers once, to close.",
  },
  {
    term: "JSON only, parsed defensively",
    detail:
      "Every call is asked for a single JSON object. The parser strips code fences, retries on the first object it can find, clamps scores to 0–100 and defaults missing lists to empty. An unreadable momentum score falls back to 50. An unreadable debrief or drill grade returns an honest error instead of a made-up score.",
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

/** The three model roles. None of them grades its own work. */
const ROLES: Item[] = [
  {
    term: "The client",
    detail:
      "Plays the other side in character, from a brief you cannot see (in Personal mode, the opponent, from a strategy). A client's brief sets its limits as rules: it is told never to go past them unless you offer something the brief lists as worth trading. It replies and nothing else: it never scores you or itself.",
  },
  {
    term: "The stance observer",
    detail:
      "A separate call after every exchange, with its own prompt, reads the same transcript as a neutral observer. It places the client's stance from 0 Resistant to 100 Receptive, with a reason of a few words shown under the meter and kept with that turn in your history. In Personal mode it reads the balance of power instead. Difficulty plays no part in the reading; it changes only how the other side behaves. It is a guide during the conversation and is not part of the score.",
  },
  {
    term: "The judge",
    detail:
      "One call after the last exchange (the sixth, or earlier in a client conversation you wrapped up), at temperature 0. It reads the whole transcript and rates your side only, against the written rubric below. It is not told the difficulty, and it gives no overall number. When you wrapped up, the judge is told you chose to end the conversation there.",
  },
];

/** Level 0 is not a rating of what you did: six exchanges cannot show everything. */
const LEVEL_NOTES: Record<0 | 1 | 2 | 3, string> = {
  0: "No evidence either way. Not a failure, and left out of the overall.",
  1: "The competency shows, and goes wrong or stays thin.",
  2: "The basic behaviour, done plainly.",
  3: "The full behaviour the description sets out.",
};

const EVIDENCE: Item[] = [
  {
    term: "Every rating cites your words",
    detail:
      "Each rating of 1 or more must quote what you wrote, with the turn. The server checks every quote against your message for that turn: character for character apart from spacing and curly versus straight quotes and dashes, in whole words, and at least two words long unless it is your entire message. A quote it cannot find is dropped, and a rating left without one becomes not observed. A suggested rewrite is kept only if the line it rewrites is really yours.",
  },
  {
    term: "The overall score is arithmetic",
    detail: `The judge gives no number. The overall is the mean of the observed levels, scaled to 100, with equal weights, and is shown with how many of the six were observed. With fewer than ${MIN_OBSERVED_FOR_SCORE} observed there is no overall score. Difficulty is shown beside it as a label, not mixed into it.`,
  },
  {
    term: "Wrapping up early",
    detail: `In Client conversations you can end the game from turn 4: your message on that turn is your last, the client answers once, and the review follows. The review covers only the turns you played, so there is less evidence: fewer skills are likely to be observed, and with fewer than ${MIN_OBSERVED_FOR_SCORE} there is no overall score. A skill not observed counts neither for nor against you. Personal games always run six turns.`,
  },
  {
    term: "Sealed sessions",
    detail:
      "The server, not your browser, picks any random strategy and curveball, seals who plays the other side in a token, and signs every reply, including a client pack's opening line. The judge only reads a transcript whose every reply the server signed, so an invented or edited reply never reaches the score. It does not stop a retry: a turn or a review can be requested again and the preferred version kept. A Random game's strategy guess is scored once per session: the first review of the session uses it, so a review requested again, or on a branch of the session, still names the strategy but scores no guess.",
  },
];

const NOT_THE_SCORE: string[] = [
  "Practice feedback, not a performance rating.",
  "Not for hiring, promotion or performance decisions about anyone.",
  "Not a prediction of how a real conversation will go. Six exchanges with a simulated client show part of a skill at best.",
  "Not checked by people. One model reads one transcript; no expert has rated these conversations.",
  "Not about tone of voice, pace or timing. Only the words you sent are judged, typed or spoken into the reply box, where you can read and edit them before you send.",
  "Not comparable with games from before the scorecard, which kept the earlier grader's single number. History marks those as Earlier scoring, keeps them out of the average and the trend line, and never shows a change between an Earlier scoring number and a scorecard number.",
];

/**
 * Results of the live reliability run of the judge on rubric v2 (the version in use), one set
 * per wording of its prompt. Synthetic fixtures, author-ranked. The rubric v1 run is kept below
 * as history (JUDGE_V1).
 */
const JUDGE_RUN = {
  rubric: 2,
  date: "12 December 2026",
  calls: 400,
  conversations: 20,
  runsEach: 10,
};

const JUDGE_MODES: { mode: string; stats: { value: string; label: string }[] }[] = [
  {
    mode: "Personal wording",
    stats: [
      { value: "100%", label: "Same level on repeat runs" },
      { value: "1,450 / 1,450", label: "Quotes passed the word check" },
      { value: "0", label: "Weak scored above strong" },
      { value: "4 / 8", label: "Single-line changes moved" },
    ],
  },
  {
    mode: "Client wording",
    stats: [
      { value: "100%", label: "Same level on repeat runs" },
      { value: "1,470 / 1,470", label: "Quotes passed the word check" },
      { value: "0", label: "Weak scored above strong" },
      { value: "3 / 8", label: "Single-line changes moved" },
    ],
  },
];

/**
 * The live run of the judge on the six client packs (client wording), each synthetic conversation
 * opening with a line from the client (the first of the pack's three opening lines), as a pack
 * game does. Author-ranked.
 */
const JUDGE_PACKS = {
  date: "13 December 2026",
  calls: 280,
  conversations: 28,
  runsEach: 10,
  stats: [
    { value: "100%", label: "Same level on repeat runs" },
    { value: "1,990 / 2,010", label: "Quotes passed the word check" },
    { value: "0", label: "Weak scored above strong" },
    { value: "4 / 6", label: "Single-line changes moved" },
  ],
};

/**
 * The live run of the packs-context set: three Hard pack games, each with its curveball, and three
 * games with a prep plan (follows, mixed, drifts), synthetic and author-labelled.
 */
const JUDGE_PACKS_CONTEXT = {
  date: "13 December 2026",
  calls: 60,
  conversations: 6,
  runsEach: 10,
};

/**
 * The live run of the client drill grader: 21 client drills, three synthetic replies each (strong,
 * weak, and a sound reply aimed at another skill), author-labelled.
 */
const DRILL_RUN = {
  date: "13 December 2026",
  calls: 315,
  replies: 63,
  runsEach: 5,
  stats: [
    { value: "0", label: "Score change on repeat runs" },
    { value: "21 / 21", label: "Strong above weak" },
    { value: "21 / 21", label: "Strong above another skill" },
    { value: "78 · 20 · 22", label: "Mean: strong · weak · other" },
  ],
};

/** The first live run, which measured rubric v1. Kept as history. */
const JUDGE_V1 = { date: "12 December 2026", calls: 280, conversations: 14, runsEach: 20 };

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
      "Each turn must carry the right number of messages in strict user, opponent order (in a client pack, after the client's opening line). Anything else is rejected.",
  },
  {
    term: "Sealed sessions",
    detail:
      "The server picks a Random opponent and any curveball and keeps them in a sealed token your browser cannot read or change, and every reply is signed (in a client pack, the client's opening line too: the server picks one of the pack's three and seals which), so a transcript with an invented or edited reply, or a changed or swapped opening, is refused before it is scored. A Random game's guess is scored once per session: the server keeps a one-way hash of the session id for at most 2 days, and if it cannot record it, the guess is not scored.",
  },
  {
    term: "Rate limits",
    detail:
      "15 games and 120 requests per IP per day, plus daily ceilings across everyone. Every server instance counts against the same shared totals, and only valid requests count.",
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
    detail:
      "Failures return a plain message. No stack traces, no internals. When the AI service cannot be used on our side (an account or access problem), the message says that.",
  },
  {
    term: "Security headers",
    detail:
      "A Content Security Policy limits where scripts, styles, fonts and connections can come from. The app cannot be framed. Camera and location are switched off; the microphone is allowed for this site only, for voice input.",
  },
];

const PRIVACY: string[] = [
  "No accounts, no cookies, no database of games. Nothing you type is stored on the server.",
  "Your negotiations and drill results are saved in this browser's localStorage and nowhere else. Up to 50 games and 100 drills.",
  "Clear them from History, one mode at a time. The Negotiations and Drills tabs each have their own clear button.",
  "To generate replies and scores, your scenario and messages are sent to Anthropic's API for that request.",
  "A game in progress is kept in this tab's sessionStorage so a reload can resume it. It is cleared when the debrief arrives or you start over.",
  "Share result asks the server to draw an image from numbers and ids only: score, opponent, difficulty, scenario type and momentum. Nothing you wrote is sent.",
  "Voice input uses your browser's own speech recognition: your browser's maker (for example Google in Chrome, Apple in Safari) turns speech into text in the reply box, and you read and send it. TableStakes never receives audio.",
  "Usage is counted as anonymous daily totals of fixed event names: no IP, no id, nothing you typed. Browsers with Global Privacy Control or Do Not Track send nothing.",
];

const linkClass =
  "text-gray-300 underline decoration-subtle underline-offset-4 hover:text-accent transition-colors";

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
              How the assessment works, how the judge is tested, and the architecture and prompt
              design behind it. Everything here is read from the code, not the pitch deck.
            </p>
          </div>

          {/* 01 What it is */}
          <section className="space-y-3">
            <SectionLabel index="01">What it is</SectionLabel>
            <div className="space-y-2 text-sm text-gray-400 leading-relaxed">
              <p>
                A practice tool for client conversations and negotiations. You get up to six exchanges
                with an AI client who has a brief you cannot see, and can wrap up from the fourth (or,
                in Personal mode, six exchanges with an opponent playing a strategy you can choose or
                leave hidden). A meter reads the client&apos;s
                stance after every exchange. At the end you get a scorecard: six competencies rated
                from your own quoted words, stronger rewrites of your weakest lines, and a
                turn-by-turn review.
              </p>
              <p>
                Drills are the short version: one line from the other side, one reply, one grade.
                In Client conversations there are 21, three for each of seven moments: opening with
                a question, showing you heard them, moving the talk off price, answering a number
                that doesn&apos;t work, stating your number, saying no, and ending with a next step.
                Each is graded against the one rubric competency it practises, with the same written
                descriptions the judge uses, plus three checks for that situation. Personal keeps
                the original 16: four skills (anchoring, countering, walking away, reframing), four
                scenarios each.
              </p>
            </div>
          </section>

          {/* 02 How the assessment works */}
          <section id="assessment" className="space-y-4 scroll-mt-20">
            <SectionLabel index="02">How the assessment works</SectionLabel>
            <p className="text-sm text-gray-400 leading-relaxed">
              Three model roles, each with its own prompt. None of them grades its own work.
            </p>
            <ItemList items={ROLES} />

            <h3 className="pt-2 text-xs font-mono text-gray-300 tracking-wider uppercase">The rubric</h3>
            <p className="text-sm text-gray-400 leading-relaxed">
              Six competencies, each rated from 0 to 3 against written descriptions of what weak,
              competent and strong look like in a transcript. This is rubric v2: each level comes
              with examples of what counts and what does not, each competency says what level 1
              needs (so weak play is rated weak, not left as not observed), and a concession given
              for nothing is never better than weak for positions. The judge is told to rate what
              the transcript shows, not what you meant.
            </p>
            <ol data-testid="about-rubric" className="border border-subtle rounded-lg divide-y divide-subtle overflow-hidden">
              {COMPETENCIES.map((c) => (
                <li key={c.id} className="px-3 py-3 bg-surface-raised">
                  <p className="text-sm font-medium text-gray-200">{c.label}</p>
                  <p className="mt-1 text-sm text-gray-400 leading-relaxed">{RUBRIC_ANCHORS[c.id].observable}</p>
                </li>
              ))}
            </ol>
            <dl data-testid="about-levels" className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {([0, 1, 2, 3] as const).map((level) => (
                <div key={level} className="bg-surface-raised border border-subtle rounded-lg px-3 py-2">
                  <dt className="text-xs font-mono text-gray-300 tracking-wide">
                    <span className="text-accent mr-1.5">{level}</span>
                    {LEVEL_LABELS[level]}
                  </dt>
                  <dd className="mt-1 text-sm text-gray-400 leading-snug">{LEVEL_NOTES[level]}</dd>
                </div>
              ))}
            </dl>
            <div className="pl-4 border-l border-subtle space-y-1.5 text-sm text-gray-400 leading-relaxed">
              <p className="text-xs font-mono text-muted tracking-wider uppercase">
                Example: {COMPETENCIES.find((c) => c.id === "positions")?.label}
              </p>
              <p>{RUBRIC_ANCHORS.positions.level1Needs}</p>
              <p>
                <span className="font-mono text-[11px] text-muted mr-1.5">{LEVEL_LABELS[1]}</span>
                {RUBRIC_ANCHORS.positions.weak}
              </p>
              <p>
                <span className="font-mono text-[11px] text-muted mr-1.5">{LEVEL_LABELS[2]}</span>
                {RUBRIC_ANCHORS.positions.competent}
              </p>
              <p>
                <span className="font-mono text-[11px] text-muted mr-1.5">{LEVEL_LABELS[3]}</span>
                {RUBRIC_ANCHORS.positions.strong}
              </p>
            </div>

            <h3 className="pt-2 text-xs font-mono text-gray-300 tracking-wider uppercase">Evidence and the seal</h3>
            <ItemList items={EVIDENCE} />

            <p data-testid="about-replay" className="text-sm text-gray-400 leading-relaxed">
              After the review you can replay from any of your turns and play on from there, in the
              same sealed session (a first turn you wrote yourself starts a new one): open a turn to
              replay it. The review also suggests one turn, where the client&apos;s stance (in
              Personal, the momentum) fell most, if that turn can be replayed. Later, from
              History, while the session is under 24 hours old, you can replay from turn 2 on (turn 1
              too in a client pack&apos;s game). A replay is practice: it is saved under the original
              and does not count toward your averages, trend or patterns.
            </p>

            <h3 className="pt-2 text-xs font-mono text-gray-300 tracking-wider uppercase">What the score is not</h3>
            <ul data-testid="about-not-the-score" className="space-y-2">
              {NOT_THE_SCORE.map((line) => (
                <li key={line} className="flex gap-2 text-sm text-gray-400 leading-relaxed">
                  <span className="text-accent font-mono shrink-0" aria-hidden="true">
                    —
                  </span>
                  <span>{line}</span>
                </li>
              ))}
            </ul>
          </section>

          {/* 03 How the judge is tested */}
          <section id="judge-testing" className="space-y-4 scroll-mt-20">
            <SectionLabel index="03">How the judge is tested</SectionLabel>
            <div className="space-y-2 text-sm text-gray-400 leading-relaxed">
              <p>
                An offline harness in the repository sends fixed, synthetic conversations through
                the same prompt, model, settings and quote checks as the live app, many times each.
                It measures whether the same level comes back on every run, whether the quotes
                match the player&apos;s words, whether stronger conversations outrank weaker ones, and
                whether changing a single line moves the skill that line is about.
              </p>
              <p>
                The run below covers the judge of the full conversation on rubric v{JUDGE_RUN.rubric},
                the version in use, with each wording of its prompt: Personal, and Client, which calls
                the other side &quot;the client&quot;. Two earlier v2 runs the same day found the judge
                sometimes quoting the other side&apos;s line as the player&apos;s and leaving skills out
                of its reply; those quotes never reached a player, because the word check drops them,
                but the skill lost its rating. The prompt was changed to hand the judge the
                player&apos;s lines on their own to quote from, and to list all six skills. The run
                below is the one after that change. A second run measures the judge on the six client
                packs, and a third the client drill grader.
              </p>
            </div>
            <div data-testid="judge-run" className="space-y-3">
              <p className="text-xs font-mono text-gray-300 tracking-wide">
                Rubric v{JUDGE_RUN.rubric} · live run, {JUDGE_RUN.date} · n = {JUDGE_RUN.calls} judge calls (
                {JUDGE_RUN.conversations} conversations × {JUDGE_RUN.runsEach} runs × 2 wordings) · temperature 0
              </p>
              {JUDGE_MODES.map((m) => (
                <div key={m.mode} className="space-y-2">
                  <p className="text-[11px] font-mono text-gray-400 tracking-wider uppercase">{m.mode}</p>
                  <div className="grid grid-cols-2 gap-2">
                    {m.stats.map((s) => (
                      <div key={s.label} className="bg-surface-raised border border-subtle rounded-lg px-3 py-3">
                        <div className="font-display text-2xl text-accent leading-none">{s.value}</div>
                        <div className="mt-1.5 text-[11px] font-mono text-gray-400 tracking-wider uppercase">
                          {s.label}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
              <div className="space-y-2 text-sm text-gray-400 leading-relaxed">
                <p>
                  In both wordings the judge gave the same level for every skill on every repeat run,
                  every quote it cited passed the word-for-word check against the player&apos;s
                  message, and no conversation labelled weak scored above one labelled strong. Its
                  ranking of the twelve ranked conversations agreed with the author&apos;s order at a
                  rank correlation of 0.91 (Personal) and 0.92 (Client).
                </p>
                <p>
                  <span className="text-gray-200">Known weaknesses of v2.</span> It is coarse on
                  positions: none of the three single-line changes aimed at positions and concessions
                  moved its level, in either wording, though some moved the overall. A weaker value
                  line did not lower value either; a stronger one raised it. Mediocre
                  and weak play still sit close together (33 to 47). The two wordings are not
                  identical: they gave a different level on 10 of 120 skill ratings, mostly objections
                  and closing, and overall scores differed by up to 9 points on the same conversation.
                </p>
                <p>
                  The conversations are synthetic and ranked by the author, not by expert raters. So
                  this shows the judge is consistent and checks its evidence, not that its ratings
                  agree with an expert&apos;s.
                </p>
              </div>
              <p className="pt-2 text-xs font-mono text-gray-300 tracking-wide">
                Client packs · live run, {JUDGE_PACKS.date} · n = {JUDGE_PACKS.calls} judge calls (
                {JUDGE_PACKS.conversations} conversations × {JUDGE_PACKS.runsEach} runs) · client wording · temperature 0
              </p>
              <div className="grid grid-cols-2 gap-2">
                {JUDGE_PACKS.stats.map((s) => (
                  <div key={s.label} className="bg-surface-raised border border-subtle rounded-lg px-3 py-3">
                    <div className="font-display text-2xl text-accent leading-none">{s.value}</div>
                    <div className="mt-1.5 text-[11px] font-mono text-gray-400 tracking-wider uppercase">
                      {s.label}
                    </div>
                  </div>
                ))}
              </div>
              <div className="space-y-2 text-sm text-gray-400 leading-relaxed">
                <p>
                  The run above uses the Personal presets. This one uses the six client packs: a
                  strong, a mediocre and a weak conversation for each, one single-line change per
                  skill, and four conversations that end early, each opening with a line from the
                  client (the first of the pack&apos;s three opening lines), as a pack game does. The
                  judge gave the same level on every repeat run, it never quoted the client&apos;s
                  opening as the player&apos;s words, and its ranking agreed with the author&apos;s
                  order at a rank correlation of 0.89. Twenty quotes failed the word check; the app
                  drops a quote that fails it, so none of them would have reached a player. The figures
                  are from the third run that day, on the app as it is now.
                </p>
                <p>
                  <span className="text-gray-200">What it found.</span> In the first run, on the
                  strong scope-creep conversation only closing came through, on every run, so that
                  conversation got no overall score. The fault was in the app, not the judge: the judge
                  had rated all six skills but repeated a heading in its reply, and the app kept only
                  the last part. The app now reads such a reply in full, and in the second run that
                  conversation scored 89 on every run with all six skills rated; every other
                  conversation scored exactly as in the first. In the third run, with the same prompt
                  and the same conversation, it scored 83 on every run: repeat runs agree with each
                  other, but a run on another occasion can land a level differently. In the
                  quarterly-review pack the mediocre and weak conversations tied at 42. As with the presets, a weaker value line did not lower value, and here a
                  better discovery line did not raise discovery either. The same caveat applies:
                  synthetic conversations, ranked by the author.
                </p>
                <p data-testid="about-wrapped-up-eval">
                  <span className="text-gray-200">Wrapped-up games.</span> Four of the
                  conversations end early, two after turn 4 and two after turn 5, each placed by the
                  author within its own pack. All four landed on the right side of their pack&apos;s
                  mediocre conversation: the strong ones scored 89, the weak ones 42 and 33, against
                  50. The finer order did not hold exactly. One strong game that wrapped up after
                  turn 4 tied the pack&apos;s full strong conversation, and one that wrapped up after
                  turn 5 scored above it (89 against 83). A weak one tied the full weak conversation.
                  A game that ends early shows less, so its weak games had fewer skills rated (three
                  and four of six).
                </p>
                <p data-testid="about-context-eval">
                  <span className="text-gray-200">Curveballs and plans.</span> A separate live run (
                  n = {JUDGE_PACKS_CONTEXT.calls} judge calls, {JUDGE_PACKS_CONTEXT.conversations}{" "}
                  conversations × {JUDGE_PACKS_CONTEXT.runsEach} runs, {JUDGE_PACKS_CONTEXT.date})
                  covers three Hard games, each with its curveball, and three games played with a prep
                  plan. Every quote passed the word check and repeat runs agreed. The Hard games ranked
                  strong 94, mediocre 47, weak 33. The plan score ranked the game that follows its plan
                  95, the mixed one 72 and the one that drifts 15. That last game&apos;s overall was
                  40, so the plan score separates them more sharply than the overall does. But in these
                  conversations following the plan and playing well go together, so this does not yet
                  show that the plan score measures the plan rather than the play.
                </p>
              </div>
              <p className="pt-2 text-xs font-mono text-gray-300 tracking-wide">
                Client drills · live run, {DRILL_RUN.date} · n = {DRILL_RUN.calls} grader calls (
                {DRILL_RUN.replies} replies × {DRILL_RUN.runsEach} runs) · temperature 0
              </p>
              <div className="grid grid-cols-2 gap-2">
                {DRILL_RUN.stats.map((s) => (
                  <div key={s.label} className="bg-surface-raised border border-subtle rounded-lg px-3 py-3">
                    <div className="font-display text-2xl text-accent leading-none">{s.value}</div>
                    <div className="mt-1.5 text-[11px] font-mono text-gray-400 tracking-wider uppercase">
                      {s.label}
                    </div>
                  </div>
                ))}
              </div>
              <div className="space-y-2 text-sm text-gray-400 leading-relaxed">
                <p>
                  Each of the 21 client drills got three replies: a strong one, a weak one, and a
                  sound reply that practises a different skill, to check that the grader rewards the
                  skill the drill is about and not just a reply that reads well. The same reply got
                  the same score on every run, and on every drill the strong reply scored above both
                  others.
                </p>
                <p>
                  <span className="text-gray-200">What it found.</span> The gaps are wide, but the
                  grader is not blind to good work on another skill: on one objections drill, a reply
                  that tied the price to value scored 52, against 82 for the strong reply. Strong
                  replies scored between 62 and 88. The replies are synthetic and labelled by the
                  author, so this shows the grader separates the three kinds of reply, not that its
                  scores agree with an expert&apos;s.
                </p>
              </div>
              <div className="space-y-2 text-sm text-gray-400 leading-relaxed">
                <p>
                  <span className="text-gray-200">Rubric v1, as history.</span> The first run, on{" "}
                  {JUDGE_V1.date}, measured rubric v1 with the Personal wording: {JUDGE_V1.calls} calls (
                  {JUDGE_V1.conversations} conversations × {JUDGE_V1.runsEach} runs), the same level on
                  every repeat run, 2,060 of 2,060 quotes passed, no weak conversation above a strong
                  one, rank correlation 0.84, and three of four single-line changes moved their skill.
                  On the same four changes v2 also moves three of four with the Personal wording, and
                  two of four with the Client wording.
                </p>
              </div>
            </div>
          </section>

          {/* 04 Architecture */}
          <section className="space-y-4">
            <SectionLabel index="04">Architecture</SectionLabel>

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
                <code className="font-mono text-xs text-gray-300">/api/negotiate</code>, with four
                handlers picked by a <code className="font-mono text-xs text-gray-300">type</code>{" "}
                field: open, turn, debrief and drill. Open starts a client pack&apos;s conversation
                with one of three fixed first lines written for that client, picked at random by the
                server, and makes no model call. Every model call is Claude Haiku.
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

          {/* 05 Prompt design */}
          <section className="space-y-4">
            <SectionLabel index="05">Prompt design</SectionLabel>
            <ItemList items={PROMPT_DESIGN} />
          </section>

          {/* 06 Safety */}
          <section className="space-y-4">
            <SectionLabel index="06">Safety</SectionLabel>
            <p className="text-sm text-gray-400 leading-relaxed">
              Applied from the first commit. What each layer does, not how it does it.
            </p>
            <ItemList items={SAFETY} />
          </section>

          {/* 07 Privacy */}
          <section className="space-y-3">
            <SectionLabel index="07">Privacy</SectionLabel>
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

          {/* 08 Who made this */}
          <section id="who-made-this" className="space-y-3 scroll-mt-20">
            <SectionLabel index="08">Who made this</SectionLabel>
            <p data-testid="about-who" className="text-sm text-gray-400 leading-relaxed">
              TableStakes is made and run by{" "}
              <a href={OPERATOR_URL} className={linkClass}>
                {OPERATOR_NAME}
              </a>
              . Feedback, a bug, or a review you think was unfair:{" "}
              <a href={feedbackMailto()} data-testid="about-feedback-link" className={linkClass}>
                {CONTACT_EMAIL}
              </a>
              .
            </p>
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
