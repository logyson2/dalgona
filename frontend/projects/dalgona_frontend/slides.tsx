/* File: frontend/projects/dalgona_frontend/slides.tsx */
"use client";

/* 수업 PPT("삼각형의 합동 판서")를 칠판 톤의 HTML 슬라이드로 옮긴 것.
   클릭·→·Space 로 한 단계(빌드)씩 나타나고, 빌드가 끝나면 다음 장으로 간다. ← 는 되돌린다.
   선생님 화면에만 보이고 학생 화면은 "선생님 화면을 보세요"다 (page.tsx). */

import { Fragment, ReactNode, useCallback, useEffect, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { discPiece, Points } from "./stages";
import { Piece, toPath } from "./piece";
import styles from "./slides.module.css";

export type DeckId = "brief" | "ppt0" | "ppt1" | "ppt2" | "ppt3" | "ppt4";

// PPT 테마 색: 칠판 초록 위의 분필
const CHALK = {
  cream: "#f3f0e6",
  yellow: "#f4d35e",
  sky: "#9fcbea",
  salmon: "#f5a69b",
  sage: "#c9d3c8",
  sageDim: "#8fa89a",
  steel: "#d7dde6",
  board: "#1f3a30",
};

interface SlideDef {
  builds: number; // 클릭으로 나타나는 단계 수
  render: (b: number) => ReactNode; // b: 지금까지 나타난 단계 (0 ~ builds)
}

/* b 가 at 이상이면 보인다. 자리를 미리 잡아 두어 나타날 때 레이아웃이 밀리지 않는다 */
function Build({ at, b, children, className = "" }: { at: number; b: number; children: ReactNode; className?: string }) {
  return <div className={`${styles.build} ${b >= at ? styles.shown : ""} ${className}`}>{children}</div>;
}

/* 분필로 그린 두 삼각형 (표지, 그리고 '활동 시작' 장의 흐린 배경) */
function ChalkTriangles({ faint = false }: { faint?: boolean }) {
  return (
    <svg viewBox="0 0 640 640" className={faint ? styles.artFaint : styles.art} aria-hidden="true">
      <path d="M40 580 L140 200 L440 580 Z" fill="none" stroke={CHALK.sage} strokeWidth="9" strokeLinejoin="round" />
      <path d="M200 60 L600 60 L500 440 Z" fill="none" stroke={CHALK.yellow} strokeWidth="9" strokeDasharray="24 18" strokeLinejoin="round" />
    </svg>
  );
}

/* 조건 설명용 작은 삼각형: 강조할 변(a=BC, b=CA, c=AB)과 각(A, B, C) */
type Side = "a" | "b" | "c";
type Angle = "A" | "B" | "C";
const TRI_A: [number, number] = [62, 12];
const TRI_B: [number, number] = [8, 108];
const TRI_C: [number, number] = [172, 108];

function angleArc(v: [number, number], p: [number, number], q: [number, number], r: number): string {
  const unit = (t: [number, number]): [number, number] => {
    const d = Math.hypot(t[0] - v[0], t[1] - v[1]);
    return [(t[0] - v[0]) / d, (t[1] - v[1]) / d];
  };
  const u = unit(p);
  const w = unit(q);
  const sweep = u[0] * w[1] - u[1] * w[0] > 0 ? 1 : 0;
  return `M${v[0] + u[0] * r} ${v[1] + u[1] * r} A${r} ${r} 0 0 ${sweep} ${v[0] + w[0] * r} ${v[1] + w[1] * r}`;
}

function TriIcon({ sides = [], angles = [] }: { sides?: Side[]; angles?: Angle[] }) {
  const seg = (key: Side, p: [number, number], q: [number, number]) => {
    const on = sides.includes(key);
    return <line key={key} x1={p[0]} y1={p[1]} x2={q[0]} y2={q[1]} stroke={on ? CHALK.yellow : CHALK.sageDim} strokeWidth={on ? 7 : 4} strokeLinecap="round" />;
  };
  const arc = (key: Angle, v: [number, number], p: [number, number], q: [number, number]) =>
    angles.includes(key) ? <path key={key} d={angleArc(v, p, q, 24)} fill="none" stroke={CHALK.salmon} strokeWidth="6" strokeLinecap="round" /> : null;
  return (
    <svg viewBox="0 0 180 120" className={styles.triIcon} aria-hidden="true">
      {seg("a", TRI_B, TRI_C)}
      {seg("b", TRI_C, TRI_A)}
      {seg("c", TRI_A, TRI_B)}
      {arc("A", TRI_A, TRI_B, TRI_C)}
      {arc("B", TRI_B, TRI_A, TRI_C)}
      {arc("C", TRI_C, TRI_A, TRI_B)}
    </svg>
  );
}

/* 게임의 마지막 틀(세모)과 그 틀로 찍은 달고나. 달고나는 원본 PPT 처럼 틀어진 채(-70°) 시작한다.
   클릭 1: 틀에 A, B, C 가 차례로 → 클릭 2: 달고나가 틀과 같은 방향으로 돌아옴 → 클릭 3: 달고나에 D, E, F 가 차례로 → 클릭 4: 대응점 */
const COOKIE_TILT = -70;
const TRI: Points = [
  [-4.6, 3.4],
  [4.6, 3.4],
  [-1.1, -4.2],
];

/* 꼭짓점 이름 세 개가 한 클릭(at)에 차례로(0.35초 간격) 나타난다 */
function VertexLabels({ points, names, color, at, b }: { points: Points; names: string[]; color: string; at: number; b: number }) {
  const cx = points.reduce((s, p) => s + p[0], 0) / points.length;
  const cy = points.reduce((s, p) => s + p[1], 0) / points.length;
  return (
    <svg viewBox="-8 -8 16 16" className={styles.overlay} aria-hidden="true">
      {points.map(([x, y], i) => {
        const d = Math.hypot(x - cx, y - cy) || 1;
        const lx = x + ((x - cx) / d) * 1.7;
        const ly = y + ((y - cy) / d) * 1.7;
        return (
          <g key={names[i]} className={`${styles.vertex} ${b >= at ? styles.shown : ""}`} style={{ transitionDelay: b >= at ? `${i * 0.35}s` : "0s" }}>
            <circle cx={lx} cy={ly} r="1.15" fill={color} />
            <text x={lx} y={ly + 0.05} textAnchor="middle" dominantBaseline="central" fill={CHALK.board} fontSize="1.35" fontWeight="700">
              {names[i]}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

function MoldAndCookie({ b }: { b: number }) {
  return (
    <div className={styles.pair}>
      <figure className={styles.figure}>
        <div className={styles.cookieWrap}>
          <Piece points={discPiece()} />
          <svg viewBox="-8 -8 16 16" className={styles.overlay} aria-hidden="true">
            <path d={toPath(TRI)} fill="none" stroke={CHALK.steel} strokeWidth="0.5" strokeLinejoin="round" />
          </svg>
          <VertexLabels points={TRI} names={["A", "B", "C"]} color={CHALK.yellow} at={1} b={b} />
        </div>
        <figcaption>틀</figcaption>
      </figure>
      <figure className={styles.figure}>
        <div className={`${styles.cookieWrap} ${styles.turnable}`} style={{ transform: `rotate(${b >= 2 ? 0 : COOKIE_TILT}deg)` }}>
          <Piece points={TRI} />
          <VertexLabels points={TRI} names={["D", "E", "F"]} color={CHALK.sky} at={3} b={b} />
        </div>
        <figcaption>달고나</figcaption>
      </figure>
    </div>
  );
}

/* 세 요소를 고르는 모든 경우 */
const CASES = ["SSS", "SAS", "ASA", "SSA", "ASS", "AAS", "SAA", "AAA"];

function CaseGrid({ struck, notes }: { struck: (c: string) => boolean; notes?: Record<string, string> }) {
  return (
    <div className={styles.cases}>
      {CASES.map((c) => (
        <div key={c} className={`${styles.case} ${styles.shown} ${struck(c) ? styles.struck : ""}`}>
          <span className={styles.strike} />
          <b>{c}</b>
          {notes?.[c] && struck(c) ? <small>{notes[c]}</small> : null}
        </div>
      ))}
    </div>
  );
}

/* SAS 와 SSA 를 나란히: 끼인각 / 끼인각 아님 이 클릭마다 */
function SasVsSsa({ b }: { b: number }) {
  return (
    <div className={styles.pairCards}>
      {[
        { name: "SAS", angles: ["B"] as Angle[], cap: "끼인각", tone: styles.sky, at: 1 },
        { name: "SSA", angles: ["C"] as Angle[], cap: "끼인각 아님", tone: styles.salmon, at: 2 },
      ].map((t) => (
        <div key={t.name} className={styles.bigCard}>
          <b className={styles.caseName}>{t.name}</b>
          <TriIcon sides={["a", "c"]} angles={t.angles} />
          <Build at={t.at} b={b}>
            <span className={t.tone}>{t.cap}</span>
          </Build>
        </div>
      ))}
    </div>
  );
}

/* 번호 달린 줄 (활동 방법, 숙제, 다음 시간) */
const Rows = ({ items, tones, big = false }: { items: string[]; tones: string[]; big?: boolean }) => (
  <ol className={`${styles.rows} ${big ? styles.rowsBig : ""}`}>
    {items.map((t, i) => (
      <li key={t} className={tones[i % tones.length]}>
        <span className={styles.rowNo}>{i + 1}</span>
        <span>{t}</span>
      </li>
    ))}
  </ol>
);

const GUESS2 = "두 삼각형에서 대응하는 세 가지 요소가 각각 같고 그중 적어도 하나가 변의 길이라면 두 삼각형은 합동이다.";
const GUESS3_HEAD = "두 삼각형에서 대응하는 세 가지 요소가 각각 같고 그중 적어도 하나가 변의 길이이어야 하며, 이때 ";
const GUESS3_TAIL = "두 변과 한 각이 주어진 경우 그 각은 반드시 끼인각이어야 한다.";

const Hero = ({ title, sub, art }: { title: ReactNode; sub?: ReactNode; art?: ReactNode }) => (
  <div className={`${styles.slide} ${styles.center}`}>
    {art ?? <ChalkTriangles faint />}
    {sub && <p className={styles.sub}>{sub}</p>}
    <h1 className={styles.hero}>{title}</h1>
  </div>
);

const Card = ({ label, children, tone = "" }: { label?: string; children: ReactNode; tone?: string }) => (
  <div className={`${styles.card} ${tone}`}>
    {label && <span className={styles.cardLabel}>{label}</span>}
    <p>{children}</p>
  </div>
);

const GUESS = "두 삼각형에서 대응하는 세 가지 요소가 같으면 두 삼각형은 반드시 합동이다.";
const SUBGUESS = ["① 세 가지 요소로 삼각형을 그릴 수 있다.", "② 그려지는 삼각형의 모양이 모두 같다.", "③ 그려지는 삼각형의 크기가 모두 같다."];

/* 수업 의도 (「삼각형의 합동 판서_앞부분」 6장, 애니메이션 없음) */
const FLOW = [
  { head: "원추측 제시", body: "대응하는 세 가지 요소가 같으면 두 삼각형은 반드시 합동이다.", tone: styles.flowDim },
  { head: "증명(사고실험) → 부분추측", body: "① 삼각형을 그릴 수 있다  ② 모양이 같다  ③ 크기가 같다", tone: styles.flowDim },
  { head: "반례 발견", body: "AAA → ③ 반박 (크기)      SSA → ② 반박 (모양)", tone: styles.flowSalmon },
  { head: "증명 분석 · 추측 개선", body: "‘적어도 하나는 변’, ‘끼인각’ 조건을 차례로 추측에 합침", tone: styles.flowSky },
  { head: "열린 탐구", body: "AAS 확인과 추측 완성은 과제 · 다음 시간으로 이어짐", tone: styles.flowYellow },
];
const PRINCIPLES = [
  { head: "① 학생 중심적 개별화", lines: ["활동 3(SSA) : 자와 컴퍼스로 작도 / 어려우면 작도 프로그램 참고 후 다시 스스로 작도"], link: "학생 주도성 · 맞춤형 교육", tone: styles.toneSky },
  { head: "② 발문 중심적 상호작용", lines: ["“여섯 가지 요소를 모두 알아야 할까?”", "“SAS와 SSA는 무엇이 다를까?”"], link: "협력적 소통 · 공동체 역량", tone: styles.toneSalmon },
  { head: "③ 의미 지향적 활동", lines: ["“작도 조건이 왜 합동 조건이 될까요?”", "달고나 무늬 고르기로 합동의 뜻 구성"], link: "깊이 있는 학습", tone: styles.toneYellow },
  { head: "④ 반영적 추상화", lines: ["작도 조건을 되돌아보며 합동 조건과 연결, 과제 ‘오늘의 추측 과정’으로 성찰"], link: "성찰 · 자기관리 역량", tone: styles.toneSage },
];

const DECKS: Record<DeckId, SlideDef[]> = {
  brief: [
    {
      builds: 0,
      render: () => (
        <div className={`${styles.slide} ${styles.stack}`}>
          <p className={styles.sub}>수교론 모의수업 1조</p>
          <p className={styles.line}>
            <span className={styles.yellow}>주제 : 준경험주의 &amp; 구성주의</span>
          </p>
          <h1 className={`${styles.hero} ${styles.briefHero}`}>
            라카토스의 준경험주의와 구성주의를 반영한
            <br />
            삼각형의 합동 조건 탐구
          </h1>
          <p className={styles.sub}>1조 : 박인영, 문형빈, 김하나</p>
          <div className={styles.coverArt}>
            <ChalkTriangles />
          </div>
        </div>
      ),
    },
    {
      builds: 0,
      render: () => (
        <div className={`${styles.slide} ${styles.stack}`}>
          <h2 className={styles.title}>수업 개요</h2>
          <Card label="대상 학년">중학교 1학년</Card>
          <Card label="단원" tone={styles.accent}>
            도형의 기초 › 2. 작도와 합동 › <b>(2) 삼각형의 합동</b>
          </Card>
        </div>
      ),
    },
    {
      // 단원 선정 이유: 초등 → 중학교, 현실 → 그래서
      builds: 0,
      render: () => (
        <div className={`${styles.slide} ${styles.brief}`}>
          <h2 className={styles.title}>단원 선정 이유</h2>
          <div className={styles.reasonTop}>
            <div className={`${styles.reasonPill} ${styles.toneSage}`}>
              <b>초등</b>
              <span>관찰하고 확인하는 기하</span>
            </div>
            <span className={styles.briefArrow}>→</span>
            <div className={`${styles.reasonPill} ${styles.toneYellow}`}>
              <b>중학교</b>
              <span>근거를 들어 정당화하는 기하</span>
            </div>
          </div>
          <div className={styles.reasonBoxes}>
            <div className={`${styles.colBox} ${styles.toneSalmon}`}>
              <h3>현실</h3>
              <p>합동 조건을 작도 조건과 연결해 외우기만 하면 중2 증명에서 ‘왜 이 조건이면 되는지’ 설명하지 못한다.</p>
            </div>
            <span className={styles.briefArrow}>→</span>
            <div className={`${styles.colBox} ${styles.toneYellow}`}>
              <h3>그래서</h3>
              <p>합동 조건이 왜 성립하는지 스스로 구성하며 정당화의 기하를 처음 경험하기에 적합한 단원</p>
            </div>
          </div>
        </div>
      ),
    },
    {
      builds: 0,
      render: () => (
        <div className={`${styles.slide} ${styles.brief}`}>
          <p className={styles.eyebrow}>수업 설계 의도 ①</p>
          <h2 className={styles.title}>준경험주의 : 추측과 반박으로 다듬어 가는 합동 조건</h2>
          <p className={styles.briefLead}>라카토스 「증명과 반박」 — 수학 지식은 추측이 반례를 만나 수정되며 점점 정교해진다.</p>
          <div className={styles.briefFlow}>
            <span className={styles.cardLabel}>준경험주의의 흐름</span>
            <span className={styles.cardLabel}>우리 수업에서</span>
            {FLOW.map((row) => (
              <Fragment key={row.body}>
                {row.head ? (
                  <div className={`${styles.flowRow} ${styles.flowHead} ${row.tone}`}>
                    <b>{row.head}</b>
                  </div>
                ) : (
                  <span className={styles.briefArrow}>→</span>
                )}
                <div className={styles.briefBody}>{row.body}</div>
              </Fragment>
            ))}
          </div>
        </div>
      ),
    },
    {
      builds: 0,
      render: () => (
        <div className={`${styles.slide} ${styles.brief}`}>
          <p className={styles.eyebrow}>수업 설계 의도 ②</p>
          <h2 className={styles.title}>구성주의 수학 교수 · 학습의 네 가지 원리</h2>
          <div className={styles.twoCols}>
            {PRINCIPLES.map((p) => (
              <div key={p.head} className={`${styles.colBox} ${p.tone}`}>
                <h3>{p.head}</h3>
                {p.lines.map((l) => (
                  <p key={l}>{l}</p>
                ))}
                <small>↔ {p.link}</small>
              </div>
            ))}
          </div>
        </div>
      ),
    },
    {
      builds: 0,
      render: () => (
        <div className={`${styles.slide} ${styles.brief}`}>
          <h2 className={styles.title}>교실 상황 및 규범</h2>
          <p className={styles.briefLead}>
            디벗을 잘 다루고 활동지를 디벗으로 사용하는 것이 익숙한 학생을 대상으로 하는 수업입니다. 이번 시연에서는 시연을 들으시는 분들의 휴대폰을 디벗으로 활용할 수 있도록 QR코드를 준비하였습니다.
          </p>
          <div className={styles.normGrid}>
            <div className={`${styles.colBox} ${styles.toneSky}`}>
              <h3>디벗을 쓰는 장면</h3>
              {["달고나 게임", "활동 1 · 2 작도 프로그램", "비교판으로 결과 공유", "활동 3 작도 도움"].map((t) => (
                <p key={t}>• {t}</p>
              ))}
            </div>
            <Rows
              items={["선생님이 안내할 때만 디벗을 사용해요.", "활동과 관련된 화면만 열어요.", "활동이 끝나면 화면을 덮고 칠판을 봐요.", "비교판에 올라온 친구의 결과를 존중해요."]}
              tones={[styles.toneYellow]}
            />
          </div>
        </div>
      ),
    },
  ],
  /* 도입 전: 인사 → 지난 시간 → 게임 시작 */
  ppt0: [
    {
      builds: 0,
      render: () => (
        <div className={`${styles.slide} ${styles.split}`}>
          <h1 className={styles.hero}>
            즐거운 1-1반
            <br />
            <em>수학시간</em>
          </h1>
          <ChalkTriangles />
        </div>
      ),
    },
    {
      // 클릭 → 지난 시간 배운 내용, 클릭 → 오늘 배울 내용 (원본엔 없지만 선생님 요청)
      builds: 2,
      render: (b) => (
        <div className={`${styles.slide} ${styles.stack}`}>
          <p className={styles.eyebrow}>중단원명 : 2. 작도와 합동</p>
          <Build at={1} b={b}>
            <Card label="지난 시간 배운 내용">
              <b>작도</b> : 눈금 없는 자와 컴퍼스만을 사용하여 도형을 그리는 것
            </Card>
          </Build>
          <Build at={2} b={b}>
            <Card label="오늘 배울 내용" tone={styles.accent}>
              삼각형의 <b>합동</b>
            </Card>
          </Build>
        </div>
      ),
    },
    {
      builds: 0,
      render: () => (
        <Hero
          title="달고나 게임 시작하기!"
          art={
            <div className={styles.heroCookie}>
              <Piece points={discPiece()} />
              <svg viewBox="-8 -8 16 16" className={styles.overlay} aria-hidden="true">
                <path d={toPath(TRI)} fill="none" stroke={CHALK.steel} strokeWidth="0.5" strokeLinejoin="round" />
              </svg>
            </div>
          }
        />
      ),
    },
  ],
  /* 도입 뒤: 합동의 뜻 → 학습목표 → 대응점·기호 → 작도 조건과 합동 조건 → 활동 1 */
  ppt1: [
    {
      // 설명이 먼저, 클릭하면 '합동' (게임에서 세운 기준을 정리한 뒤 이름을 붙인다)
      builds: 1,
      render: (b) => (
        <div className={`${styles.slide} ${styles.center}`}>
          <Build at={1} b={b}>
            <h1 className={styles.bigWord}>합동</h1>
          </Build>
          <p className={styles.definition}>
            모양과 크기가 같아서
            <br />
            포개었을 때 <mark>완전히 겹쳐지는</mark> 두 도형
          </p>
        </div>
      ),
    },
    {
      // 학습목표: 한꺼번에, 원본 PPT 처럼 앞에 점
      builds: 0,
      render: () => (
        <div className={`${styles.slide} ${styles.stack}`}>
          <h2 className={styles.title}>학습목표</h2>
          <ol className={styles.goalCards}>
            {[
              "합동인 두 삼각형을 기호로 나타낼 수 있다.",
              "작도 조건으로 그린 삼각형이 모두 합동임을 확인하고, 그 이유를 설명할 수 있다.",
              "세 요소가 같은 두 삼각형이 항상 합동인지 탐구할 수 있다.",
            ].map((goal, i) => (
              <li key={goal}>
                <span className={styles.goalNo}>{i + 1}</span>
                <span>{goal}</span>
              </li>
            ))}
          </ol>
        </div>
      ),
    },
    {
      builds: 4,
      render: (b) => (
        <div className={`${styles.slide} ${styles.stack}`}>
          <MoldAndCookie b={b} />
          <Build at={4} b={b} className={styles.centered}>
            <p className={styles.line}>
              <span className={styles.yellow}>대응점</span> : A와 D, B와 E, C와 F
            </p>
          </Build>
        </div>
      ),
    },
    {
      builds: 2,
      render: (b) => (
        <div className={`${styles.slide} ${styles.stack}`}>
          <p className={styles.line}>
            <span className={styles.yellow}>대응점</span> : A와 D, B와 E, C와 F
          </p>
          <Build at={1} b={b}>
            <p className={styles.formula}>△ABC ≡ △DEF</p>
          </Build>
          <Build at={2} b={b}>
            <p className={`${styles.formula} ${styles.dim}`}>
              △ABC = △DEF <span className={styles.salmon}>?</span>
            </p>
          </Build>
        </div>
      ),
    },
    {
      // 작도 조건 ↔ 합동 조건: 빌드 없이 한 번에 보인다
      builds: 0,
      render: () => (
        <div className={`${styles.slide} ${styles.stack}`}>
          <h2 className={styles.title}>작도 조건으로부터 합동 조건이 다음과 같다</h2>
          <div className={styles.condHead}>
            <span className={styles.sky}>삼각형의 작도 조건</span>
            <span className={styles.yellow}>삼각형의 합동 조건</span>
          </div>
          {[
            { n: "①", given: "세 변의 길이가 주어질 때", sides: ["a", "b", "c"] as Side[], angles: [] as Angle[], cong: "대응하는 세 변의 길이가 각각 같을 때", tag: "SSS 합동" },
            { n: "②", given: "두 변의 길이와 그 끼인각의 크기가 주어질 때", sides: ["a", "c"] as Side[], angles: ["B"] as Angle[], cong: "대응하는 두 변의 길이가 각각 같고, 그 끼인각의 크기가 같을 때", tag: "SAS 합동" },
            { n: "③", given: "한 변의 길이와 그 양 끝 각의 크기가 주어질 때", sides: ["a"] as Side[], angles: ["B", "C"] as Angle[], cong: "대응하는 한 변의 길이가 같고, 그 양 끝 각의 크기가 각각 같을 때", tag: "ASA 합동" },
          ].map((row) => (
            <div key={row.n} className={styles.condRow}>
              <div className={styles.condGiven}>
                {row.n} {row.given}
              </div>
              <span className={styles.arrow}>→</span>
              <div className={styles.condCong}>
                <TriIcon sides={row.sides} angles={row.angles} />
                <span>
                  {row.cong}
                  <b className={styles.yellow}>({row.tag})</b>
                </span>
              </div>
            </div>
          ))}
          <p className={styles.legend}>
            <span>
              <b className={styles.yellow}>S</b> : 변 (Side)
            </span>
            <span>
              <b className={styles.salmon}>A</b> : 각 (Angle)
            </span>
          </p>
        </div>
      ),
    },
    { builds: 0, render: () => <Hero title="활동 1 시작!" sub="작도 조건으로 그린 삼각형은 모두 합동일까?" /> },
  ],
  /* 활동 1 뒤: 추측 → 필요한 조건들 → 모든 경우 → SAS·SSA → 지우기 → 남은 셋 → 활동 2 */
  ppt2: [
    {
      // 활동 1에서 넘어오면 먼저 빈 칠판, 클릭하면 추측
      builds: 1,
      render: (b) => (
        <div className={`${styles.slide} ${styles.center}`}>
          <Build at={1} b={b}>
            <Card label="추측" tone={styles.big}>
              {GUESS}
            </Card>
          </Build>
        </div>
      ),
    },
    {
      // 클릭마다 ① → ② → ③ → '모양이 같다'의 약속
      builds: 4,
      render: (b) => (
        <div className={`${styles.slide} ${styles.stack}`}>
          <h2 className={styles.title}>추측이 성립하기 위해 필요한 조건들</h2>
          <ol className={styles.goals}>
            {SUBGUESS.map((t, i) => (
              <Build key={t} at={i + 1} b={b}>
                <li>{t}</li>
              </Build>
            ))}
          </ol>
          <Build at={4} b={b}>
            <p className={styles.note}>
              <span className={styles.yellow}>모양이 같다</span> = 크기는 달라도 생김새가 같은 것
            </p>
          </Build>
        </div>
      ),
    },
    {
      builds: 0,
      render: () => (
        <div className={`${styles.slide} ${styles.stack}`}>
          <h2 className={styles.title}>세 가지 요소를 고르는 모든 경우</h2>
          <CaseGrid struck={() => false} />
        </div>
      ),
    },
    {
      // 원본 PPT 의 클릭 순서대로 그림 둘 → 설명 둘 → 셋째 그림·설명. 이름 셋은 처음부터
      builds: 6,
      render: (b) => (
        <div className={`${styles.slide} ${styles.stack}`}>
          <div className={styles.three}>
            {[
              // 순서는 8가지 경우 판과 같게 SAS → SSA → ASS
              { name: "SAS", sides: ["a", "c"] as Side[], angles: ["B"] as Angle[], cap: "끼인각", ok: true, icon: 1, text: 3 },
              { name: "SSA", sides: ["a", "c"] as Side[], angles: ["C"] as Angle[], cap: "끼인각 아님", ok: false, icon: 2, text: 4 },
              { name: "ASS", sides: ["a", "c"] as Side[], angles: ["C"] as Angle[], cap: "끼인각 아님", ok: false, icon: 5, text: 6 },
            ].map((t) => (
              <div key={t.name} className={styles.col}>
                <b className={styles.caseName}>{t.name}</b>
                <Build at={t.icon} b={b}>
                  <TriIcon sides={t.sides} angles={t.angles} />
                </Build>
                <Build at={t.text} b={b}>
                  <span className={t.ok ? styles.yellow : styles.salmon}>{t.cap}</span>
                </Build>
              </div>
            ))}
          </div>
        </div>
      ),
    },
    {
      builds: 3,
      render: (b) => (
        <div className={`${styles.slide} ${styles.stack}`}>
          <h2 className={styles.title}>세 가지 요소를 고르는 모든 경우</h2>
          <CaseGrid
            struck={(c) => (c === "ASS" && b >= 1) || (c === "SAA" && b >= 2) || (["SSS", "SAS", "ASA"].includes(c) && b >= 3)}
            notes={{ ASS: "= SSA", SAA: "= AAS" }}
          />
          <Build at={3} b={b}>
            <p className={styles.note}>
              <span className={styles.sage}>SSS · SAS · ASA</span> 는 이미 확인한 합동 조건
            </p>
          </Build>
        </div>
      ),
    },
    {
      builds: 0,
      render: () => (
        <div className={`${styles.slide} ${styles.stack}`}>
          <h2 className={styles.title}>남은 3가지 조건</h2>
          <div className={styles.remaining}>
            {["SSA", "AAS", "AAA"].map((c) => (
              <b key={c}>{c}</b>
            ))}
          </div>
          <p className={styles.line}>
            이 세 가지도 모두 합동이면 <span className={styles.yellow}>예상은 참!</span>
          </p>
        </div>
      ),
    },
    { builds: 0, render: () => <Hero title="활동 2 시작!" sub="세 각이 30°, 60°, 90°인 삼각형 만들기 (AAA)" /> },
  ],
  /* 활동 2 뒤: 필요한 조건들 검토 → 새로운 추측 */
  ppt3: [
    {
      // 클릭마다 ① ○ → ② ○ → ③ ✕ (AAA 는 ①②는 되지만 ③ 크기가 안 됨). 원본 PPT 엔 없지만 선생님 요청으로 둔다
      builds: 3,
      render: (b) => (
        <div className={`${styles.slide} ${styles.stack}`}>
          <Card label="추측">{GUESS}</Card>
          <p className={styles.eyebrow}>추측이 성립하기 위해 필요한 조건들</p>
          <ol className={styles.goals}>
            {SUBGUESS.map((t, i) => (
              <li key={t} className={b >= i + 1 ? (i < 2 ? styles.ok : styles.fail) : ""}>
                {t}
                <span className={styles.mark} aria-hidden="true">
                  {i < 2 ? "○" : "✕"}
                </span>
              </li>
            ))}
          </ol>
        </div>
      ),
    },
    {
      builds: 1,
      render: (b) => (
        <div className={`${styles.slide} ${styles.stack}`}>
          <Card label="추측" tone={styles.faded}>
            {GUESS}
          </Card>
          <Build at={1} b={b}>
            <Card label="새로운 추측" tone={styles.accent}>
              두 삼각형에서 대응하는 세 가지 요소가 각각 같고 <mark>그중 적어도 하나가 변의 길이라면</mark> 두 삼각형은 합동이다.
            </Card>
          </Build>
        </div>
      ),
    },
    {
      // 원본 22장: 지워진 판에서 클릭 한 번에 AAA 지우기 (합동 조건 아님)
      builds: 1,
      render: (b) => (
        <div className={`${styles.slide} ${styles.stack}`}>
          <h2 className={styles.title}>세 가지 요소를 고르는 모든 경우</h2>
          <CaseGrid
            struck={(c) => ["SSS", "SAS", "ASA", "ASS", "SAA"].includes(c) || (c === "AAA" && b >= 1)}
            notes={{ ASS: "= SSA", SAA: "= AAS", AAA: "합동 조건 아님" }}
          />
          <p className={styles.note}>
            <span className={styles.sky}>SSS · SAS · ASA</span> 는 이미 확인한 합동 조건
          </p>
        </div>
      ),
    },
    {
      // 원본 23장: SAS 와 SSA — 끼인각 / 끼인각 아님 클릭
      builds: 2,
      render: (b) => (
        <div className={`${styles.slide} ${styles.center}`}>
          <SasVsSsa b={b} />
        </div>
      ),
    },
    {
      // 원본 24장: 활동 3 시작 + 활동 방법
      builds: 0,
      render: () => (
        <div className={`${styles.slide} ${styles.stack}`}>
          <h1 className={`${styles.hero} ${styles.yellow}`}>활동 3 시작!</h1>
          <p className={styles.eyebrow}>활동 방법</p>
          <Rows
            items={["컴퍼스와 자를 이용해서 작도하기", "빨리 끝난 친구 → 뒷장을 넘겨 처음부터 작도하기", "어려운 친구 → 작도 프로그램 사용 → 활동지는 스스로 작성!"]}
            tones={[styles.toneYellow, styles.toneSky, styles.toneSalmon]}
          />
        </div>
      ),
    },
  ],
  /* 활동 3 뒤(원본 25~33장): SAS·SSA 다시 → SSA 로 필요한 조건들 검토 → 개선된 추측 → 추측 세 개 → 오늘 배운 내용 → 추측의 흐름 → 숙제 → 다음 시간 → 인사 */
  ppt4: [
    {
      builds: 0,
      render: () => (
        <div className={`${styles.slide} ${styles.stack}`}>
          <h2 className={styles.title}>추측을 개선해 봅시다</h2>
          <Card label="개선 전 추측" tone={styles.accent}>
            {GUESS2}
          </Card>
        </div>
      ),
    },
    {
      builds: 2,
      render: (b) => (
        <div className={`${styles.slide} ${styles.center}`}>
          <SasVsSsa b={b} />
        </div>
      ),
    },
    {
      // 26장: 'SSA로 확인하면?' → ① ○ → ② ✕
      builds: 3,
      render: (b) => (
        <div className={`${styles.slide} ${styles.stack}`}>
          <Card label="이전 추측" tone={styles.accent}>
            {GUESS2}
          </Card>
          <div className={styles.split2}>
            <p className={`${styles.eyebrow} ${styles.sky}`}>추측이 성립하기 위해 필요한 조건들</p>
            <Build at={1} b={b}>
              <p className={styles.eyebrow}>SSA로 확인하면?</p>
            </Build>
          </div>
          <ol className={styles.goals}>
            {SUBGUESS.map((t, i) => (
              <li key={t} className={b >= i + 2 && i < 2 ? (i === 0 ? styles.ok : styles.fail) : ""}>
                {t}
                <span className={styles.mark} aria-hidden="true">
                  {i === 0 ? "○" : i === 1 ? "✕" : ""}
                </span>
              </li>
            ))}
          </ol>
        </div>
      ),
    },
    {
      // 27장: 직전 추측 → 개선된 추측
      builds: 1,
      render: (b) => (
        <div className={`${styles.slide} ${styles.stack}`}>
          <Card label="직전 추측" tone={styles.faded}>
            {GUESS2}
          </Card>
          <Build at={1} b={b}>
            <Card label="개선된 추측" tone={styles.accent}>
              {GUESS3_HEAD}
              <mark>{GUESS3_TAIL}</mark>
            </Card>
          </Build>
        </div>
      ),
    },
    {
      // 개선된 추측 뒤: 클릭하면 SSA 가 지워지고 AAS 만 남는다
      builds: 1,
      render: (b) => (
        <div className={`${styles.slide} ${styles.stack}`}>
          <h2 className={styles.title}>세 가지 요소를 고르는 모든 경우</h2>
          <CaseGrid
            struck={(c) => c !== "AAS" && (c !== "SSA" || b >= 1)}
            notes={{ ASS: "= SSA", SAA: "= AAS", AAA: "합동 조건 아님", SSA: "합동 조건 아님" }}
          />
        </div>
      ),
    },
    {
      // 29장: 오늘 배운 내용 정리 — 합동이란 → 기호 → 대응점, 대응변, 대응각(용어만)
      builds: 3,
      render: (b) => (
        <div className={`${styles.slide} ${styles.stack}`}>
          <h2 className={styles.title}>오늘 배운 내용 정리</h2>
          <Build at={1} b={b}>
            <p className={styles.summaryLine}>
              <span className={styles.yellow}>합동이란?</span> 모양과 크기가 같아서 포개었을 때 완전히 겹쳐지는 두 도형
            </p>
          </Build>
          <Build at={2} b={b}>
            <p className={styles.summaryLine}>
              <span className={styles.yellow}>합동 기호는?</span> <span className={styles.formulaInline}>△ABC ≡ △DEF</span>
              <small className={styles.sage}>(대응하는 꼭짓점을 순서대로 쓴다)</small>
            </p>
          </Build>
          <Build at={3} b={b}>
            <p className={styles.summaryLine}>
              <span className={styles.yellow}>대응점, 대응변, 대응각</span>
            </p>
          </Build>
        </div>
      ),
    },
    {
      // 30장: 추측이 정교해진 흐름 — 줄마다 클릭
      builds: 5,
      render: (b) => (
        <div className={`${styles.slide} ${styles.stack} ${styles.tight}`}>
          <h2 className={styles.title}>오늘 배운 내용 정리</h2>
          <div className={styles.flow}>
            {[
              { head: "처음 추측", body: "대응하는 세 가지 요소가 같으면 합동", tone: styles.flowDim, at: 0 },
              { head: "필요한 조건들", body: "① 그릴 수 있다  ② 모양이 같다  ③ 크기가 같다", tone: styles.flowDim, at: 1 },
              { head: "합동이 아닌 예 : AAA", body: "크기가 정해지지 않는다", tone: styles.flowSalmon, at: 2 },
              { head: "개선", body: "적어도 하나는 변의 길이 추가", tone: styles.flowSky, at: 3 },
              { head: "합동이 아닌 예 : SSA", body: "모양이 정해지지 않는다", tone: styles.flowSalmon, at: 4 },
              { head: "개선", body: "두 변과 한 각이면 그 각은 끼인각 추가", tone: styles.flowYellow, at: 5 },
            ].map((row, i) => (
              <Build key={i} at={row.at} b={b}>
                {i > 0 && <span className={styles.flowArrow}>▼</span>}
                <div className={`${styles.flowRow} ${row.tone}`}>
                  <b>{row.head}</b>
                  <span>{row.body}</span>
                </div>
              </Build>
            ))}
          </div>
        </div>
      ),
    },
    {
      // 28장: 추측 세 개 (선생님 요청으로 정리 두 장 뒤에)
      builds: 0,
      render: () => (
        <div className={`${styles.slide} ${styles.stack} ${styles.tight}`}>
          <Card label="처음 추측" tone={styles.faded}>
            {GUESS}
          </Card>
          <Card label="직전 추측" tone={styles.accentSky}>
            {GUESS2}
          </Card>
          <Card label="개선된 추측" tone={styles.accent}>
            {GUESS3_HEAD}
            <mark>{GUESS3_TAIL}</mark>
          </Card>
        </div>
      ),
    },
    {
      // 31장: 숙제
      builds: 0,
      render: () => (
        <div className={`${styles.slide} ${styles.stack}`}>
          <h2 className={styles.title}>숙제 · 활동지 4</h2>
          <ol className={styles.homework}>
            {["AAS를 작도해 보고 합동 조건이 되는지 생각해 보기", "오늘의 추측 과정 다시 써 보기", "AAS 결과까지 합쳐서 추측 개선해 보기", "동료평가와 자기평가 작성하기"].map((t, i) => (
              <li key={t}>
                <span className={styles.rowNo}>{i + 1}</span>
                <span>{t}</span>
              </li>
            ))}
          </ol>
        </div>
      ),
    },
    {
      // 32장: 다음 시간
      builds: 0,
      render: () => (
        <div className={`${styles.slide} ${styles.stack}`}>
          <h2 className={styles.title}>다음 시간에는</h2>
          <Rows items={["활동지 4를 바탕으로 전체 추측 완성하기", "합동 조건 이해하기", "교과서 문제를 풀면서 합동 내용 정리하기"]} tones={[styles.toneSky]} big />
        </div>
      ),
    },
    { builds: 0, render: () => <Hero title="수고하셨습니다!" /> },
  ],
};

/* startAtEnd: 뒤 단계에서 ← 로 돌아왔을 때 마지막 장을 다 펼친 채로 시작한다.
   onExit: 마지막 장 끝에서 다음(1), 첫 장 처음에서 이전(-1)으로 더 가려 할 때 — 수업 페이지가 다음 단계로 넘긴다. */
export function Deck({ id, startAtEnd = false, onExit, qr, onQrClick, onCreateRoom }: {
  id: DeckId;
  startAtEnd?: boolean;
  onExit?: (dir: 1 | -1) => void;
  qr?: { url: string; code: string }; // 입장 QR. 방이 있으면 모든 장의 오른쪽 위에 고정
  onQrClick?: () => void; // QR 을 누르면 크게
  onCreateRoom?: () => void; // 방이 아직 없을 때 같은 자리에 두는 '방 만들기' 버튼
}) {
  const slides = DECKS[id];
  const [index, setIndex] = useState(startAtEnd ? slides.length - 1 : 0);
  const [b, setB] = useState(startAtEnd ? slides[slides.length - 1].builds : 0);
  const slide = slides[index];

  const next = useCallback(() => {
    if (b < slide.builds) setB(b + 1);
    else if (index + 1 < slides.length) {
      setIndex(index + 1);
      setB(0);
    } else onExit?.(1);
  }, [b, index, slide.builds, slides.length, onExit]);
  const prev = useCallback(() => {
    if (b > 0) setB(b - 1);
    else if (index > 0) {
      setIndex(index - 1);
      setB(slides[index - 1].builds);
    } else onExit?.(-1);
  }, [b, index, slides, onExit]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement | null)?.tagName === "INPUT") return;
      if (e.key === "ArrowRight" || e.key === " " || e.key === "Enter" || e.key === "PageDown") {
        e.preventDefault();
        next();
      } else if (e.key === "ArrowLeft" || e.key === "PageUp") {
        e.preventDefault();
        prev();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [next, prev]);

  return (
    <div className={styles.deck}>
      <div className={styles.stage} onClick={next} role="presentation">
        {/* 장마다 key: 앞뒤 장의 같은 자리 요소를 React 가 재사용하면 되돌아간 장이 서서히 나타나므로 통째로 다시 그린다 */}
        <Fragment key={index}>{slide.render(b)}</Fragment>
        {qr ? (
          <div
            className={styles.qrBox}
            onClick={(e) => {
              e.stopPropagation();
              onQrClick?.();
            }}
            title="입장 QR 크게 보기"
          >
            <QRCodeSVG value={qr.url} size={96} marginSize={0} />
            <span>{qr.code}</span>
          </div>
        ) : onCreateRoom ? (
          <button
            type="button"
            className={styles.qrMake}
            onClick={(e) => {
              e.stopPropagation();
              onCreateRoom();
            }}
          >
            입장 QR
            <br />
            방 만들기
          </button>
        ) : null}
        <div className={styles.hud} onClick={(e) => e.stopPropagation()}>
          <button type="button" onClick={prev} disabled={index === 0 && b === 0 && !onExit} aria-label="이전">
            ‹
          </button>
          <span>
            {index + 1} / {slides.length}
          </span>
          <button type="button" onClick={next} disabled={index + 1 === slides.length && b >= slide.builds && !onExit} aria-label="다음">
            ›
          </button>
        </div>
      </div>
    </div>
  );
}
