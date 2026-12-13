// The game's state in one place, with the transitions that change many fields at once (a new
// game, a reset, a restored conversation, a reply). Pure: lib/useGame.ts holds it in a reducer
// and does the requests, analytics and storage around these transitions.
import type { Curveball } from "@/lib/curveballs";
import type { Opening } from "@/lib/opening";
import type { ReplayOrigin } from "@/lib/replay";
import type { GuessResult } from "@/lib/guess";
import type { DebriefData, DebriefFailure, Message, PrepPlan, Screen } from "@/lib/game";
import { TOTAL_TURNS } from "@/lib/config";

/** The momentum (or client stance) reading before the first turn. */
export const START_MOMENTUM = 50;

export interface GameState {
  screen: Screen;
  messages: Message[];
  turnNumber: number;
  /** One reading per completed turn after the baseline; the meter shows the last. */
  momentumHistory: number[];
  /**
   * The evaluator's short reason for each completed turn's reading (null where none), kept in
   * the in-progress snapshot and the saved session; the meter shows the latest.
   */
  stanceReasons: (string | null)[];
  isLoading: boolean;
  userInput: string;
  error: string | null;

  debrief: DebriefData | null;
  isAnalyzing: boolean;
  /** Negotiation chat: the pinned brief's open state and the curveball meter pulse. */
  briefOpen: boolean;
  meterPulse: boolean;
  /** Why the debrief request failed: "failed" (Retry), "unavailable" or "expired" (a replay). */
  debriefFailed: DebriefFailure | null;
  limitMessage: string | null;
  failedTurnText: string | null;

  /**
   * Sealed session: the opaque token from turn 1 (or the opening) and one reply MAC per completed
   * turn, sent back on every later request so the server can verify the transcript.
   */
  sessionToken: string | null;
  replyMacs: string[];
  /**
   * When the token arrived (ms since the epoch; null when unknown), so a replay can tell whether
   * the session is still under the server's 24 hours.
   */
  sessionStartedAt: number | null;
  /**
   * A replay from a turn of a finished game: where it came from (for its comparison and its saved
   * record) and the strategy already revealed. Null in a game.
   */
  replayOrigin: ReplayOrigin | null;
  /** "This session is too old to replay." on the review. */
  replayError: string | null;
  /**
   * A client pack's opening line and its MAC (the client speaks first), kept apart from the turns
   * and put back in front of them on every request. Null in every other game. openFailed: the
   * opening did not arrive (Retry asks again).
   */
  opening: Opening | null;
  openFailed: boolean;

  /**
   * Client conversations: "Wrap up" is pressed, so the next reply sent is the user's last
   * (turns 4 and 5; lib/config.ts canWrapUpOn). Kept after a failed send, so Retry ends the game too.
   */
  wrapUpArmed: boolean;
  /**
   * The turn the game ends on because the user wrapped up (4 or 5), set when that reply is sent
   * and cleared if it fails; null while the game runs to the last turn. The review follows its reply.
   */
  wrapUpTurn: number | null;

  prepPlan: PrepPlan | null;
  /** Curveball (Hard only), once it has landed. */
  curveball: Curveball | null;
  curveballTurn: number | null;
  /** "Session saved to history." on the review. */
  showToast: boolean;

  /** Strategy guess (Random games): answered, the server's result, and the game held for it. */
  guessAnswered: boolean;
  strategyGuess: GuessResult | null;
  awaitingGuess: { finalMessages: Message[]; macs: string[] } | null;
}

export const initialGameState: GameState = {
  screen: "setup",
  messages: [],
  turnNumber: 0,
  momentumHistory: [START_MOMENTUM],
  stanceReasons: [],
  isLoading: false,
  userInput: "",
  error: null,
  debrief: null,
  isAnalyzing: false,
  briefOpen: true,
  meterPulse: false,
  debriefFailed: null,
  limitMessage: null,
  failedTurnText: null,
  sessionToken: null,
  replyMacs: [],
  sessionStartedAt: null,
  replayOrigin: null,
  replayError: null,
  opening: null,
  openFailed: false,
  wrapUpArmed: false,
  wrapUpTurn: null,
  prepPlan: null,
  curveball: null,
  curveballTurn: null,
  showToast: false,
  guessAnswered: false,
  strategyGuess: null,
  awaitingGuess: null,
};

/** The guess fields cleared for a new game, a replay or a resume. */
const NO_GUESS = { guessAnswered: false, strategyGuess: null, awaitingGuess: null } as const;

/** A conversation put back mid-game: a replay from a turn, or a resumed snapshot. */
export interface RestoredConversation {
  messages: Message[];
  replyMacs: string[];
  momentumHistory: number[];
  stanceReasons: (string | null)[];
  turnNumber: number;
  curveball: Curveball | null;
  curveballTurn: number | null;
  replayOrigin: ReplayOrigin | null;
  userInput: string;
  /** A resumed game the user had wrapped up (its review only is left); null in a replay. */
  wrapUpTurn: number | null;
}

