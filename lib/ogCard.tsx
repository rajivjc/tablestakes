/**
 * Shared social card for /opengraph-image and /twitter-image, plus the font loader used by
 * the icon routes. Server-only: reads bundled font files (lib/og-fonts, SIL OFL 1.1) from disk
 * at build time. These routes have no dynamic input, so Next prerenders them.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";

export const OG_SIZE = { width: 1200, height: 630 };
export const OG_ALT = "TableStakes — Negotiation Simulator";

const BG = "#0a0a0c";
const ACCENT = "#d4a843";
const MUTED = "#6b6b78";
const TEXT = "#e0e0e6";
const TRACK = "#1e1e24";
// ScoreDial's colour for a score of 74 (55–74 band)
const DIAL_COLOR = "#4b9c6b";

type OgFont = {
  name: string;
  data: Buffer;
  weight: 400 | 500;
  style: "normal" | "italic";
};

function fontFile(file: string): Promise<Buffer> {
  return readFile(join(process.cwd(), "lib", "og-fonts", file));
}

export async function loadOgFonts(): Promise<OgFont[]> {
  const [serifItalic, serif, sans, mono] = await Promise.all([
    fontFile("InstrumentSerif-Italic.ttf"),
    fontFile("InstrumentSerif-Regular.ttf"),
    fontFile("DMSans-Regular.ttf"),
    fontFile("JetBrainsMono-Medium.ttf"),
  ]);
  return [
    { name: "Instrument Serif", data: serifItalic, weight: 400, style: "italic" },
    { name: "Instrument Serif", data: serif, weight: 400, style: "normal" },
    { name: "DM Sans", data: sans, weight: 400, style: "normal" },
    { name: "JetBrains Mono", data: mono, weight: 500, style: "normal" },
  ];
}

export async function loadIconFont(): Promise<OgFont[]> {
  return [
    { name: "Instrument Serif", data: await fontFile("InstrumentSerif-Italic.ttf"), weight: 400, style: "italic" },
  ];
}

/**
 * Italic gold "T" on the surface colour, sized to the square icon. `glyph` is the glyph size as
 * a share of the icon: 0.9 for ordinary icons, smaller for maskable icons, whose outer edge the
 * OS may crop (the safe zone is the central 80% circle).
 */
export function IconMark({ size, glyph = 0.9 }: { size: number; glyph?: number }) {
  return (
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: BG,
        color: ACCENT,
        fontFamily: "Instrument Serif",
        fontStyle: "italic",
        fontSize: Math.round(size * glyph),
        lineHeight: 1,
        // Optical centring: the italic T sits a little high and right
        paddingTop: Math.round(size * glyph * 0.09),
        paddingRight: Math.round(size * glyph * 0.045),
      }}
    >
      T
    </div>
  );
}

const MOMENTUM = [50, 46, 58, 63, 61, 74];

export function OgCard() {
  // Half-circle dial, same geometry as components/ScoreDial.tsx (viewBox 120x70, r=50)
  const circumference = Math.PI * 50;
  const filled = (74 / 100) * circumference;

  return (
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        backgroundColor: BG,
        padding: "0 96px",
        fontFamily: "DM Sans",
      }}
    >
      {/* Left: wordmark, line, momentum */}
      <div style={{ display: "flex", flexDirection: "column", maxWidth: 600 }}>
        <div
          style={{
            fontFamily: "Instrument Serif",
            fontStyle: "italic",
            fontSize: 112,
            color: ACCENT,
            lineHeight: 1,
          }}
        >
          TableStakes
        </div>
        <div style={{ fontSize: 34, color: TEXT, lineHeight: 1.35, marginTop: 28 }}>
          Six moves against a hidden strategy. Then your score.
        </div>
        <div style={{ display: "flex", flexDirection: "column", marginTop: 56 }}>
          <div
            style={{
              fontFamily: "JetBrains Mono",
              fontSize: 16,
              letterSpacing: 3,
              color: MUTED,
              marginBottom: 16,
            }}
          >
            MOMENTUM
          </div>
          <div style={{ display: "flex", alignItems: "center" }}>
            {MOMENTUM.map((m, i) => (
              <div
                key={i}
                style={{
                  width: 22,
                  height: 22,
                  borderRadius: 11,
                  marginRight: 22,
                  backgroundColor: m >= 55 ? ACCENT : "#3a3a44",
                  opacity: m >= 55 ? 0.45 + ((m - 55) / 20) * 0.55 : 1,
                }}
              />
            ))}
          </div>
        </div>
      </div>

      {/* Right: example score dial */}
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center" }}>
        <div style={{ display: "flex", position: "relative", width: 360, height: 210 }}>
          <svg width="360" height="210" viewBox="0 0 120 70">
            <path d="M 10 60 A 50 50 0 0 1 110 60" fill="none" stroke={TRACK} strokeWidth="8" strokeLinecap="round" />
            <path
              d="M 10 60 A 50 50 0 0 1 110 60"
              fill="none"
              stroke={DIAL_COLOR}
              strokeWidth="8"
              strokeLinecap="round"
              strokeDasharray={`${filled} ${circumference}`}
            />
          </svg>
          <div
            style={{
              position: "absolute",
              left: 0,
              right: 0,
              top: 72,
              display: "flex",
              justifyContent: "center",
              fontFamily: "Instrument Serif",
              fontSize: 96,
              color: DIAL_COLOR,
              lineHeight: 1,
            }}
          >
            74
          </div>
        </div>
        <div
          style={{
            fontFamily: "JetBrains Mono",
            fontSize: 16,
            letterSpacing: 3,
            color: MUTED,
            marginTop: 20,
          }}
        >
          EXAMPLE
        </div>
      </div>
    </div>
  );
}
