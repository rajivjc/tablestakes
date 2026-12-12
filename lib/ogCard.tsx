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
/** Same colour bands as components/ScoreDial.tsx. */
export function dialColor(score: number): string {
  return score < 35 ? "#c44b4b" : score < 55 ? ACCENT : score < 75 ? "#4b9c6b" : "#3dd68c";
}

/**
 * Half-circle score dial, same geometry as components/ScoreDial.tsx (viewBox 120x70, r=50),
 * scaled to `width`. The OG card uses width 360.
 */
export function Dial({ score, width }: { score: number; width: number }) {
  const circumference = Math.PI * 50;
  const filled = (Math.max(0, Math.min(100, score)) / 100) * circumference;
  const color = dialColor(score);
  const height = Math.round((width * 7) / 12);
  return (
    <div style={{ display: "flex", position: "relative", width, height }}>
      <svg width={String(width)} height={String(height)} viewBox="0 0 120 70">
        <path d="M 10 60 A 50 50 0 0 1 110 60" fill="none" stroke={TRACK} strokeWidth="8" strokeLinecap="round" />
        <path
          d="M 10 60 A 50 50 0 0 1 110 60"
          fill="none"
          stroke={color}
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
          top: Math.round((width * 72) / 360),
          display: "flex",
          justifyContent: "center",
          fontFamily: "Instrument Serif",
          fontSize: Math.round((width * 96) / 360),
          color,
          lineHeight: 1,
        }}
      >
        {String(score)}
      </div>
    </div>
  );
}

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
        <Dial score={74} width={360} />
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

// ── Share card (/card) ──

export const CARD_SIZE = { width: 1080, height: 1350 };
export const CARD_SITE = "tablestakes-sage.vercel.app";

/** Six momentum values as a dotted sparkline on a fixed 0–100 scale, with a dashed 50 line. */
export function MomentumSpark({ values, width, height }: { values: number[]; width: number; height: number }) {
  const pad = 14;
  const step = values.length > 1 ? (width - pad * 2) / (values.length - 1) : 0;
  const pts = values.map((v, i) => {
    const x = pad + i * step;
    const y = pad + (1 - Math.max(0, Math.min(100, v)) / 100) * (height - pad * 2);
    return [Math.round(x * 10) / 10, Math.round(y * 10) / 10];
  });
  const mid = pad + 0.5 * (height - pad * 2);
  return (
    <svg width={String(width)} height={String(height)} viewBox={`0 0 ${width} ${height}`}>
      <line x1={pad} y1={mid} x2={width - pad} y2={mid} stroke="#3a3a44" strokeWidth="2" strokeDasharray="6 8" />
      <polyline points={pts.map((p) => p.join(",")).join(" ")} fill="none" stroke={ACCENT} strokeWidth="3" strokeOpacity="0.5" />
      {pts.map(([x, y], i) => (
        <circle key={i} cx={x} cy={y} r="11" fill={ACCENT} />
      ))}
    </svg>
  );
}

function Badge({ children, color }: { children: string; color: string }) {
  return (
    <div
      style={{
        display: "flex",
        fontFamily: "JetBrains Mono",
        fontSize: 24,
        letterSpacing: 3,
        color,
        border: `2px solid ${color}`,
        borderRadius: 10,
        padding: "10px 18px",
        marginRight: 16,
      }}
    >
      {children}
    </div>
  );
}

export interface ShareCardProps {
  score: number;
  /** Resolved server-side from ids; never user text */
  strategyLabel: string;
  difficultyLabel: string;
  scenarioLabel: string;
  momentum: number[];
  curveball: boolean;
  readStrategy?: boolean;
}

/** 1080×1350 result card. Every string here is a fixed label or a number. */
export function ShareCard(p: ShareCardProps) {
  return (
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        backgroundColor: BG,
        padding: "88px 96px 72px",
        fontFamily: "DM Sans",
      }}
    >
      <div style={{ fontFamily: "Instrument Serif", fontStyle: "italic", fontSize: 88, color: ACCENT, lineHeight: 1 }}>
        TableStakes
      </div>
      <div
        style={{
          fontFamily: "JetBrains Mono",
          fontSize: 26,
          letterSpacing: 4,
          color: MUTED,
          marginTop: 36,
        }}
      >
        {p.scenarioLabel.toUpperCase()}
      </div>

      <div style={{ display: "flex", marginTop: 72 }}>
        <Dial score={p.score} width={720} />
      </div>

      <div style={{ fontSize: 48, color: TEXT, marginTop: 40 }}>
        {`vs ${p.strategyLabel} · ${p.difficultyLabel}`}
      </div>

      <div style={{ display: "flex", marginTop: 32, minHeight: 56 }}>
        {p.curveball ? <Badge color="#c44b4b">CURVEBALL</Badge> : null}
        {p.readStrategy ? <Badge color={ACCENT}>READ THEIR STRATEGY</Badge> : null}
      </div>

      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", marginTop: 48 }}>
        <div style={{ fontFamily: "JetBrains Mono", fontSize: 22, letterSpacing: 4, color: MUTED, marginBottom: 12 }}>
          MOMENTUM
        </div>
        <MomentumSpark values={p.momentum} width={720} height={180} />
      </div>

      <div style={{ flexGrow: 1, display: "flex" }} />
      <div style={{ fontFamily: "JetBrains Mono", fontSize: 26, letterSpacing: 2, color: MUTED }}>{CARD_SITE}</div>
    </div>
  );
}