/**
 * What a restore sets beyond the conversation: a resume brings back its session, opening and
 * plan; a replay clears the toast and the meter's pulse. Nothing else.
 */
export type RestoreExtras = Partial<
  Pick<GameState, "sessionToken" | "sessionStartedAt" | "opening" | "openFailed" | "prepPlan" | "showToast" | "meterPulse">
>;

export type GameAction =
  /** Set these fields as they are (the small updates). */
  | { type: "patch"; patch: Partial<GameState> }
  /** A new conversation from setup or prep: everything but the plan and the typed line cleared. */
  | { type: "newGame" }
  /** Back to setup: the game cleared; setup's own choices live outside this state. */
  | { type: "reset"; stopLoading: boolean }
  /**
   * The conversation restored before a turn (a replay) or from a snapshot (a resume), then
   * whatever else that path sets (`also`).
   */
  | { type: "restore"; conversation: RestoredConversation; also: RestoreExtras }
  /** A turn's reply arrived. */
  | {
      type: "turnReplied";
      turn: number;
      messages: Message[];
      replyMacs: string[];
      sessionToken: string;
      /** Set when this reply started the session. */
      sessionStartedAt?: number;
      /** The curveball, when it landed on this turn. */
      curveball?: Curveball;
      momentum: number;
      reason: string | null;
    };

export function gameReducer(state: GameState, action: GameAction): GameState {
  switch (action.type) {
    case "patch":
      return { ...state, ...action.patch };
    case "newGame":
      return {
        ...state,
        ...NO_GUESS,
        sessionToken: null,
        replyMacs: [],
        sessionStartedAt: null,
        replayOrigin: null,
        replayError: null,
        debrief: null,
        opening: null,
        openFailed: false,
        wrapUpArmed: false,
        wrapUpTurn: null,
        screen: "negotiation",
        messages: [],
        turnNumber: 0,
        momentumHistory: [START_MOMENTUM],
        stanceReasons: [],
        error: null,
        debriefFailed: null,
        limitMessage: null,
        failedTurnText: null,
        briefOpen: true,
        meterPulse: false,
        // On Hard the server picks the curveball and its turn; the client learns it when it lands
        curveball: null,
        curveballTurn: null,
      };
    case "reset":
      return {
        ...state,
        ...NO_GUESS,
        showToast: false,
        screen: "setup",
        messages: [],
        turnNumber: 0,
        momentumHistory: [START_MOMENTUM],
        stanceReasons: [],
        debrief: null,
        sessionToken: null,
        replyMacs: [],
        sessionStartedAt: null,
        replayOrigin: null,
        replayError: null,
        opening: null,
        openFailed: false,
        wrapUpArmed: false,
        wrapUpTurn: null,
        // An opening still on its way is dropped when it arrives
        ...(action.stopLoading ? { isLoading: false } : {}),
        prepPlan: null,
        curveball: null,
        curveballTurn: null,
        error: null,
        userInput: "",
        debriefFailed: null,
        limitMessage: null,
        failedTurnText: null,
      };
    case "restore":
      return {
        ...state,
        ...NO_GUESS,
        ...action.conversation,
        wrapUpArmed: false,
        debrief: null,
        error: null,
        debriefFailed: null,
        limitMessage: null,
        failedTurnText: null,
        replayError: null,
        briefOpen: false,
        screen: "negotiation",
        ...action.also,
      };
    case "turnReplied":
      return {
        ...state,
        ...(action.sessionStartedAt !== undefined ? { sessionStartedAt: action.sessionStartedAt } : {}),
        sessionToken: action.sessionToken,
        replyMacs: action.replyMacs,
        messages: action.messages,
        // The server names the curveball only on the turn it lands
        ...(action.curveball ? { curveball: action.curveball, curveballTurn: action.turn, meterPulse: true } : {}),
        momentumHistory: [...state.momentumHistory, action.momentum],
        stanceReasons: [...state.stanceReasons.slice(0, action.turn - 1), action.reason],
      };
  }
}

/** The game's last turn: the one the user wrapped up on, else the sixth. */
export const lastTurnOf = (state: Pick<GameState, "wrapUpTurn">): number => state.wrapUpTurn ?? TOTAL_TURNS;

/** The meter's reading: the last of the history. */
export const momentumOf = (state: Pick<GameState, "momentumHistory">): number =>
  state.momentumHistory[state.momentumHistory.length - 1];

/** The last turn's change in the reading, or null before the first reply. */
export function lastDeltaOf(momentumHistory: number[]): number | null {
  return momentumHistory.length >= 2
    ? momentumHistory[momentumHistory.length - 1] - momentumHistory[momentumHistory.length - 2]
    : null;
}
