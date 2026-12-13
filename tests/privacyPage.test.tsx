import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import PrivacyPage from "@/app/privacy/page";
import { CONTACT_EMAIL, PRIVACY_UPDATED, MIN_AGE } from "@/lib/legal";
import { IN_PROGRESS_KEY } from "@/lib/inProgress";

const html = renderToStaticMarkup(<PrivacyPage />);
const text = html
  .replace(/<[^>]+>/g, " ")
  .replace(/&#x27;|&apos;/g, "'")
  .replace(/&quot;/g, '"')
  .replace(/\s+/g, " ")
  .trim();

describe("Privacy page (server render)", () => {
  it("shows the date and the operator facts", () => {
    expect(text).toContain(`Last updated: ${PRIVACY_UPDATED}`);
    expect(PRIVACY_UPDATED).toBe("13 December 2026");
    expect(html).toContain(`href="mailto:${CONTACT_EMAIL}"`);
    expect(CONTACT_EMAIL).toBe("hello@kitarun.com");
    expect(MIN_AGE).toBe(18);
    expect(text).toContain("aged 18 and over");
    expect(text).toContain("Singapore");
    expect(text).toMatch(/PDPA/);
  });

  it("names every browser storage key the app uses", () => {
    for (const key of ["tablestakes_sessions", "tablestakes-drills", "tablestakes-prefs", IN_PROGRESS_KEY]) {
      expect(text).toContain(key);
    }
    expect(text).toMatch(/No accounts\. No cookies\. No database of your games\./);
    expect(text).toMatch(/export/);
  });

  it("says a finished game's session token and reply signatures are kept up to 24 hours for replays, then removed", () => {
    expect(html).toContain('data-testid="privacy-replay-keys"');
    expect(text).toContain(
      "Each finished game also keeps its session token and reply signatures in this browser for up to 24 hours, so you can replay one of its turns from History."
    );
    expect(text).toContain("The full text of a scenario you wrote is kept with them (saved history otherwise keeps only its start).");
    expect(text).toContain("an export never includes them");
    expect(text).toContain("once the 24 hours have passed they are removed the next time the app reads your history");
  });

  it("says what you type goes to Anthropic unredacted, and links its policy", () => {
    expect(text).toMatch(/sent to our server and then to Anthropic's API/);
    expect(text).toMatch(/does not remove names, numbers or contact details/);
    expect(text).toContain("Do not enter real names or confidential figures.");
    expect(text).toContain("Anthropic processes it under its own terms and privacy policy");
    expect(html).toContain('href="https://www.anthropic.com/legal/privacy"');
  });

  it("covers hosting logs, rate-limit counters, share images and analytics", () => {
    expect(text).toMatch(/Vercel, which keeps standard request logs: IP address, user agent and time/);
    expect(html).toContain('href="https://vercel.com/legal/privacy-policy"');
    expect(text).toMatch(/one-way hash of your IP address/);
    expect(text).toMatch(/Supabase in Singapore/);
    expect(text).toMatch(/deleted after at most 2 days/);
    // One scored guess per Random game: a hashed session id, kept 2 days at most
    expect(text).toMatch(/To score each Random game's strategy guess once, the server also stores a one-way hash of that game's session id/);
    expect(text).toMatch(/not linked to your IP address\) in the same database, deleted after at most 2 days/);
    expect(text).toMatch(/the hashed counters and game ids above/);
    expect(text).toMatch(/ids and numbers only/);
    expect(text).toContain("Nothing you typed is in the link or the image.");
    expect(text).toMatch(/anonymous daily totals/);
    expect(text).toMatch(/no IP address, no cookie or id, no time of day and nothing you typed/);
    expect(text).toMatch(/deleted after 13 months/);
    expect(text).toMatch(/Global Privacy Control or Do Not Track, nothing is sent/);
    expect(text).toMatch(/Pressing it charges nothing and records nothing about you/);
    expect(text).not.toMatch(/We do not use analytics/);
  });

  it("says voice input is transcribed by the browser's maker and TableStakes never receives audio", () => {
    expect(text).toContain(
      "Voice input is turned into text by your browser's maker (for example Google in Chrome, Apple in Safari). TableStakes never receives audio."
    );
    expect(html).toContain('data-testid="privacy-voice"');
    expect(text).toMatch(/uses your browser's own speech recognition/);
    expect(text).toMatch(/TableStakes never receives audio, and nothing is sent until you press Send/);
    expect(text).toMatch(/whether you have seen the voice input note/);
    expect(text).toMatch(/nothing you typed, said or the AI wrote/);
    expect(text).toMatch(/Pressing the mic counts as one event, with no labels at all/);
  });

  it("says starting a game or the drills sends how many past games as a band, not the number", () => {
    expect(text).toContain(
      "Starting a game or the drills also says how many past games this browser has saved, as a band (none, 1-4 or 5+), not the number."
    );
  });

  it("names the fairness answer in the analytics paragraph as an anonymous daily count", () => {
    expect(text).toMatch(
      /Answering "Was this feedback fair\?" on a review counts as one event with your answer \(yes, partly or no\) and the mode, added to that day's anonymous total like the rest/
    );
  });

  it("links to terms and uses no emoji", () => {
    expect(html).toContain('href="/terms"');
    expect(text).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u);
  });
});
