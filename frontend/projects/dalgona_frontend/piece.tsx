/* File: frontend/projects/dalgona_frontend/piece.tsx */
"use client";

import { useId, useMemo } from "react";
import { Points } from "./stages";
import styles from "./dalgona.module.css";

export const toPath = (points: Points) => `M${points.map(([x, y]) => `${x} ${y}`).join("L")}Z`;

// 설탕이 굳을 때 생기는 기포 자리. 도형마다 같은 자리에 나오도록 좌표에서 만든다.
function bubblesOf(points: Points): [number, number, number][] {
  let seed = Math.round(points.reduce((sum, [x, y]) => sum + x * 7 + y * 13, 0) * 100) | 0;
  const next = () => {
    seed = (Math.imul(seed, 1103515245) + 12345) | 0;
    return ((seed >>> 8) & 0xffff) / 0x10000;
  };
  const out: [number, number, number][] = [];
  for (let i = 0; i < 9; i += 1) out.push([(next() - 0.5) * 9, (next() - 0.5) * 9, 0.12 + next() * 0.28]);
  return out;
}

/* 틀로 찍어 잘라 낸 달고나 조각 */
export function Piece({ points }: { points: Points }) {
  const id = useId();
  const d = toPath(points);
  const bubbles = useMemo(() => bubblesOf(points), [points]);
  return (
    <svg className={styles.cookie} viewBox="-8 -8 16 16" aria-hidden="true">
      <defs>
        <radialGradient id={`${id}g`} cx="38%" cy="32%" r="78%">
          <stop offset="0" stopColor="#f6c76f" />
          <stop offset="0.55" stopColor="#dfa040" />
          <stop offset="1" stopColor="#b26e1b" />
        </radialGradient>
        <clipPath id={`${id}c`}>
          <path d={d} />
        </clipPath>
      </defs>
      <path className={styles.pieceShadow} d={d} />
      <path className={styles.piece} d={d} fill={`url(#${id}g)`} />
      <g clipPath={`url(#${id}c)`}>
        <ellipse className={styles.gloss} cx="-1.8" cy="-2.4" rx="3.4" ry="1.5" transform="rotate(-18)" />
        {bubbles.map((b, i) => (
          <circle key={i} className={styles.bubble} cx={b[0]} cy={b[1]} r={b[2]} />
        ))}
      </g>
      <path className={styles.pieceEdge} d={d} />
    </svg>
  );
}
