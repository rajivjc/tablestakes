import type { Metadata } from "next";
import Link from "next/link";
import { CONTACT_EMAIL, GOVERNING_LAW, PRIVACY_UPDATED, MIN_AGE, OPERATOR_NAME, OPERATOR_URL } from "@/lib/legal";

export const metadata: Metadata = {
  title: "Privacy — TableStakes",
  description:
    "What TableStakes stores, where what you type goes, and how long anything is kept. No accounts, no cookies, history in your browser.",
};

const SHORT_VERSION: string[] = [
  "No accounts. No cookies. No database of your games.",
  "Your history stays in your browser.",
  "What you type is sent to Anthropic to generate the replies and scores.",
  "Voice input is turned into text by your browser's maker (for example Google in Chrome, Apple in Safari). TableStakes never receives audio.",
  "The server keeps hashed daily request counts, and a hashed id of each Random game, deleted within 2 days.",
  "And anonymous daily totals of what was used: no IP, no id, nothing you typed.",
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

function Code({ children }: { children: React.ReactNode }) {
  return <code className="font-mono text-xs text-gray-300">{children}</code>;
}

export default function PrivacyPage() {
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
            <p className="text-xs font-mono text-muted tracking-wider uppercase">Privacy</p>
            <h1 className="font-display text-3xl sm:text-4xl text-gray-100 leading-tight">
              What we <span className="italic text-accent">keep</span>
            </h1>
            <p className="text-xs font-mono text-muted">Last updated: {PRIVACY_UPDATED}</p>
            <p className="text-sm text-gray-400 leading-relaxed">
              TableStakes is run by{" "}
              <a href={OPERATOR_URL} className={linkClass}>
                {OPERATOR_NAME}
              </a>{" "}
              in {GOVERNING_LAW}. This page says what data the
              app touches, where it goes and how long it stays.
            </p>
          </div>

          {/* 01 Short version */}
          <section className="space-y-3">
            <SectionLabel index="01">The short version</SectionLabel>
            <ul className="space-y-2">
              {SHORT_VERSION.map((line) => (
                <li key={line} className="flex gap-2 text-sm text-gray-400 leading-relaxed">
                  <span className="text-accent font-mono shrink-0" aria-hidden="true">
                    —
                  </span>
                  <span>{line}</span>
                </li>
              ))}
            </ul>
          </section>

          {/* 02 Browser */}
          <section className="space-y-3">
            <SectionLabel index="02">What stays in your browser</SectionLabel>
            <div className="space-y-2 text-sm text-gray-400 leading-relaxed">
              <p>
                Your game history (up to 50 games), drill results (up to 100) and your setup choices (Plan first,
                Client conversations or Personal mode, which mode History shows, and whether you have seen the voice input note) are saved in this browser&apos;s localStorage under{" "}
                <Code>tablestakes_sessions</Code>, <Code>tablestakes-drills</Code> and{" "}
                <Code>tablestakes-prefs</Code>. A game in progress is kept in this tab&apos;s
                sessionStorage under <Code>tablestakes-inprogress</Code> so a reload can resume it.
                None of it is sent to us.
              </p>
              <p data-testid="privacy-replay-keys">
                Each finished game also keeps its session token and reply signatures in this browser for up to
                24 hours, so you can replay one of its turns from History. The full text of a scenario you wrote
                is kept with them (saved history otherwise keeps only its start). They go to our server only
                when you play that replay, an export never includes them, and once the 24 hours have passed
                they are removed the next time the app reads your history.
              </p>
              <p>
                From History you can export your games and drills to a file, import them again, or
                clear them. Clearing this site&apos;s data in your browser removes all of it.
              </p>
            </div>
          </section>

          {/* 03 Anthropic */}
          <section className="space-y-3">
            <SectionLabel index="03">What you type goes to Anthropic</SectionLabel>
            <div className="space-y-2 text-sm text-gray-400 leading-relaxed">
              <p>
                Your scenario, your messages, your prep plan and your drill answers are sent to our
                server and then to Anthropic&apos;s API, which writes the opponent&apos;s replies and
                the scores. Each turn sends the conversation so far.
              </p>
              <p>
                The server checks your text for size and for attempts to override the model&apos;s
                instructions. It does not remove names, numbers or contact details before passing it
                on, and it does not save it. Anthropic processes it under its own terms and{" "}
                <a href="https://www.anthropic.com/legal/privacy" className={linkClass}>
                  privacy policy
                </a>
                .
              </p>
              <p className="text-gray-300">
                Do not enter real names or confidential figures. Use placeholders.
              </p>
              <p data-testid="privacy-voice">
                Voice input (the mic button by a text box, where your browser offers it) uses your
                browser&apos;s own speech recognition. Your browser&apos;s maker turns what you say into
                text, under its own terms: for example Google in Chrome, Apple in Safari. That text
                appears in the box for you to read, edit and send like anything you type. TableStakes
                never receives audio, and nothing is sent until you press Send. The site asks for the
                microphone only when you press the mic, and only for itself.
              </p>
              <p>
                Replies coming back are screened: anything shaped like an email address, phone
                number, card number or US Social Security number is replaced with a placeholder. That
                applies to what the AI writes, not to what you send.
              </p>
            </div>
          </section>

          {/* 04 Hosting */}
          <section className="space-y-3">
            <SectionLabel index="04">Hosting</SectionLabel>
            <p className="text-sm text-gray-400 leading-relaxed">
              The app runs on Vercel, which keeps standard request logs: IP address, user agent and
              time. See Vercel&apos;s{" "}
              <a href="https://vercel.com/legal/privacy-policy" className={linkClass}>
                privacy policy
              </a>
              .
            </p>
          </section>

          {/* 05 Rate limits */}
          <section className="space-y-3">
            <SectionLabel index="05">Rate limits</SectionLabel>
            <p className="text-sm text-gray-400 leading-relaxed">
              To enforce daily limits, the server stores a one-way hash of your IP address and that
              day&apos;s request counts in a database run by Supabase in Singapore. They are deleted
              after at most 2 days.
            </p>
            <p data-testid="privacy-guess-claim" className="text-sm text-gray-400 leading-relaxed">
              To score each Random game&apos;s strategy guess once, the server also stores a one-way
              hash of that game&apos;s session id (a random id the server made for the game, not
              linked to your IP address) in the same database, deleted after at most 2 days.
            </p>
            <p className="text-sm text-gray-400 leading-relaxed">
              These are the only data about you that TableStakes itself keeps on a server.
            </p>
          </section>

          {/* 06 Share */}
          <section className="space-y-3">
            <SectionLabel index="06">Share images</SectionLabel>
            <p className="text-sm text-gray-400 leading-relaxed">
              Share result (Personal mode only) builds a link to an image from ids and numbers only: score, opponent,
              difficulty, scenario type, momentum, whether a curveball was played and, on Random
              games, whether you read the opponent&apos;s strategy. Nothing you typed is in the link or the image.
            </p>
          </section>

          {/* 07 Analytics */}
          <section className="space-y-3">
            <SectionLabel index="07">Analytics</SectionLabel>
            <p className="text-sm text-gray-400 leading-relaxed">
              We count how the app is used, as anonymous daily totals. When you do certain things,
              such as finishing a game, opening history or pressing a button on the debrief, your
              browser sends our own server the name of that event and a few fixed labels (for
              example the difficulty, the mode, or a score band like 60-79). Starting a game or the
              drills also says how many past games this browser has saved, as a band (none, 1-4 or
              5+), not the number. The server adds one to that
              day&apos;s total in the Supabase database and stores nothing else: no IP address, no
              cookie or id, no time of day and nothing you typed, said or the AI wrote. Pressing the
              mic counts as one event, with no labels at all. Answering &quot;Was this feedback
              fair?&quot; on a review counts as one event with your answer (yes, partly or no) and
              the mode, added to that day&apos;s anonymous total like the rest. Totals are deleted
              after 13 months.
            </p>
            <p className="text-sm text-gray-400 leading-relaxed">
              If your browser sends Global Privacy Control or Do Not Track, nothing is sent. No
              third-party analytics or advertising tools are used.
            </p>
            <p className="text-sm text-gray-400 leading-relaxed">
              In Personal mode, the debrief shows an offer for a paid Week Pass. It does not exist yet: we count how
              many people see it and press it to decide whether to build it. Pressing it charges
              nothing and records nothing about you.
            </p>
          </section>

          {/* 08 Rights */}
          <section className="space-y-3">
            <SectionLabel index="08">Your rights and contact</SectionLabel>
            <div className="space-y-2 text-sm text-gray-400 leading-relaxed">
              <p>
                {GOVERNING_LAW}&apos;s Personal Data Protection Act 2012 (PDPA) is the framework we
                follow. In practice we hold almost nothing: your history is in your browser, and your
                text passes through to Anthropic without being saved by us. The only thing we keep is
                the hashed counters and game ids above, and they expire on their own.
              </p>
              <p>
                TableStakes is for people aged {MIN_AGE} and over.
              </p>
              <p>
                For questions, or to ask about access, correction or deletion, email{" "}
                <a href={`mailto:${CONTACT_EMAIL}`} className={linkClass}>
                  {CONTACT_EMAIL}
                </a>
                . If this page changes, the date at the top changes with it.
              </p>
            </div>
          </section>

          {/* Links */}
          <nav aria-label="Legal" className="flex items-center gap-2 font-mono text-[11px] text-muted">
            <Link href="/terms" className="min-h-[44px] inline-flex items-center hover:text-accent transition-colors">
              Terms
            </Link>
            <span aria-hidden="true">·</span>
            <Link href="/about" className="min-h-[44px] inline-flex items-center hover:text-accent transition-colors">
              About
            </Link>
          </nav>

          {/* Back */}
          <div className="pb-4">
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
