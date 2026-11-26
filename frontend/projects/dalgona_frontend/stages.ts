/* File: frontend/projects/dalgona_frontend/stages.ts */
// 달고나 스테이지: 틀 도형과 보기 네 개.
// 좌표는 달고나 중심이 (0, 0)이고 y가 아래로 커지는 SVG 좌표다. 모든 틀은 반지름 5가 되게 맞춘다.
// 보기마다 틀을 어떻게 옮겨야 그 자리에 가는지(rotate, flip)를 함께 둔다.
// 변환 순서는 뒤집기(x → -x) 다음 회전이고, 포개기 애니메이션의 CSS transform과 같다.

export type Points = [number, number][];

export interface StageOption {
  id: string;
  points: Points;
  rotate: number;
  flip: boolean;
  note: string;
  correct: boolean;
}

export interface Stage {
  name: string;
  lesson: string;
  mold: Points;
  options: StageOption[];
}

interface Variant {
  shape: Points;
  note: string;
  rotate?: number;
  flip?: boolean;
  scale?: number;
  stretchX?: number;
  stretchY?: number;
  correct?: boolean;
}

const RADIUS = 5;
const rad = (deg: number) => (deg * Math.PI) / 180;

function recenter(points: Points): Points {
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
  const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  return points.map(([x, y]) => [x - cx, y - cy]);
}

// 가장 먼 꼭짓점이 반지름 5에 오도록 맞춘다. 모양이 달라도 비슷한 크기로 보이게 하기 위해서다.
function fit(points: Points): Points {
  const centered = recenter(points);
  const r = Math.max(...centered.map(([x, y]) => Math.hypot(x, y)));
  return centered.map(([x, y]) => [(x * RADIUS) / r, (y * RADIUS) / r]);
}

function arc(cx: number, cy: number, rx: number, ry: number, start: number, end: number, steps: number): Points {
  const points: Points = [];
  for (let i = 0; i <= steps; i += 1) {
    const angle = rad(start + ((end - start) * i) / steps);
    points.push([cx + rx * Math.cos(angle), cy + ry * Math.sin(angle)]);
  }
  return points;
}

const circle = (): Points => fit(arc(0, 0, 1, 1, 0, 360, 48).slice(0, -1));

const triangle = (apex = -1.2): Points => fit([[-4.8, 3.2], [4.8, 3.2], [apex, -4.4]]);

const square = (): Points => fit([[-1, -1], [1, -1], [1, 1], [-1, 1]]);


function heart(): Points {
  const points: Points = [];
  for (let i = 0; i < 48; i += 1) {
    const t = (2 * Math.PI * i) / 48;
    const x = 16 * Math.sin(t) ** 3;
    const y = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t);
    points.push([x, -y]);
  }
  return fit(points);
}

function star(tips = 5, inner = 2.3): Points {
  const points: Points = [];
  for (let i = 0; i < tips * 2; i += 1) {
    const radius = i % 2 === 0 ? 5.4 : inner;
    const angle = rad(-90 + (180 * i) / tips);
    points.push([radius * Math.cos(angle), radius * Math.sin(angle)]);
  }
  return fit(points);
}

// 큰 원에서 오른쪽으로 옮긴 작은 원을 파낸 초승달
function moon(shift = 2.2): Points {
  const outerR = 5;
  const innerR = 4;
  const x = (outerR ** 2 - innerR ** 2 + shift ** 2) / (2 * shift);
  const y = Math.sqrt(outerR ** 2 - x ** 2);
  const outer = (Math.atan2(y, x) * 180) / Math.PI;
  const inner = (Math.atan2(y, x - shift) * 180) / Math.PI;
  return fit([
    ...arc(0, 0, outerR, outerR, outer, 360 - outer, 32),
    ...arc(shift, 0, innerR, innerR, 360 - inner, inner, 24).slice(1, -1),
  ]);
}

function tree(tiers = 3): Points {
  const top = -5;
  const height = 7.8 / tiers;
  const right: Points = [[0, top]];
  for (let tier = 1; tier <= tiers; tier += 1) {
    const width = (4.6 * tier) / tiers;
    const y = top + height * tier;
    right.push([width, y]);
    if (tier < tiers) right.push([width * 0.5, y]);
  }
  right.push([0.8, top + 7.8], [0.8, top + 9.6]);
  const left = right.slice(1).reverse().map(([x, y]): [number, number] => [-x, y]);
  return fit([...right, ...left]);
}

