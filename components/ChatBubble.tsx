"use client";

import { monogram } from "@/lib/momentum";

interface ChatBubbleProps {
  role: "user" | "assistant";
  content: string;
  turnLabel?: string;
  /** The other side's role (e.g. "Engineering manager", or a client's name and role): shown with a monogram circle. */
  counterpartRole?: string;
}

export default function ChatBubble({ role, content, turnLabel, counterpartRole }: ChatBubbleProps) {
  const isUser = role === "user";
  const label = !isUser && counterpartRole ? counterpartRole : turnLabel;

  return (
    <div
      data-testid={isUser ? "bubble-user" : "bubble-assistant"}
      className={`message-enter flex flex-col ${isUser ? "items-end" : "items-start"} mb-3`}
    >
      {label && (
        <span className="flex items-center gap-1.5 text-[10px] font-mono text-muted mb-1 px-1 tracking-wider uppercase">
          {!isUser && counterpartRole && (
            <span
              aria-hidden="true"
              data-testid="monogram"
              className="w-5 h-5 rounded-full border border-subtle bg-surface-overlay flex items-center justify-center text-[9px] text-gray-300 tracking-normal"
            >
              {monogram(counterpartRole)}
            </span>
          )}
          {label}
        </span>
      )}
      <div
        className={`max-w-[85%] px-4 py-3 rounded-2xl text-sm leading-relaxed font-body ${
          isUser
            ? "bg-accent/20 text-gray-100 rounded-br-md border border-accent/40"
            : "bg-surface-overlay text-gray-200 rounded-bl-md border border-subtle/40"
        }`}
      >
        {content}
      </div>
    </div>
  );
}

export function TypingIndicator({ label }: { label?: string }) {
  return (
    <div data-testid="typing" className="message-enter flex items-center gap-2 mb-3">
      <div className="bg-surface-overlay border border-subtle/40 rounded-2xl rounded-bl-md px-4 py-3 flex gap-1.5">
        <span className="typing-dot w-1.5 h-1.5 rounded-full bg-muted" />
        <span className="typing-dot w-1.5 h-1.5 rounded-full bg-muted" />
        <span className="typing-dot w-1.5 h-1.5 rounded-full bg-muted" />
      </div>
      {label && <span className="text-[11px] font-mono text-muted">{label}</span>}
    </div>
  );
}
