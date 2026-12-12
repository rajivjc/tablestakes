"use client";

import { weakestSkill, type ClientSkillProfile, type SkillProfile, type SkillSource } from "@/lib/skills";

/**
 * Personal (default): four skill axes from lib/skills.ts skillProfile, as before.
 * Client conversations: six competency axes from clientSkillProfile.
 */
type SkillRadarProps = { mode?: "personal"; profile: SkillProfile } | { mode: "client"; profile: ClientSkillProfile };

interface Axis {
  key: string;
  label: string;
  score: number | null;
  n: number;
  source: SkillSource | null;
}

type Anchor = "start" | "middle" | "end";

// Geometry (viewBox units). Personal: four axes clockwise from the top in Personal drill order,
// anchoring (up), countering (right), walking away (down), reframing (left). Client: six axes
// clockwise from the top in rubric order, discovery (up) to closing (upper left), on a wider
// box so the side labels fit.
const HEIGHT = 280;
const CY = 140;
const R = 84;
const GRID = [25, 50, 75, 100];
const S = Math.sqrt(3) / 2;

interface Geometry {
  width: number;
  cx: number;
  directions: [number, number][];
  /** Label and score placement just outside the end of each spoke. */
  labels: { x: number; labelY: number; scoreY: number; anchor: Anchor }[];
}

const PERSONAL: Geometry = (() => {
  const width = 340;
  const cx = width / 2;
  return {
    width,
    cx,
    directions: [
      [0, -1],
      [1, 0],
      [0, 1],
      [-1, 0],
    ],
    labels: [
      { x: cx, labelY: CY - R - 26, scoreY: CY - R - 11, anchor: "middle" },
      { x: cx + R + 10, labelY: CY - 4, scoreY: CY + 12, anchor: "start" },
      { x: cx, labelY: CY + R + 20, scoreY: CY + R + 35, anchor: "middle" },
      { x: cx - R - 10, labelY: CY - 4, scoreY: CY + 12, anchor: "end" },
    ],
  };
})();

const CLIENT: Geometry = (() => {
  const width = 400;
  const cx = width / 2;
  const side = R * S + 10;
  const upper = CY - R / 2;
  const lower = CY + R / 2;
  return {
    width,
    cx,
    directions: [
      [0, -1],
      [S, -0.5],
      [S, 0.5],
      [0, 1],
      [-S, 0.5],
      [-S, -0.5],
    ],
    labels: [
      { x: cx, labelY: CY - R - 26, scoreY: CY - R - 11, anchor: "middle" },
      { x: cx + side, labelY: upper - 8, scoreY: upper + 8, anchor: "start" },
      { x: cx + side, labelY: lower, scoreY: lower + 16, anchor: "start" },
      { x: cx, labelY: CY + R + 20, scoreY: CY + R + 35, anchor: "middle" },
      { x: cx - side, labelY: lower, scoreY: lower + 16, anchor: "end" },
      { x: cx - side, labelY: upper - 8, scoreY: upper + 8, anchor: "end" },
    ],
  };
})();

function scoreText(axis: Axis): string {
  return axis.score === null ? "no data" : String(axis.score);
}