const fish = (tail = 2.2): Points =>
  fit([...arc(-1, 0, 3.8, 2.5, -155, 155, 32), [-6.4, tail], [-5.6, 0], [-6.4, -tail]]);

function umbrella(hook = true, dome = 4.2): Points {
  const canopy = arc(0, -0.6, 5.2, dome, 180, 360, 24);
  const scallops: Points = [];
  for (const center of [3.47, 0, -3.47]) {
    scallops.push(...arc(center, -0.6, 1.735, 0.7, 360, 180, 8).slice(1));
  }
  const handle: Points = hook
    ? [
        [0.3, -1.2],
        [0.3, 3.4],
        ...arc(-0.8, 3.4, 1.1, 1.1, 0, 180, 12).slice(1),
        ...arc(-0.8, 3.4, 0.5, 0.5, 180, 0, 8).slice(1),
        [-0.3, -1.2],
      ]
    : [[0.3, -1.2], [0.3, 4.5], [-0.3, 4.5], [-0.3, -1.2]];
  // 가운데 물결 조각의 바닥에서 손잡이를 내린다
  const middle = Math.floor(scallops.length / 2);
  return fit([...canopy, ...scallops.slice(0, middle), ...handle, ...scallops.slice(middle + 1)]);
}

const lightning = (kink = 1.4): Points =>
  fit([[1.6, -5.2], [-3.2, 0.8], [-0.3, 0.8], [-2, 5.2], [3.4, -1.2], [kink - 0.6, -1.2], [3.2, -5.2]]);

export function transform(points: Points, rotate: number, flip: boolean): Points {
  const cos = Math.cos(rad(rotate));
  const sin = Math.sin(rad(rotate));
  return points.map(([px, y]) => {
    const x = flip ? -px : px;
    return [x * cos - y * sin, x * sin + y * cos];
  });
}

export const starPiece = (): Points => star();
// 틀을 올려놓는 큰 동그란 달고나
export const discPiece = (): Points => arc(0, 0, 7.4, 7.4, 0, 360, 64).slice(0, -1);

const BIGGER = "틀보다 훨씬 커요";
const SMALLER = "틀보다 훨씬 작아요";
const STRETCHED = "옆으로 늘어났어요";
const STRETCHED_Y = "위아래로 늘어났어요";
const OTHER = "아예 다른 모양이에요";
const FITS = "딱 포개져요";
const ROTATED = "돌리면 딱 포개져요";
const FLIPPED = "뒤집어서 돌리면 딱 포개져요";

const BIG = 1.5;
const SMALL = 0.5;
const STRETCH = 1.5;
const SQUASH = 0.72;

