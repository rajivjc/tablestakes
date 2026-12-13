import { STRATEGIES } from "@/lib/strategies";
import { isUnscoredGuess, unscoredGuessLine, type GuessResult } from "@/lib/guess";

/**
 * The line under the revealed strategy in a Random game's review: the verdict on the player's
 * guess, or, when the server did not score it (one scored guess per session), why not.
 */
export default function GuessResultLine({ guess, strategyLabel }: { guess: GuessResult; strategyLabel: string }) {
  const guessedLabel = STRATEGIES.find((s) => s.id === guess.guessedId)?.label ?? guess.guessedId;
  let line: string;
  if (isUnscoredGuess(guess)) {
    line = `You guessed ${guessedLabel}. ${unscoredGuessLine(guess.reason)}`;
  } else {
    line = guess.correct ? "You read it." : `You guessed ${guessedLabel}. They were playing ${strategyLabel}.`;
  }
  return (
    <p
      data-testid="guess-result"
      data-scored={isUnscoredGuess(guess) ? "false" : "true"}
      className="text-sm text-gray-200 pt-1"
    >
      {line}
    </p>
  );
}