export default function SkillRadar(props: SkillRadarProps) {
  const client = props.mode === "client";
  const g = client ? CLIENT : PERSONAL;
  const profile: Axis[] = client
    ? props.profile.map((a) => ({ key: a.id, label: a.label, score: a.score, n: a.n, source: a.source }))
    : (props.profile as SkillProfile).map((a) => ({ key: a.type, label: a.label, score: a.score, n: a.n, source: a.source }));
  if (profile.length !== g.directions.length || profile.every((axis) => axis.score === null)) return null;

  const point = (index: number, value: number): [number, number] => {
    const [dx, dy] = g.directions[index % g.directions.length];
    const r = (R * Math.max(0, Math.min(100, value))) / 100;
    return [g.cx + dx * r, CY + dy * r];
  };
  const debriefSource = client ? "scorecard ratings" : "debrief mentions";

  const weakest = weakestSkill(profile);
  const summary =
    "Skill radar. " +
    profile.map((axis) => `${axis.label} ${scoreText(axis)}`).join(", ") +
    "." +
    (weakest ? ` Weakest: ${weakest.label.toLowerCase()} (${weakest.score}).` : "");
  const polygon = profile.map((axis, i) => point(i, axis.score ?? 0).join(",")).join(" ");

  return (
    <div className="bg-surface-raised border border-subtle rounded-lg p-4" data-testid="skill-radar" data-axes={profile.length}>
      <h3 className="text-xs font-mono text-muted tracking-wider uppercase mb-2">Skill Radar</h3>
      <svg
        viewBox={`0 0 ${g.width} ${HEIGHT}`}
        className="w-full max-w-[360px] mx-auto block"
        preserveAspectRatio="xMidYMid meet"
        role="img"
        aria-label={summary}
      >
        {/* Gridlines at 25 / 50 / 75 / 100 */}
        {GRID.map((gridValue) => (
          <polygon
            key={gridValue}
            points={g.directions.map((_, i) => point(i, gridValue).join(",")).join(" ")}
            fill="none"
            className="stroke-subtle"
            strokeWidth={1}
          />
        ))}

        {/* Spokes: dashed where the axis has no data */}
        {profile.map((axis, i) => {
          const [x, y] = point(i, 100);
          return (
            <line
              key={axis.key}
              x1={g.cx}
              y1={CY}
              x2={x}
              y2={y}
              className="stroke-subtle"
              strokeWidth={1}
              strokeDasharray={axis.score === null ? "3 4" : undefined}
            />
          );
        })}

        {/* Score polygon; a null axis sits at the centre */}
        <polygon points={polygon} className="fill-accent/15 stroke-accent" strokeWidth={1.5} strokeLinejoin="round" />
        {profile.map((axis, i) => {
          if (axis.score === null) return null;
          const [x, y] = point(i, axis.score);
          return <circle key={axis.key} cx={x} cy={y} r={3} className="fill-accent" />;
        })}

        {/* Labels */}
        {profile.map((axis, i) => {
          const { x, labelY, scoreY, anchor } = g.labels[i];
          return (
            <g key={axis.key} aria-hidden="true">
              <text
                x={x}
                y={labelY}
                textAnchor={anchor}
                className="fill-gray-300 font-mono"
                fontSize={11}
                letterSpacing={1}
              >
                {axis.label.toUpperCase()}
              </text>
              <text
                x={x}
                y={scoreY}
                textAnchor={anchor}
                className={axis.score === null ? "fill-muted font-mono" : "fill-gray-100 font-mono"}
                fontSize={axis.score === null ? 11 : 13}
              >
                {scoreText(axis)}
              </text>
            </g>
          );
        })}
      </svg>

      {weakest && (
        <p className="text-xs text-muted text-center mt-1" data-testid="skill-radar-caption">
          Weakest: {weakest.label.toLowerCase()} ({weakest.score})
        </p>
      )}

      <table className="sr-only">
        <caption>{client ? "Competency scores, 0 to 100" : "Skill scores, 0 to 100"}</caption>
        <thead>
          <tr>
            <th scope="col">{client ? "Competency" : "Skill"}</th>
            <th scope="col">Score</th>
            <th scope="col">Based on</th>
          </tr>
        </thead>
        <tbody>
          {profile.map((axis) => (
            <tr key={axis.key}>
              <th scope="row">{axis.label}</th>
              <td>{scoreText(axis)}</td>
              <td>
                {axis.source === null
                  ? "no evidence"
                  : `${axis.n} ${axis.source === "both" ? `drill results and ${debriefSource}` : axis.source === "drills" ? "drill results" : debriefSource}`}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