/* 보기 네 개: 정답, 아예 다른 도형 둘, 같은 모양이지만 크기나 비율이 크게 다른 것 하나 */
const STAGES: { name: string; mold: () => Points; lesson: string; variants: (m: Points) => Variant[] }[] = [
  {
    name: "동그라미",
    mold: circle,
    lesson: "모양이 같아도 크기가 다르면 포개지지 않아요.",
    variants: (m) => [
      { shape: m, note: FITS, correct: true },
      { shape: star(), note: OTHER },
      { shape: heart(), note: OTHER },
      { shape: m, note: BIGGER, scale: BIG },
    ],
  },
  {
    name: "네모",
    mold: square,
    lesson: "변의 길이가 달라지면 같은 모양이 아니에요.",
    variants: (m) => [
      { shape: m, note: ROTATED, rotate: 30, correct: true },
      { shape: heart(), note: OTHER },
      { shape: lightning(), note: OTHER, rotate: 30 },
      { shape: m, note: STRETCHED, rotate: -20, stretchX: STRETCH, stretchY: SQUASH },
    ],
  },
  {
    name: "하트",
    mold: heart,
    lesson: "모양이 같아도 크기가 다르면 포개지지 않아요.",
    variants: (m) => [
      { shape: m, note: ROTATED, rotate: -35, correct: true },
      { shape: square(), note: OTHER, rotate: 15 },
      { shape: moon(), note: OTHER },
      { shape: m, note: BIGGER, rotate: 25, scale: BIG },
    ],
  },
  {
    name: "별",
    mold: star,
    lesson: "돌려서 포갤 수 있으면 방향은 상관없어요.",
    variants: (m) => [
      { shape: m, note: ROTATED, rotate: 20, correct: true },
      { shape: moon(), note: OTHER, rotate: 30 },
      { shape: tree(), note: OTHER },
      { shape: m, note: SMALLER, rotate: 40, scale: SMALL },
    ],
  },
  {
    name: "초승달",
    mold: moon,
    lesson: "크기와 모양이 모두 같아야 포개져요.",
    variants: (m) => [
      { shape: m, note: ROTATED, rotate: 140, correct: true },
      { shape: fish(), note: OTHER, rotate: 75 },
      { shape: star(), note: OTHER },
      { shape: m, note: BIGGER, rotate: -120, scale: BIG },
    ],
  },
  {
    name: "나무",
    mold: tree,
    lesson: "늘어나면 모양이 달라져서 포개지지 않아요.",
    variants: (m) => [
      { shape: m, note: ROTATED, rotate: -50, correct: true },
      { shape: umbrella(), note: OTHER, rotate: 35 },
      { shape: triangle(), note: OTHER, rotate: 10 },
      { shape: m, note: STRETCHED_Y, rotate: 170, stretchX: SQUASH, stretchY: STRETCH },
    ],
  },
  {
    name: "물고기",
    mold: fish,
    lesson: "작아진 것도 같은 모양이지만 포개지지는 않아요.",
    variants: (m) => [
      { shape: m, note: ROTATED, rotate: 110, correct: true },
      { shape: moon(), note: OTHER, rotate: 45 },
      { shape: lightning(), note: OTHER },
      { shape: m, note: SMALLER, rotate: -140, scale: SMALL },
    ],
  },
  {
    name: "우산",
    mold: umbrella,
    lesson: "달고나를 뒤집어도 모양과 크기는 그대로예요. 뒤집어 포개져도 같은 도형이에요.",
    variants: (m) => [
      { shape: m, note: FLIPPED, flip: true, correct: true },
      { shape: tree(), note: OTHER },
      { shape: heart(), note: OTHER, rotate: 20 },
      { shape: m, note: BIGGER, scale: BIG },
    ],
  },
  {
    name: "번개",
    mold: lightning,
    lesson: "돌리고 뒤집어서 완전히 포개지면, 모양과 크기가 같은 거예요.",
    variants: (m) => [
      { shape: m, note: FLIPPED, rotate: 75, flip: true, correct: true },
      { shape: triangle(), note: OTHER, rotate: -40 },
      { shape: fish(), note: OTHER, rotate: 60 },
      { shape: m, note: STRETCHED, rotate: 160, flip: true, stretchX: STRETCH, stretchY: SQUASH },
    ],
  },
  // 마지막은 삼각형: 게임이 끝난 뒤 이 틀과 달고나로 합동인 삼각형의 성질을 이야기한다
  {
    name: "세모",
    mold: triangle,
    lesson: "놓인 방향이 달라도 돌리면 포개져요.",
    variants: (m) => [
      { shape: m, note: ROTATED, rotate: 70, correct: true },
      { shape: circle(), note: OTHER },
      { shape: umbrella(), note: OTHER, rotate: 20 },
      { shape: m, note: SMALLER, rotate: 200, scale: SMALL },
    ],
  },
];

const rounded = (points: Points): Points =>
  points.map(([x, y]) => [Math.round(x * 100) / 100, Math.round(y * 100) / 100]);

// 방 코드로 보기 순서를 섞는다. 같은 방의 모든 화면에서 순서가 같고, 옆 반에서는 달라진다.
function seededRandom(seed: string): () => number {
  let state = 0;
  for (const ch of seed) state = (Math.imul(state, 31) + ch.charCodeAt(0)) | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function buildStages(seed: string): Stage[] {
  const random = seededRandom(seed);
  return STAGES.map((stage) => {
    const mold = stage.mold();
    const variants = stage.variants(mold);
    for (let i = variants.length - 1; i > 0; i -= 1) {
      const j = Math.floor(random() * (i + 1));
      [variants[i], variants[j]] = [variants[j], variants[i]];
    }
    return {
      name: stage.name,
      lesson: stage.lesson,
      mold: rounded(mold),
      options: variants.map((v, i) => {
        const scale = v.scale ?? 1;
        const sized: Points = v.shape.map(([x, y]) => [x * scale * (v.stretchX ?? 1), y * scale * (v.stretchY ?? 1)]);
        return {
          id: "ABCD"[i],
          points: rounded(transform(sized, v.rotate ?? 0, v.flip ?? false)),
          rotate: v.rotate ?? 0,
          flip: v.flip ?? false,
          note: v.note,
          correct: v.correct ?? false,
        };
      }),
    };
  });
}
