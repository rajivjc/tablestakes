"use client";

import { weakestSkill, type SkillAxis, type SkillProfile } from "@/lib/skills";

interface SkillRadarProps {
  profile: SkillProfile;
}

// Geometry (viewBox units). Axes run clockwise from the top in DRILL_TYPES order:
// anchoring (up), countering (right), walking away (down), reframing (left).
const WIDTH = 340;
const HEIGHT = 280;
const CX = WIDTH / 2;
const CY = 140;
const R = 84;
const DIRECTIONS: [number, number][] = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
];
const GRID = [25, 50, 75, 100];

function point(index: number, value: number): [number, number] {
  const [dx, dy] = DIRECTIONS[index % 4];
  const r = (R * Math.max(0, Math.min(100, value))) / 100;
  return [CX + dx * r, CY + dy * r];
}

function scoreText(axis: SkillAxis): string {
  return axis.score === null ? "no data" : String(axis.score);
}

/** Label and score placement just outside the end of each spoke. */
function labelLayout(index: number): {
  x: number;
  labelY: number;
  scoreY: number;
  anchor: "start" | "middle" | "end";
} {
  switch (index) {
    case 0:
      return { x: CX, labelY: CY - R - 26, scoreY: CY - R - 11, anchor: "middle" };
    case 1:
      return { x: CX + R + 10, labelY: CY - 4, scoreY: CY + 12, anchor: "start" };
    case 2:
      return { x: CX, labelY: CY + R + 20, scoreY: CY + R + 35, anchor: "middle" };
    default:
      return { x: CX - R - 10, labelY: CY - 4, scoreY: CY + 12, anchor: "end" };
  }
}

export default function SkillRadar({ profile }: SkillRadarProps) {
  if (profile.length !== 4 || profile.every((axis) => axis.score === null)) return null;

  const weakest = weakestSkill(profile);
  const summary =
    "Skill radar. " +
    profile.map((axis) => `${axis.label} ${scoreText(axis)}`).join(", ") +
    "." +
    (weakest ? ` Weakest: ${weakest.label.toLowerCase()} (${weakest.score}).` : "");
  const polygon = profile.map((axis, i) => point(i, axis.score ?? 0).join(",")).join(" ");

  return (
    <div className="bg-surface-raised border border-subtle rounded-lg p-4" data-testid="skill-radar">
      <h3 className="text-xs font-mono text-muted tracking-wider uppercase mb-2">Skill Radar</h3>
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        className="w-full max-w-[360px] mx-auto block"
        preserveAspectRatio="xMidYMid meet"
        role="img"
        aria-label={summary}
      >
        {/* Gridlines at 25 / 50 / 75 / 100 */}
        {GRID.map((g) => (
          <polygon
            key={g}
            points={[0, 1, 2, 3].map((i) => point(i, g).join(",")).join(" ")}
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
              key={axis.type}
              x1={CX}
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
          return <circle key={axis.type} cx={x} cy={y} r={3} className="fill-accent" />;
        })}

        {/* Labels */}
        {profile.map((axis, i) => {
          const { x, labelY, scoreY, anchor } = labelLayout(i);
          return (
            <g key={axis.type} aria-hidden="true">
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
        <caption>Skill scores, 0 to 100</caption>
        <thead>
          <tr>
            <th scope="col">Skill</th>
            <th scope="col">Score</th>
            <th scope="col">Based on</th>
          </tr>
        </thead>
        <tbody>
          {profile.map((axis) => (
            <tr key={axis.type}>
              <th scope="row">{axis.label}</th>
              <td>{scoreText(axis)}</td>
              <td>
                {axis.source === null
                  ? "no evidence"
                  : `${axis.n} ${axis.source === "both" ? "drill results and debrief mentions" : axis.source === "drills" ? "drill results" : "debrief mentions"}`}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
