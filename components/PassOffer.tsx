"use client";

import { useEffect, useRef, useState } from "react";
import { track } from "@/lib/analytics";

/**
 * Interest test for a paid Week Pass. Nothing is sold: pressing the button explains that,
 * and the only record is two anonymous daily totals (offer seen, button pressed).
 * Change the price here; the copy reads it.
 */
export const PASS_PRICE_USD = 15;

export default function PassOffer() {
  const ref = useRef<HTMLElement>(null);
  const viewed = useRef(false);
  const [pressed, setPressed] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (viewed.current || !entries.some((entry) => entry.isIntersecting)) return;
        viewed.current = true;
        track("pass_offer_viewed", {});
        observer.disconnect();
      },
      { threshold: 0.5 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const press = () => {
    if (pressed) return;
    setPressed(true);
    track("pass_offer_clicked", {});
  };

  return (
    <section
      ref={ref}
      data-testid="pass-offer"
      aria-labelledby="pass-offer-heading"
      className="bg-surface-raised border border-subtle rounded-lg p-4 space-y-3"
    >
      <p className="text-xs font-mono text-accent tracking-wider uppercase">Week Pass</p>
      <h2 id="pass-offer-heading" className="font-display text-2xl text-gray-100 leading-tight">
        A real negotiation coming up?
      </h2>
      <ul className="text-sm text-gray-300 leading-relaxed space-y-1">
        <li>Seven days of unlimited games.</li>
        <li>Brief the opponent on your actual counterpart and numbers.</li>
        <li>A longer debrief that ends with a plan for the real conversation.</li>
      </ul>
      {pressed ? (
        <p role="status" data-testid="pass-offer-note" className="text-sm text-gray-200 leading-relaxed">
          Not available yet. We are counting how many people press this before deciding to build
          it. Nothing was charged, and nothing about you was stored.
        </p>
      ) : (
        <>
          <button
            type="button"
            onClick={press}
            data-testid="pass-offer-button"
            className="w-full min-h-[44px] rounded-lg border border-accent/50 text-sm text-accent hover:bg-accent/10 transition-colors"
          >
            Get the pass: ${PASS_PRICE_USD}
          </button>
          <p className="text-[11px] font-mono text-muted">One payment. No subscription.</p>
        </>
      )}
    </section>
  );
}
