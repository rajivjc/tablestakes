"use client";

import ChatBubble from "@/components/ChatBubble";
import type { Curveball } from "@/lib/curveballs";

interface ChatTranscriptProps {
  /** A client pack's opening line (the client spoke first), shown before the first turn; else null. */
  opening: string | null;
  /** The turns: user and the other side alternating, from the user's first message. */
  messages: readonly { role: "user" | "assistant"; content: string }[];
  isClient: boolean;
  /** The other side's role on its bubbles (display only). */
  counterpartRole: string;
  /** A curveball that has landed, and its turn: a divider after that turn's reply. */
  curveball: Curveball | null;
  curveballTurn: number | null;
}

/**
 * The negotiation chat's bubbles: a pack's opening (if any), then each turn, with the curveball
 * divider after the reply it landed in. Returns siblings (a fragment), so the chat column's
 * direct children stay the disclosure, the pinned brief and one block per bubble.
 */
export default function ChatTranscript({ opening, messages, isClient, counterpartRole, curveball, curveballTurn }: ChatTranscriptProps) {
  const otherLabel = isClient ? "Client" : "Opponent";
  return (
    <>
      {opening !== null && (
        <div data-testid="opening-line">
          <ChatBubble role="assistant" content={opening} turnLabel={otherLabel} counterpartRole={counterpartRole} />
        </div>
      )}
      {messages.map((msg, i) => (
        <div key={i}>
          <ChatBubble
            role={msg.role}
            content={msg.content}
            turnLabel={msg.role === "user" ? `You · Turn ${Math.floor(i / 2) + 1}` : otherLabel}
            counterpartRole={counterpartRole}
          />
          {msg.role === "assistant" && curveball && curveballTurn === Math.floor(i / 2) + 1 && (
            <div role="note" data-testid="curveball-row" className="my-4 flex items-center gap-3">
              <span aria-hidden="true" className="flex-1 h-px bg-red-400/40" />
              <div className="text-center">
                <p className="text-[10px] font-mono text-red-400 tracking-widest uppercase">New information</p>
                <p className="text-xs text-gray-200">{curveball.label}</p>
              </div>
              <span aria-hidden="true" className="flex-1 h-px bg-red-400/40" />
            </div>
          )}
        </div>
      ))}
    </>
  );
}
