import type { Metadata } from "next";
import Link from "next/link";
import { CONTACT_EMAIL, GOVERNING_LAW, TERMS_UPDATED, MIN_AGE, OPERATOR_NAME, OPERATOR_URL } from "@/lib/legal";

export const metadata: Metadata = {
  title: "Terms — TableStakes",
  description:
    "Terms of use for TableStakes: who runs it, who can use it, what the scores are and are not, and the rules.",
};

const ACCEPTABLE_USE: string[] = [
  "Do not try to get around the daily limits or any other limit, for example by rotating IP addresses or scripting requests.",
  "Do not attack, overload, probe or disrupt the service.",
  "Do not try to extract, reveal or override the prompts behind the opponent and the grader.",
  "Do not enter unlawful content, or anything you have no right to share.",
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

export default function TermsPage() {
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
            <p className="text-xs font-mono text-muted tracking-wider uppercase">Terms</p>
            <h1 className="font-display text-3xl sm:text-4xl text-gray-100 leading-tight">
              Terms of <span className="italic text-accent">use</span>
            </h1>
            <p className="text-xs font-mono text-muted">Last updated: {TERMS_UPDATED}</p>
            <p className="text-sm text-gray-400 leading-relaxed">
              These terms cover your use of TableStakes. Using it means you accept them. If you do
              not, do not use it.
            </p>
          </div>

          {/* 01 Who */}
          <section className="space-y-3">
            <SectionLabel index="01">Who runs it</SectionLabel>
            <p className="text-sm text-gray-400 leading-relaxed">
              TableStakes is run by{" "}
              <a href={OPERATOR_URL} className={linkClass}>
                {OPERATOR_NAME}
              </a>{" "}
              in {GOVERNING_LAW}. Contact:{" "}
              <a href={`mailto:${CONTACT_EMAIL}`} className={linkClass}>
                {CONTACT_EMAIL}
              </a>
              .
            </p>
          </section>

          {/* 02 Age */}
          <section className="space-y-3">
            <SectionLabel index="02">Who can use it</SectionLabel>
            <p className="text-sm text-gray-400 leading-relaxed">
              You must be {MIN_AGE} or older.
            </p>
          </section>

          {/* 03 What it is */}
          <section className="space-y-3">
            <SectionLabel index="03">What it is</SectionLabel>
            <div className="space-y-2 text-sm text-gray-400 leading-relaxed">
              <p>
                A practice tool. The opponent, the momentum meter, the scores and the feedback are
                AI-generated assessments of a simulated conversation. They can be wrong, inconsistent
                or unfair.
              </p>
              <p>
                They are not professional, legal, financial or career advice. Use your own judgement
                before you rely on any of it in a real negotiation.
              </p>
              <p data-testid="terms-practice-only">
                The scores and ratings are practice feedback only. They are not for hiring,
                promotion or performance decisions, about you or anyone else.
              </p>
            </div>
          </section>

          {/* 04 Acceptable use */}
          <section className="space-y-3">
            <SectionLabel index="04">Acceptable use</SectionLabel>
            <ul className="space-y-2">
              {ACCEPTABLE_USE.map((line) => (
                <li key={line} className="flex gap-2 text-sm text-gray-400 leading-relaxed">
                  <span className="text-accent font-mono shrink-0" aria-hidden="true">
                    —
                  </span>
                  <span>{line}</span>
                </li>
              ))}
            </ul>
            <p className="text-sm text-gray-400 leading-relaxed">
              Requests that break these rules may be refused or blocked.
            </p>
          </section>

          {/* 05 Your content */}
          <section className="space-y-3">
            <SectionLabel index="05">What you type</SectionLabel>
            <p className="text-sm text-gray-400 leading-relaxed">
              You are responsible for what you enter. It is sent to Anthropic to generate the
              replies and scores, as the{" "}
              <Link href="/privacy" className={linkClass}>
                privacy page
              </Link>{" "}
              explains. Do not enter real names or confidential figures.
            </p>
          </section>

          {/* 06 As is */}
          <section className="space-y-3">
            <SectionLabel index="06">Free, as is</SectionLabel>
            <div className="space-y-2 text-sm text-gray-400 leading-relaxed">
              <p>
                TableStakes is free. It is provided as is and as available, with no promises about
                accuracy, availability or fitness for any purpose. It may change, hit its daily
                limits, or stop altogether, with or without notice.
              </p>
              <p>
                Your history lives in your browser. If it is lost, we cannot recover it. Export it if
                it matters.
              </p>
            </div>
          </section>

          {/* 07 Liability */}
          <section className="space-y-3">
            <SectionLabel index="07">Liability</SectionLabel>
            <p className="text-sm text-gray-400 leading-relaxed">
              To the extent {GOVERNING_LAW} law allows, {OPERATOR_NAME} is not liable for any loss or
              damage that comes from using TableStakes or relying on its output, including lost data
              and the outcome of any real negotiation. Nothing here limits liability that the law
              does not allow to be limited.
            </p>
          </section>

          {/* 08 Law and changes */}
          <section className="space-y-3">
            <SectionLabel index="08">Governing law and changes</SectionLabel>
            <div className="space-y-2 text-sm text-gray-400 leading-relaxed">
              <p>
                These terms are governed by the laws of {GOVERNING_LAW}. Disputes go to the courts
                of {GOVERNING_LAW}.
              </p>
              <p>
                These terms may change. The date at the top says when they last did. Using
                TableStakes after a change means you accept the new version.
              </p>
            </div>
          </section>

          {/* Links */}
          <nav aria-label="Legal" className="flex items-center gap-2 font-mono text-[11px] text-muted">
            <Link href="/privacy" className="min-h-[44px] inline-flex items-center hover:text-accent transition-colors">
              Privacy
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
