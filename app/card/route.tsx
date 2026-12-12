import { ImageResponse } from "next/og";
import type { NextRequest } from "next/server";
import { ShareCard, CARD_SIZE, loadOgFonts } from "@/lib/ogCard";
import { cardLabels, parseCardParams } from "@/lib/shareCard";
import { takeCardImageToken, CARD_IMAGE_IP_LIMIT } from "@/lib/rateLimit";

/**
 * GET /card?s=74&st=hardball&d=hard&sc=salary&m=52,58,61,55,63,74&cb=1&g=1
 * A 1080×1350 PNG result card. Every value is an id, an integer or a flag (lib/shareCard.ts);
 * labels are resolved here, so no free text can be rendered. Node runtime, like the OG routes.
 * Dynamic because of the query string; the static OG and icon routes are unaffected.
 */
export const dynamic = "force-dynamic";

function clientIp(request: NextRequest): string {
  return (
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("x-real-ip") ||
    "unknown"
  );
}

function plain(status: number, body: string, extra: Record<string, string> = {}): Response {
  return new Response(body, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", ...extra },
  });
}

export async function GET(request: NextRequest) {
  const parsed = parseCardParams(request.nextUrl.searchParams);
  if (!parsed.ok) return plain(400, "Invalid card parameters.");

  // Counted only once the parameters are valid; invalid requests are cheap 400s.
  if (!takeCardImageToken(clientIp(request))) {
    return plain(429, `Card limit reached (${CARD_IMAGE_IP_LIMIT} per hour). Try again later.`, { "Retry-After": "3600" });
  }

  const { data } = parsed;
  const labels = cardLabels(data);
  return new ImageResponse(
    (
      <ShareCard
        score={data.score}
        strategyLabel={labels.strategy}
        difficultyLabel={labels.difficulty}
        scenarioLabel={labels.scenario}
        momentum={data.momentum}
        curveball={data.curveball}
        readStrategy={data.readStrategy}
      />
    ),
    {
      ...CARD_SIZE,
      fonts: await loadOgFonts(),
      headers: { "Cache-Control": "public, max-age=86400, immutable" },
    }
  );
}
