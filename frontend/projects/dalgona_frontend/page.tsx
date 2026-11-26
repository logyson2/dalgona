/* File: frontend/projects/dalgona_frontend/page.tsx */
"use client";

import {
  Dispatch,
  FormEvent,
  MutableRefObject,
  SetStateAction,
  RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { QRCodeSVG } from "qrcode.react";
import { apiBase } from "../../lib/api";
import { buildStages, discPiece, Stage, starPiece } from "./stages";
import { Piece, toPath } from "./piece";
import { Deck, DeckId } from "./slides";
import { Participation } from "./stats";
import styles from "./dalgona.module.css";

const RETRY_MS = 1500;
const POLL_TIMEOUT_SEC = 10; // 롱폴링 한 번의 최대 대기. 서버는 이 간격의 1.5배 동안 요청이 없으면 자리 비움으로 본다
const SESSION_KEY = "dalgona_session";
const HOST_KEY = "dalgona_host"; // 선생님 방은 탭을 닫아도 다시 열 수 있게 localStorage 에도 둔다
const SESSION_EVENT = "dalgona-session";
const LEADERBOARD_SIZE = 10;
// 모의수업용 더미 학생 이름. 방에 이 수만큼 채운다.
const DEMO_NAMES = ["지민", "서준", "하은", "도윤", "수아", "예준", "지우", "시우", "하린", "민준", "아윤", "은우"];
const DEMO_CORRECT_RATE = 0.6;
const COUNTDOWN_STEP_MS = 500; // 3·2·1 숫자 하나가 보이는 시간. 서버의 COUNTDOWN_SEC(1.5초)과 맞춘다
const SPLIT_FLY_MS = 800; // 틀 조각이 보기로 날아가는 시간(CSS transition 과 같다)
const SPLIT_SETTLE_MS = 300; // 포개진 걸 잠깐 보여 준 뒤 결과를 띄운다
// 활동 1~3 페이지와 글자 하나까지 같은 주소여야 한다: 그래야 수업 페이지에서 받은 폰트 CSS가 캐시돼 활동 iframe 이 바로 뜬다
const FONTS_URL =
  "https://fonts.googleapis.com/css2?family=Gowun+Batang:wght@700&family=IBM+Plex+Sans+KR:wght@400;500;700&family=STIX+Two+Text:ital,wght@1,500;1,700&display=swap";

type Phase = "lobby" | "voting" | "revealed" | "finished";

interface Session {
  code: string;
  token: string;
}

interface RoomState {
  code: string;
  role: "host" | "player" | "none";
  phase: Phase;
  stage_index: number;
  player_count: number;
  active_count: number;
  vote_count: number;
  nicknames?: string[];
  away_names?: string[];
  nickname?: string;
  group?: number | null; // 들어올 때 자동 배정된 모둠 (활동 페이지에서 바꿀 수 있다)
  my_votes?: Record<string, string>;
  tallies?: Record<string, number>;
  results?: { nickname: string; votes: Record<string, string> }[];
  step?: string;
  ssa?: string;
  countdown_ms?: number;
  version?: number;
}

// 탭이 살아 있는 동안만 입장 정보를 둔다. 새로고침은 이어지고, 새로 열면 처음부터 시작한다.
function loadSession(): Session | null {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    return raw ? (JSON.parse(raw) as Session) : null;
  } catch {
    return null;
  }
}

function loadHostSession(): Session | null {
  try {
    const raw = localStorage.getItem(HOST_KEY);
    return raw ? (JSON.parse(raw) as Session) : null;
  } catch {
    return null;
  }
}

function saveHostSession(session: Session | null) {
  try {
    if (session) localStorage.setItem(HOST_KEY, JSON.stringify(session));
    else localStorage.removeItem(HOST_KEY);
  } catch {
    // 저장이 막혀 있으면 다시 열기만 못 한다
  }
}

function saveSession(session: Session | null) {
  try {
    if (session) sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
    else sessionStorage.removeItem(SESSION_KEY);
  } catch {
    // 저장이 막힌 브라우저에서는 새로고침 때 다시 입장하면 된다
  }
  window.dispatchEvent(new Event(SESSION_EVENT));
}

// 학생이 QR로 들어오는 주소. 방마다 다르고 같은 방에서는 늘 같다
const joinUrl = (code: string) => `${window.location.origin}/dalgona?room=${code}`;

// 탭을 닫거나 숨길 때 서버에 "나간다"고 알린다. 이 순간에는 sendBeacon 만 믿을 수 있고 헤더를 못 붙여 토큰을 본문으로 보낸다.
function sendLeave(session: Session) {
  try {
    navigator.sendBeacon(`${apiBase}/dalgona/rooms/${session.code}/leave`, session.token);
  } catch {
    // 못 보내면 서버가 요청 없음으로 자리 비움을 잡는다
  }
}

// 선생님이 방을 연다. 탭을 닫아도 다시 열 수 있게 localStorage 에도 둔다
async function createRoomSession(): Promise<Session> {
  const room = await api<{ code: string; host_token: string }>("/rooms", undefined, {});
  const session = { code: room.code, token: room.host_token };
  saveHostSession(session);
  return session;
}

const postStep = (session: Session, step: StepId, ssa: SsaId) =>
  api(`/rooms/${session.code}/step`, session.token, { step, ssa }).catch(() => null);

const API_TIMEOUT_MS = 8000; // 휴대폰에서 멈춘 요청을 브라우저가 1~2분 붙들지 않게 끊고 다시 시도한다

async function api<T>(path: string, token?: string, body?: unknown, timeoutMs = API_TIMEOUT_MS): Promise<T> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  let response: Response;
  try {
    response = await fetch(`${apiBase}/dalgona${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        ...(token ? { "X-Dalgona-Token": token } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (error) {
    throw Object.assign(new Error(controller.signal.aborted ? "응답이 없어요." : "연결하지 못했어요."), { status: 0, cause: error });
  } finally {
    window.clearTimeout(timer);
  }
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    const detail = typeof data?.detail === "string" ? data.detail : "요청을 처리하지 못했어요.";
    throw Object.assign(new Error(detail), { status: response.status });
  }
  return response.json() as Promise<T>;
}

function countCorrect(stages: Stage[], votes: Record<string, string> | undefined, opened: number): number {
  return stages
    .slice(0, opened)
    .filter((stage, index) => stage.options.find((o) => o.correct)?.id === votes?.[String(index)]).length;
}

// 점수에 들어가는 스테이지 수: 공개가 끝난 스테이지까지만 센다
function openedStages(state: RoomState): number {
  return state.phase === "lobby" ? 0 : state.phase === "voting" ? state.stage_index : state.stage_index + 1;
}

interface RankRow {
  rank: number;
  nickname: string;
  score: number;
}

// 전체 순위. 동점은 같은 순위다.
function leaderboard(stages: Stage[], state: RoomState): RankRow[] {
  const sorted = (state.results ?? [])
    .map((row) => ({ nickname: row.nickname, score: countCorrect(stages, row.votes, stages.length) }))
    .sort((a, b) => b.score - a.score || a.nickname.localeCompare(b.nickname));
  return sorted.map((row, i) => ({ ...row, rank: i > 0 && sorted[i - 1].score === row.score ? 0 : i + 1 }))
    .map((row, i, all) => ({ ...row, rank: row.rank || all.slice(0, i).reverse().find((r) => r.rank)?.rank || 1 }));
}

/* 틀. 공개할 때 넷으로 갈라져 보기 네 개로 동시에 날아가 포개 본다. 돌아오지 않고 보기 위에 남은 채로 결과가 나온다. */
interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

function MoldSplit({ stage, phase, stageIndex, containerRef, homeRef, cardRefs, onDone }: {
  stage: Stage;
  phase: Phase;
  stageIndex: number;
  containerRef: RefObject<HTMLDivElement>;
  homeRef: RefObject<HTMLDivElement>;
  cardRefs: MutableRefObject<(HTMLDivElement | null)[]>;
  onDone: () => void;
}) {
  const [out, setOut] = useState(false);
  const [flying, setFlying] = useState(false); // 날아가는 동안만 애니메이션. 포개진 뒤 화면 크기가 바뀌어 다시 재면 바로 붙는다
  const [home, setHome] = useState<Box | null>(null);
  const [cards, setCards] = useState<(Box | null)[]>([]);
  const doneRef = useRef(onDone);
  doneRef.current = onDone;

  useEffect(() => {
    if (phase !== "revealed") {
      setOut(false);
      return;
    }
    const timers = [
      window.setTimeout(() => {
        setOut(true);
        setFlying(true);
      }, 250),
      window.setTimeout(() => setFlying(false), 250 + SPLIT_FLY_MS + 100),
      window.setTimeout(() => doneRef.current(), 250 + SPLIT_FLY_MS + SPLIT_SETTLE_MS),
    ];
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, [phase, stageIndex]);

  const measure = useCallback(() => {
    const container = containerRef.current;
    if (!container || !homeRef.current) return;
    const c = container.getBoundingClientRect();
    const rel = (el: HTMLElement | null): Box | null => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { left: r.left - c.left, top: r.top - c.top, width: r.width, height: r.height };
    };
    setHome(rel(homeRef.current));
    setCards(stage.options.map((_, i) => rel(cardRefs.current[i])));
  }, [containerRef, homeRef, cardRefs, stage]);

  useLayoutEffect(() => {
    measure();
    // 글꼴이 늦게 와서 자리가 밀리는 경우를 한 번 더 잡는다
    const id = window.setTimeout(measure, 500);
    return () => window.clearTimeout(id);
  }, [measure, phase, stageIndex]);

  useEffect(() => {
    window.addEventListener("resize", measure);
    // 공개 뒤 득표수 줄이 생기면 카드가 커져 아래 줄(폰은 2열)이 밀린다. 보드 높이가 바뀔 때마다 다시 재서 조각이 달고나를 따라가게 한다
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => measure());
    if (containerRef.current) observer?.observe(containerRef.current);
    return () => {
      window.removeEventListener("resize", measure);
      observer?.disconnect();
    };
  }, [measure, containerRef]);

  if (!home) return null;
  const d = toPath(stage.mold);
  // 다음 스테이지로 넘어가 제자리로 돌아갈 때는 애니메이션 없이 바로 놓는다(돌아오는 연출은 없다)
  return (
    <>
      {stage.options.map((option, i) => {
        const box = out ? cards[i] : home;
        if (!box) return null;
        const tone = out ? (option.correct ? styles.moldOk : styles.moldBad) : "";
        const transform = out ? `rotate(${option.rotate}deg) scaleX(${option.flip ? -1 : 1})` : "rotate(0deg) scaleX(1)";
        return (
          <svg
            key={option.id}
            className={`${styles.mold} ${tone}`}
            viewBox="-8 -8 16 16"
            style={{ left: box.left, top: box.top, width: box.width, height: box.height, transition: out && flying ? undefined : "none" }}
            aria-hidden="true"
          >
            <path className={styles.moldBody} d={d} style={{ transform, transition: out && flying ? undefined : "none" }} />
          </svg>
        );
      })}
    </>
  );
}

function StageBoard({ state, stage, total, onVote, showCountdown }: {
  state: RoomState;
  stage: Stage;
  total: number;
  onVote?: (option: string) => void;
  showCountdown?: boolean;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const homeRef = useRef<HTMLDivElement>(null);
  const cardRefs = useRef<(HTMLDivElement | null)[]>([]);
  const [toured, setToured] = useState(false); // 틀 조각이 보기에 포개진 뒤 정답·득표수를 보인다
  const countdown = useCountdown(showCountdown && state.phase === "voting" ? state.countdown_ms : undefined);
  const revealed = state.phase === "revealed";
  const myVote = state.my_votes?.[String(state.stage_index)];
  const total_votes = Math.max(1, Object.values(state.tallies ?? {}).reduce((a, b) => a + b, 0));

  useEffect(() => {
    setToured(false);
  }, [state.stage_index, revealed]);

  return (
    <div className={styles.board} ref={containerRef}>
      <div className={styles.stageHead}>
        <p className={styles.stageNo}>
          스테이지 {state.stage_index + 1} / {total} · {stage.name}
        </p>
        <h2 className={styles.question}>이 틀로 찍은 달고나는 어느 것일까요?</h2>
      </div>
      <div className={styles.homeRow}>
        <div className={styles.home} ref={homeRef}>
          <Piece points={discPiece()} />
        </div>
      </div>
      <div className={styles.options}>
        {stage.options.map((option, index) => {
          const mine = myVote === option.id;
          const count = state.tallies?.[option.id] ?? 0;
          const classes = [
            styles.option,
            mine ? styles.mine : "",
            toured ? (option.correct ? styles.right : styles.wrong) : "",
          ].join(" ");
          const body = (
            <>
              <span className={styles.optionId}>{option.id}</span>
              <div
                className={styles.cookieBox}
                ref={(el) => {
                  cardRefs.current[index] = el;
                }}
              >
                <Piece points={option.points} />
              </div>
              {toured && (
                <span className={styles.result}>
                  <b className={styles.note}>{option.note}</b>
                  <span className={styles.barTrack}>
                    <span className={styles.bar} style={{ width: `${(count / total_votes) * 100}%` }} />
                  </span>
                  <span className={styles.count}>
                    {count}표{mine ? " · 내 선택" : ""}
                  </span>
                </span>
              )}
            </>
          );
          return onVote && state.phase === "voting" ? (
            <button key={option.id} type="button" className={classes} aria-pressed={mine} onClick={() => onVote(option.id)}>
              {body}
            </button>
          ) : (
            <div key={option.id} className={classes}>
              {body}
            </div>
          );
        })}
      </div>
      {countdown !== null && (
        <div className={styles.countdown} aria-live="assertive">
          <b key={countdown} className={countdown > 0 ? "" : styles.countdownDone}>{countdown > 0 ? countdown : "정답 확인!"}</b>
        </div>
      )}
      <MoldSplit
        stage={stage}
        phase={state.phase}
        stageIndex={state.stage_index}
        containerRef={containerRef}
        homeRef={homeRef}
        cardRefs={cardRefs}
        onDone={() => setToured(true)}
      />
    </div>
  );
}

function Results({ stages, state, me }: { stages: Stage[]; state: RoomState; me?: string }) {
  const rows = leaderboard(stages, state);
  const top = rows.slice(0, 3);
  const rest = rows.slice(3, LEADERBOARD_SIZE);
  const mine = me ? rows.find((r) => r.nickname === me) : undefined;
  if (mine && !rows.slice(0, LEADERBOARD_SIZE).includes(mine)) rest.push(mine);
  const best = Math.max(1, rows[0]?.score ?? 0);
  const average = rows.length ? (rows.reduce((sum, r) => sum + r.score, 0) / rows.length).toFixed(1) : "0";
  const podiumOrder = [top[1], top[0], top[2]];
  return (
    <section className={styles.results}>
      <p className={styles.stats}>
        {rows.length}명 참가 · {stages.length}문제 · 평균 {average}개
        {mine ? ` · 나는 ${mine.rank}위 (${mine.score}개)` : ""}
      </p>
      <div className={styles.ranking}>
        <div className={styles.podium}>
          {podiumOrder.map((row, i) =>
            row ? (
              <div key={row.nickname} className={`${styles.podiumCard} ${[styles.first, styles.second, styles.third][Math.min(row.rank, 3) - 1]} ${i === 1 ? styles.center : ""} ${row.nickname === me ? styles.meCard : ""}`}>
                <span className={styles.medal}>{row.rank}</span>
                <b className={styles.podiumName}>{row.nickname}</b>
                <span className={styles.podiumScore}>{row.score}개</span>
              </div>
            ) : (
              <div key={i} className={`${styles.podiumCard} ${styles.empty}`} />
            ),
          )}
        </div>
        <ol className={styles.rankList}>
          {rest.map((row) => (
            <li key={row.nickname} className={`${styles.rankRow} ${row.nickname === me ? styles.meRow : ""}`}>
              <span className={styles.rankNo}>{row.rank}</span>
              <span className={styles.rankName}>
                {row.nickname}
                <span className={styles.rankTrack}>
                  <span className={styles.rankBar} style={{ width: `${(row.score / best) * 100}%` }} />
                </span>
              </span>
              <b className={styles.rankScore}>{row.score}개</b>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

function HostView({ state, stages, session, onError, onReset, onDemo, onLeave }: {
  state: RoomState;
  stages: Stage[];
  session: Session;
  onError: (message: string) => void;
  onReset: () => void;
  onDemo: () => void;
  onLeave: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const advance = async () => {
    setBusy(true);
    try {
      const last = state.stage_index + 1 === stages.length;
      const to =
        state.phase === "lobby" || state.phase === "voting"
          ? { to_phase: state.phase === "lobby" ? "voting" : "revealed", to_stage: state.stage_index }
          : last
            ? { to_phase: "finished", to_stage: state.stage_index }
            : { to_phase: "voting", to_stage: state.stage_index + 1 };
      await api(`/rooms/${session.code}/advance`, session.token, {
        from_phase: state.phase,
        from_stage: state.stage_index,
        ...to,
      });
    } catch (error) {
      // 모두 투표해서 이미 자동 공개됐으면 다음 폴링이 화면을 맞춘다
      if ((error as { status?: number }).status !== 409) onError((error as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const last = stages.length - 1;
  const bar = (
    <div className={styles.hostBar}>
      <span />
      <span className={styles.hostButtons}>
        <button type="button" className={styles.secondary} disabled={state.phase === "lobby"} onClick={onReset}>
          게임 리셋
        </button>
        <button
          type="button"
          className={styles.secondary}
          disabled={state.phase === "finished" || state.stage_index === last}
          onClick={onDemo}
          title="모의수업용: 지금까지 투표는 두고 마지막 문제 앞까지 더미로 채운 뒤, 마지막 문제를 투표로 연다"
        >
          건너뛰기
        </button>
        <button type="button" className={styles.secondary} onClick={onLeave}>
          방 닫기
        </button>
      </span>
    </div>
  );

  if (state.phase === "lobby") {
    // 입장 QR 은 수업 의도·입장 단계와 탭 줄에 있으니 여기서는 인원과 시작 버튼만
    return (
      <>
        {bar}
        <section className={styles.lobby}>
          <div className={styles.lobbyInfo}>
            <p className={styles.eyebrow}>달고나 틀 맞히기 · 방 {state.code}</p>
            <p className={styles.joined}>
              {state.active_count}명 입장{state.away_names?.length ? ` · 자리 비움 ${state.away_names.length}명` : ""}
            </p>
            <div className={styles.names}>
              {state.nicknames?.map((name) => (
                <span key={name} className={state.away_names?.includes(name) ? styles.away : ""}>
                  {name}
                </span>
              ))}
            </div>
            <button type="button" className={styles.primary} disabled={busy} onClick={advance}>
              Start!
            </button>
          </div>
        </section>
      </>
    );
  }

  if (state.phase === "finished") {
    return (
      <>
        {bar}
        <Results stages={stages} state={state} />
      </>
    );
  }

  const stage = stages[state.stage_index];
  const isLast = state.stage_index + 1 === stages.length;
  return (
    <>
      {bar}
      <StageBoard state={state} stage={stage} total={stages.length} showCountdown />
      <div className={styles.controls}>
        {state.phase === "revealed" && <p className={styles.lessonText}>{stage.lesson}</p>}
        {state.phase === "voting" && (
          <p className={styles.joined}>
            {state.vote_count} / {state.active_count}명 투표 <span className={styles.muted}>· 화면을 보고 있는 학생이 모두 답하면 카운트다운 뒤 자동으로 정답을 확인해요</span>
          </p>
        )}
        <button type="button" className={styles.primary} disabled={busy} onClick={advance}>
          {state.phase === "voting" ? "정답 확인" : isLast ? "합동 알아보기" : "다음 스테이지"}
        </button>
      </div>
    </>
  );
}

function PlayerView({ state, stages, session, onState, onError }: {
  state: RoomState;
  stages: Stage[];
  session: Session;
  onState: (patch: Partial<RoomState>) => void;
  onError: (message: string) => void;
}) {
  const stageKey = String(state.stage_index);
  const vote = async (option: string) => {
    onState({ my_votes: { ...state.my_votes, [stageKey]: option } });
    try {
      await api(`/rooms/${session.code}/vote`, session.token, { option });
    } catch (error) {
      // 공개 직전에 눌렀으면(409) 다음 상태가 화면을 맞추니 문구를 띄우지 않는다
      if ((error as { status?: number }).status !== 409) onError((error as Error).message);
    }
  };

  const status = (
    <p className={styles.playerBar}>
      <b>{state.nickname}</b>
      <span>맞힌 개수 {countCorrect(stages, state.my_votes, openedStages(state))}</span>
    </p>
  );

  if (state.phase === "lobby") {
    return (
      <section className={styles.waiting}>
        {status}
        <div className={styles.hero}>
          <Piece points={starPiece()} />
        </div>
        <h2>{state.nickname} 입장 완료!</h2>
        {state.group ? <p className={styles.groupTag}>{state.group}모둠</p> : null}
        <p className={styles.muted}>선생님이 시작할 때까지 기다려 주세요.</p>
      </section>
    );
  }

  if (state.phase === "finished") {
    return (
      <>
        {status}
        <Results stages={stages} state={state} me={state.nickname} />
      </>
    );
  }

  const stage = stages[state.stage_index];
  const myVote = state.my_votes?.[stageKey];
  const answered = stage.options.find((o) => o.id === myVote);
  return (
    <>
      {status}
      {state.phase === "revealed" && (
        <div className={`${styles.verdict} ${myVote ? (answered?.correct ? styles.verdictOk : styles.verdictBad) : ""}`}>
          {myVote ? (answered?.correct ? "정답!" : "아쉬워요") : "투표하지 않았어요"}
        </div>
      )}
      <StageBoard state={state} stage={stage} total={stages.length} onVote={vote} />
      <p className={styles.lessonText}>
        {state.phase === "voting"
          ? myVote
            ? `${myVote}에 투표했어요. 공개 전까지 바꿀 수 있어요.`
            : "달고나를 하나 골라 투표하세요."
          : `${myVote ? (answered?.correct ? "정답이에요! " : "아쉬워요. ") : "이번엔 투표하지 않았어요. "}${stage.lesson}`}
      </p>
    </>
  );
}

// 방 상태를 롱폴링으로 받는다. 서버가 바뀔 때까지 기다렸다가 바로 응답하므로 선생님이 넘기면 거의 동시에 바뀐다.
function useRoom(
  session: Session | null,
  onGone: (message: string) => void,
): [RoomState | null, Dispatch<SetStateAction<RoomState | null>>] {
  const [state, setState] = useState<RoomState | null>(null);
  const goneRef = useRef(onGone);
  goneRef.current = onGone;

  useEffect(() => {
    if (!session) {
      setState(null);
      return;
    }
    let stopped = false;
    let version: number | undefined;
    let controller: AbortController | null = null;
    // 화면이 숨겨지면(탭 전환·화면 잠김) 요청을 멈추고 서버에 자리 비움을 알린다. 다시 보이면 바로 이어 받는다.
    // 서버는 공용 미들웨어 때문에 끊긴 연결을 스스로 알아채지 못하므로 이 신호가 자리 비움 판정의 주된 수단이다.
    const waitVisible = () =>
      new Promise<void>((resolve) => {
        if (!document.hidden) return resolve();
        const onShow = () => {
          if (document.hidden) return;
          document.removeEventListener("visibilitychange", onShow);
          resolve();
        };
        document.addEventListener("visibilitychange", onShow);
      });
    const onHide = () => {
      if (!document.hidden) return;
      sendLeave(session);
      controller?.abort();
    };
    const onPageHide = () => sendLeave(session);
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", onPageHide);
    const run = async () => {
      while (!stopped) {
        await waitVisible();
        if (stopped) return;
        controller = new AbortController();
        // 서버 대기(10초)보다 조금 길게 기다려 보고 응답이 없으면 끊고 바로 다시 묻는다
        const poll = controller;
        let stalled = false;
        const stallTimer = window.setTimeout(() => {
          stalled = true;
          poll.abort();
        }, (POLL_TIMEOUT_SEC + 5) * 1000);
        try {
          const params = new URLSearchParams({ timeout: String(POLL_TIMEOUT_SEC) });
          if (version !== undefined) params.set("wait", String(version));
          const res = await fetch(`${apiBase}/dalgona/rooms/${session.code}/state?${params}`, {
            headers: { "X-Dalgona-Token": session.token },
            signal: controller.signal,
          });
          if (stopped) return;
          if (res.status === 404) {
            goneRef.current("방이 닫혔어요. 다시 입장해 주세요.");
            return;
          }
          if (!res.ok) throw new Error(String(res.status));
          const next = (await res.json()) as RoomState;
          if (stopped) return;
          if (next.role === "none") {
            goneRef.current("");
            return;
          }
          version = next.version;
          setState(next);
        } catch {
          if (stopped) return;
          if (stalled) continue; // 응답이 없어 끊은 것: 바로 다시 묻는다
          if (controller.signal.aborted) continue; // 화면이 숨겨져 끊은 것: 다시 보일 때까지 기다린다
          // 교실 와이파이가 잠깐 끊겨도 잠시 뒤 다시 붙는다
          await new Promise((r) => window.setTimeout(r, RETRY_MS));
        } finally {
          window.clearTimeout(stallTimer);
        }
      }
    };
    run();
    return () => {
      stopped = true;
      controller?.abort();
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", onPageHide);
    };
  }, [session]);

  return [state, setState];
}

// 서버가 준 남은 시간으로 3·2·1을 센다(숫자 하나에 COUNTDOWN_STEP_MS). 폴링마다 값이 와도 마감 시각은 한 번만 잡는다.
function useCountdown(ms: number | undefined): number | null {
  const [left, setLeft] = useState<number | null>(null);
  const deadline = useRef<number | null>(null);
  useEffect(() => {
    if (ms === undefined) {
      deadline.current = null;
      setLeft(null);
      return;
    }
    const next = Date.now() + ms;
    if (deadline.current === null || Math.abs(deadline.current - next) > 250) deadline.current = next;
    const tick = () => setLeft(Math.max(0, Math.ceil(((deadline.current ?? 0) - Date.now()) / COUNTDOWN_STEP_MS)));
    tick();
    const id = window.setInterval(tick, 100);
    return () => window.clearInterval(id);
  }, [ms]);
  return left;
}

/* 수업 단계. PPT 는 slides.tsx 의 칠판 슬라이드, 도입은 달고나 게임, 활동 1~3은 public/dalgona 의 작도 활동 페이지다. */
const STEPS = [
  { id: "brief", label: "수업 의도", title: "수업 개요 · 설계 의도", deck: "brief" as DeckId },
  { id: "join", label: "입장", title: "입장 QR" },
  { id: "ppt0", label: "PPT 0", title: "인사 · 지난 시간", deck: "ppt0" as DeckId },
  { id: "intro", label: "도입", title: "달고나 틀 맞히기" },
  { id: "ppt1", label: "PPT 1", title: "합동의 뜻 · 기호 · 합동 조건", deck: "ppt1" as DeckId },
  { id: "act1", label: "활동 1", title: "작도 조건과 합동 조건", file: "act1.html" },
  { id: "ppt2", label: "PPT 2", title: "추측 세우기", deck: "ppt2" as DeckId },
  { id: "act2", label: "활동 2", title: "세 각의 크기 (AAA)", file: "act2.html" },
  { id: "ppt3", label: "PPT 3", title: "추측 수정 · 활동 3 안내", deck: "ppt3" as DeckId },
  { id: "act3", label: "활동 3", title: "두 변과 한 각 (SSA)" },
  { id: "ppt4", label: "정리", title: "추측 개선 · 정리 · 숙제", deck: "ppt4" as DeckId },
  { id: "stats", label: "참여 통계", title: "학생 참여 통계" },
] as const;
type StepId = (typeof STEPS)[number]["id"];

// 활동 3은 지도안 순서대로 직각 → 둔각 → 예각
const SSA_TASKS = [
  { id: "90", label: "(1) 직각 90°", file: "act3-90.html" },
  { id: "120", label: "(2) 둔각 120°", file: "act3-120.html" },
  { id: "30", label: "(3) 예각 30°", file: "act3.html" },
] as const;
type SsaId = (typeof SSA_TASKS)[number]["id"];

const stepOf = (id: string | undefined): StepId => STEPS.find((s) => s.id === id)?.id ?? "brief";

// 수업 전체를 PPT 처럼 ← → 로 넘기는 순서. 활동 3은 (1) 직각 → (2) 둔각 → (3) 예각
const SEQUENCE: { step: StepId; ssa: SsaId }[] = STEPS.flatMap((s): { step: StepId; ssa: SsaId }[] =>
  s.id === "act3" ? SSA_TASKS.map((t) => ({ step: s.id, ssa: t.id })) : [{ step: s.id, ssa: "90" }],
);
const ssaOf = (id: string | undefined): SsaId => SSA_TASKS.find((t) => t.id === id)?.id ?? "90";

function readStep(): { step: StepId; ssa: SsaId } {
  const params = new URLSearchParams(window.location.search);
  // 주소에 단계가 없으면 수업 의도부터. QR 로 들어온 학생(?room=)은 입장 화면이 있는 도입으로
  return { step: stepOf(params.get("step") ?? (params.get("room") ? "intro" : undefined)), ssa: ssaOf(params.get("ssa") ?? undefined) };
}

function writeStep(step: StepId, ssa: SsaId, replace = false) {
  // room 같은 다른 파라미터는 그대로 두고 단계만 바꾼다.
  // 학생 화면이 선생님을 따라갈 때는 replace: 단계마다 히스토리가 쌓여 뒤로가기가 단계를 어긋나게 하지 않도록
  const params = new URLSearchParams(window.location.search);
  if (step === "brief") params.delete("step");
  else params.set("step", step);
  if (step === "act3" && ssa !== "90") params.set("ssa", ssa);
  else params.delete("ssa");
  const query = params.toString();
  const url = `${window.location.pathname}${query ? `?${query}` : ""}`;
  if (replace) window.history.replaceState(null, "", url);
  else window.history.pushState(null, "", url);
}

// 활동 페이지에 방 코드·토큰·백엔드 주소를 넘겨 결과가 선생님 비교판으로 모이게 한다.
// 활동 3(SSA)은 demo=1: (1) 직각은 작도 화면 → 2모둠 → 전체, (2) 둔각·(3) 예각은 full=1 로 전체가 채워진 비교판으로 바로
const isSsa = (file: string) => file.startsWith("act3");
function activityUrl(file: string, session: Session | null): string {
  const params = new URLSearchParams();
  if (session) {
    params.set("room", session.code);
    params.set("token", session.token);
    params.set("api", apiBase);
    params.set("act", file === "act3.html" ? "act3-30" : file.replace(".html", ""));
  }
  if (isSsa(file)) {
    params.set("demo", "1");
    if (file !== "act3-90.html") params.set("full", "1"); // (2) 둔각·(3) 예각은 전체가 채워진 비교판으로 바로
  }
  const query = params.toString();
  return `/dalgona/${file}${query ? `?${query}` : ""}`;
}

export default function DalgonaLesson() {
  const [step, setStep] = useState<StepId>("intro");
  const [ssa, setSsa] = useState<SsaId>("90");
  const [session, setSession] = useState<Session | null>(null);
  const [notice, setNotice] = useState("");
  const [arrivedByQr, setArrivedByQr] = useState(false);
  const [ready, setReady] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);
  const [entryDir, setEntryDir] = useState<1 | -1>(1); // ← 로 돌아온 PPT 는 마지막 장부터 보인다
  const current = useRef({ step, ssa });
  current.current = { step, ssa };
  const leave = useCallback((message: string) => {
    saveSession(null);
    setNotice(message);
    // 방이 사라졌으면 활동·PPT 단계에 남아 있지 않고 입장 화면으로 돌아간다 (활동 페이지가 방 없이 열리면 결과가 그 기기에만 남는다)
    setStep("intro");
    setSsa("90");
    writeStep("intro", "90", true);
  }, []);
  const [state, setState] = useRoom(session, leave);
  const role = state?.role ?? "none";
  const live = useRef({ session, role }); // popstate 핸들러가 최신 세션·역할을 보도록
  live.current = { session, role };

  useEffect(() => {
    if (session) setNotice("");
  }, [session]);

  useEffect(() => {
    const apply = () => {
      const now = readStep();
      setStep(now.step);
      setSsa(now.ssa);
      // 선생님이 브라우저 뒤로가기·앞으로가기로 단계를 옮겨도 학생 화면이 따라가게 한다
      if (live.current.session && live.current.role === "host") postStep(live.current.session, now.step, now.ssa);
    };
    const syncSession = () => setSession(loadSession());
    apply();
    // QR로 들어온 방이 이전 입장 정보와 다르면 처음부터
    const room = new URLSearchParams(window.location.search).get("room");
    const saved = loadSession();
    if (room && saved && saved.code !== room) saveSession(null);
    setArrivedByQr(!!room);
    syncSession();
    setReady(true);
    window.addEventListener("popstate", apply);
    window.addEventListener(SESSION_EVENT, syncSession);
    if (!document.querySelector(`link[href="${FONTS_URL}"]`)) {
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = FONTS_URL;
      document.head.appendChild(link);
    }
    return () => {
      window.removeEventListener("popstate", apply);
      window.removeEventListener(SESSION_EVENT, syncSession);
    };
  }, []);

  // 선생님이 방을 다시 열었을 때는 학생들이 보고 있는 단계로 맞춘다 (방마다 처음 한 번만)
  const adopted = useRef<string | null>(null);
  // 이 탭에서 방을 만들면 서버 단계(intro)를 가져오는 게 아니라 지금 보는 단계를 서버에 올린다
  const onCreate = useCallback((created: Session) => {
    adopted.current = created.code;
    saveSession(created);
    postStep(created, current.current.step, current.current.ssa);
  }, []);
  useEffect(() => {
    if (!state || state.role !== "host" || adopted.current === state.code) return;
    adopted.current = state.code;
    const next = stepOf(state.step);
    const nextSsa = ssaOf(state.ssa);
    if (next !== current.current.step || nextSsa !== current.current.ssa) {
      setStep(next);
      setSsa(nextSsa);
      writeStep(next, nextSsa, true);
    }
  }, [state]);

  // 학생 화면은 선생님이 보는 단계를 따라간다
  useEffect(() => {
    if (!state || state.role !== "player") return;
    const next = stepOf(state.step);
    const nextSsa = ssaOf(state.ssa);
    if (next !== current.current.step || nextSsa !== current.current.ssa) {
      setStep(next);
      setSsa(nextSsa);
      writeStep(next, nextSsa, true);
    }
  }, [state]);

  const go = (nextStep: StepId, nextSsa: SsaId = ssa, dir: 1 | -1 = 1) => {
    frameReady.current = false;
    setEntryDir(dir);
    setStep(nextStep);
    setSsa(nextSsa);
    writeStep(nextStep, nextSsa);
    if (session && role === "host") postStep(session, nextStep, nextSsa);
  };

  // PPT 든 활동이든 ← → 로 다음·이전 단계. PPT 는 장·빌드를 다 넘긴 뒤(Deck 의 onExit), 활동 iframe 은 postMessage 로 화살표 키를 올려 보낸다
  const moveRef = useRef<(dir: 1 | -1) => void>(() => {});
  const frameReady = useRef(false); // 활동 페이지가 켜져서 화살표 키를 받을 수 있는지. 아니면 수업 페이지가 직접 넘긴다
  moveRef.current = (dir) => {
    if (role === "player" || arrivedByQr) return;
    const i = SEQUENCE.findIndex((p) => p.step === step && (step !== "act3" || p.ssa === ssa));
    const target = SEQUENCE[i + dir];
    if (target) go(target.step, target.ssa, dir);
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
      const info = STEPS.find((s) => s.id === current.current.step);
      if (info && "deck" in info) return; // PPT 는 Deck 가 직접 받는다
      if (info?.id === "act3" && frameReady.current) {
        // 활동 3은 활동 페이지가 먼저 받는다(작도 화면 → 2모둠 → 전체). 처리하지 않으면 dalgona-nav 로 돌려준다.
        // 페이지가 아직 뜨는 중이면(과제가 바뀐 직후) 키를 버리지 않고 바로 다음으로 간다
        e.preventDefault();
        document.querySelector("iframe")?.contentWindow?.postMessage({ type: "dalgona-key", dir: e.key === "ArrowRight" ? 1 : -1 }, window.location.origin);
        return;
      }
      const t = e.target as HTMLElement | null;
      if (t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable)) return;
      e.preventDefault();
      moveRef.current(e.key === "ArrowRight" ? 1 : -1);
    };
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== window.location.origin) return;
      const d = e.data as { type?: string; dir?: number } | null;
      if (d && d.type === "dalgona-ready") frameReady.current = true;
      if (d && d.type === "dalgona-nav" && (d.dir === 1 || d.dir === -1)) moveRef.current(d.dir);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("message", onMessage);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("message", onMessage);
    };
  }, []);

  if (!ready) return <div className={styles.lesson} />;

  const stepInfo = STEPS.find((s) => s.id === step) ?? STEPS[0];
  const file = step === "act3" ? SSA_TASKS.find((t) => t.id === ssa)?.file : "file" in stepInfo ? stepInfo.file : undefined;
  const subtitle = step === "act3" ? `${stepInfo.title} ${SSA_TASKS.find((t) => t.id === ssa)?.label ?? ""}` : stepInfo.title;

  return (
    <div className={styles.lesson}>
      {role === "player" || (arrivedByQr && role !== "host") ? null : (
        <nav className={styles.steps} aria-label="수업 단계">
          {STEPS.map((s) => (
            <button
              key={s.id}
              type="button"
              className={styles.step}
              aria-current={s.id === step ? "page" : undefined}
              onClick={() => go(s.id)}
            >
              <b>{s.label}</b>
            </button>
          ))}
          {step === "act3" && (
            <span className={styles.subSteps} role="group" aria-label="SSA 과제">
              {SSA_TASKS.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  className={styles.subStep}
                  aria-pressed={t.id === ssa}
                  onClick={() => go("act3", t.id)}
                >
                  {t.label}
                </button>
              ))}
            </span>
          )}
          {session && role === "host" && state ? (
            // 입장 QR 을 늘 띄워 둔다: 늦게 온 학생이나 끊긴 학생이 어느 단계에서든 들어올 수 있게. 누르면 크게 보인다.
            // PPT 단계는 슬라이드 안에 QR 이 있으니 탭 줄에는 방 코드·인원만 둔다
            <button type="button" className={styles.navRoom} onClick={() => setQrOpen(true)} title="입장 QR 크게 보기">
              {"deck" in stepInfo ? null : (
                <span className={styles.navQr}>
                  <QRCodeSVG value={joinUrl(session.code)} size={60} marginSize={1} />
                </span>
              )}
              <span>
                방 <b>{session.code}</b>
                <br />
                {state.active_count}명{state.away_names && state.away_names.length > 0 ? ` · 자리 비움 ${state.away_names.length}` : ""}
              </span>
            </button>
          ) : null}
        </nav>
      )}
      {file ? (
        <iframe
          key={`${file}:${session?.code ?? ""}`}
          src={activityUrl(file, session)}
          className={styles.frame}
          title={`${stepInfo.label} ${stepInfo.title}`}
        />
      ) : "deck" in stepInfo ? (
        role === "player" ? (
          step === "brief" ? (
            <div className={styles.slidesEmpty}>
              <h2>{state?.nickname} 입장 완료!</h2>
              {state?.group ? <p className={styles.groupTag}>{state.group}모둠</p> : null}
              <p className={styles.muted}>선생님이 시작할 때까지 기다려 주세요.</p>
            </div>
          ) : (
            <div className={styles.slidesEmpty}>
              <p className={styles.eyebrow}>{stepInfo.label} · {stepInfo.title}</p>
              <h2>선생님 화면을 보세요</h2>
            </div>
          )
        ) : (
          <Deck
            key={stepInfo.deck}
            id={stepInfo.deck}
            startAtEnd={entryDir === -1}
            onExit={(dir) => moveRef.current(dir)}
            qr={session && role === "host" ? { url: joinUrl(session.code), code: session.code } : undefined}
            onQrClick={() => setQrOpen(true)}
            onCreateRoom={session ? undefined : () => createRoomSession().then(onCreate).catch((err) => setNotice((err as Error).message))}
          />
        )
      ) : step === "stats" ? (
        session && role === "host" ? (
          <Participation code={session.code} token={session.token} />
        ) : (
          <div className={styles.slidesEmpty}>
            <h2>{role === "player" ? "수고하셨습니다!" : "방을 만든 선생님만 볼 수 있어요"}</h2>
          </div>
        )
      ) : step === "join" ? (
        role === "player" ? (
          <div className={styles.slidesEmpty}>
            <h2>{state?.nickname} 입장 완료!</h2>
            {state?.group ? <p className={styles.groupTag}>{state.group}모둠</p> : null}
            <p className={styles.muted}>선생님이 시작할 때까지 기다려 주세요.</p>
          </div>
        ) : (
          <JoinBoard session={session} state={state} onCreate={onCreate} />
        )
      ) : (
        <DalgonaGame session={session} state={state} setState={setState} notice={notice} onCreate={onCreate} />
      )}
      {qrOpen && session && (
        <div className={styles.qrOverlay} role="dialog" aria-label="입장 QR" onClick={() => setQrOpen(false)}>
          <div className={styles.qr}>
            <QRCodeSVG value={joinUrl(session.code)} size={480} marginSize={2} title="입장 QR 코드" />
          </div>
          <p className={styles.code}>{session.code}</p>
          <p className={styles.muted}>{joinUrl(session.code)} · 아무 곳이나 누르면 닫혀요</p>
        </div>
      )}
    </div>
  );
}

/* 입장 단계: 수업을 열기 전에 방을 만들어 입장 QR 을 크게 띄운다. 여기서 들어온 학생은 도입의 로비로 이어진다 */
function JoinBoard({ session, state, onCreate }: { session: Session | null; state: RoomState | null; onCreate: (s: Session) => void }) {
  const [error, setError] = useState("");
  const open = async () => {
    try {
      onCreate(await createRoomSession());
    } catch (err) {
      setError((err as Error).message);
    }
  };
  return (
    <div className={styles.root}>
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      <section className={styles.lobby}>
        {session && state?.role === "host" ? (
          <>
            <div className={styles.qr}>
              <QRCodeSVG value={joinUrl(session.code)} size={320} marginSize={2} title="입장 QR 코드" />
            </div>
            <div className={styles.lobbyInfo}>
              <p className={styles.eyebrow}>QR을 찍고 들어오세요</p>
              <p className={styles.code}>{session.code}</p>
              <p className={styles.muted}>{joinUrl(session.code)}</p>
              <p className={styles.joined}>
                {state.active_count}명 입장{state.away_names?.length ? ` · 자리 비움 ${state.away_names.length}명` : ""}
              </p>
              <div className={styles.names}>
                {state.nicknames?.map((name) => (
                  <span key={name} className={state.away_names?.includes(name) ? styles.away : ""}>
                    {name}
                  </span>
                ))}
              </div>
            </div>
          </>
        ) : (
          <div className={styles.landing}>
            <h1>삼각형의 합동</h1>
            <button type="button" className={`${styles.primary} ${styles.start}`} onClick={open}>
              방 만들기 · 입장 QR 띄우기
            </button>
          </div>
        )}
      </section>
    </div>
  );
}

function DalgonaGame({ session, state, setState, notice, onCreate }: {
  session: Session | null;
  state: RoomState | null;
  setState: Dispatch<SetStateAction<RoomState | null>>;
  notice: string;
  onCreate: (s: Session) => void;
}) {
  const [code, setCode] = useState("");
  const [fromQr, setFromQr] = useState(false);
  const [manualJoin, setManualJoin] = useState(false);
  const [nickname, setNickname] = useState("");
  const [error, setError] = useState("");
  const [sameName, setSameName] = useState(false);
  const [joining, setJoining] = useState(""); // 입장 버튼의 진행 상태
  const [hostSaved, setHostSaved] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  const stages = useMemo(() => (session ? buildStages(session.code) : []), [session]);

  // 단계가 넘어가면 지난 오류 문구는 지운다
  useEffect(() => setError(""), [state?.phase, state?.stage_index]);

  // QR로 들어오면 ?room= 코드가 채워져 있다
  useEffect(() => {
    const room = new URLSearchParams(window.location.search).get("room") ?? "";
    if (room) {
      setCode(room);
      setFromQr(true);
    }
    setHostSaved(loadHostSession());
    setReady(true);
  }, []);

  const start = (next: Session) => {
    setError("");
    saveSession(next);
  };

  const createRoom = async () => {
    try {
      setError("");
      onCreate(await createRoomSession());
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const reset = async () => {
    if (!session) return;
    try {
      setState(await api<RoomState>(`/rooms/${session.code}/reset`, session.token, {}));
    } catch (err) {
      setError((err as Error).message);
    }
  };

  // 모의수업용: 지금까지 투표는 그대로 두고, 마지막 문제 앞까지 빈 칸과 더미 학생을 랜덤으로 채운 뒤 마지막 문제를 투표로 연다
  const demo = async () => {
    if (!session || !state) return;
    const last = stages.length - 1;
    const names = new Set(state.nicknames ?? []);
    for (const name of DEMO_NAMES) {
      if (names.size >= DEMO_NAMES.length) break;
      names.add(name);
    }
    const votes: Record<string, Record<string, string>> = {};
    names.forEach((name) => {
      votes[name] = Object.fromEntries(
        stages.slice(0, last).map((stage, i) => {
          const wrong = stage.options.filter((o) => !o.correct);
          const pick = Math.random() < DEMO_CORRECT_RATE ? stage.options.find((o) => o.correct) : wrong[Math.floor(Math.random() * wrong.length)];
          return [String(i), pick?.id ?? "A"];
        }),
      );
    });
    try {
      setState(await api<RoomState>(`/rooms/${session.code}/demo`, session.token, { votes, last_stage: last }));
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const closeRoom = async () => {
    if (!session) return;
    await api(`/rooms/${session.code}/close`, session.token, {}).catch(() => null);
    saveHostSession(null);
    setHostSaved(null);
    saveSession(null);
  };

  // 선생님이 탭을 닫았다가 돌아왔을 때
  const reopen = async () => {
    if (!hostSaved) return;
    try {
      const st = await api<RoomState>(`/rooms/${hostSaved.code}/state`, hostSaved.token);
      if (st.role !== "host") throw new Error("이 방을 연 선생님 정보가 아니에요.");
      start(hostSaved);
    } catch (err) {
      saveHostSession(null);
      setHostSaved(null);
      setError((err as { status?: number }).status === 404 ? "그 방은 이미 닫혔어요." : (err as Error).message);
    }
  };

  const JOIN_TRIES = 3;
  const join = async (event: FormEvent | null, rejoin = false) => {
    event?.preventDefault();
    if (joining) return;
    setSameName(false);
    setError("");
    // 응답이 없으면(8초) 끊고 다시 시도한다. 이미 들어간 뒤 다시 보내면 같은 이름이라 409 가 오므로 그때는 이어받는다
    for (let attempt = 1; attempt <= JOIN_TRIES; attempt += 1) {
      setJoining(attempt === 1 ? "입장하는 중…" : `다시 시도 중 (${attempt}/${JOIN_TRIES})`);
      try {
        const joined = await api<{ player_token: string }>(`/rooms/${code.trim()}/join`, undefined, {
          nickname: nickname.trim(),
          rejoin: rejoin || attempt > 1,
        });
        setJoining("");
        start({ code: code.trim(), token: joined.player_token });
        return;
      } catch (err) {
        const status = (err as { status?: number }).status;
        if (status === 0 && attempt < JOIN_TRIES) continue;
        setJoining("");
        if ((err as Error).message === "SAME_NAME") setSameName(true);
        else setError(status === 0 ? "서버에 연결하지 못했어요. 와이파이나 데이터 연결을 확인하고 다시 눌러 주세요." : (err as Error).message);
        return;
      }
    }
  };

  if (!ready) return <div className={styles.root} />;

  let content;
  if (!session) {
    content =
      fromQr || manualJoin ? (
        <section className={styles.landing}>
          <h1>달고나 틀 맞히기</h1>
          <div className={styles.hero}>
            <Piece points={starPiece()} />
          </div>
          <form className={styles.joinForm} onSubmit={join}>
            {fromQr ? (
              <p className={styles.roomLabel}>방 {code}</p>
            ) : (
              <label>
                방 코드
                <input
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
                  inputMode="numeric"
                  maxLength={4}
                  placeholder="네 자리 숫자"
                  required
                />
              </label>
            )}
            <label>
              이름
              <input
                value={nickname}
                onChange={(e) => setNickname(e.target.value)}
                maxLength={12}
                placeholder="화면에 보일 이름"
                autoFocus
                required
              />
            </label>
            {sameName ? (
              <div className={styles.sameName}>
                <p>같은 이름이 이미 방에 있어요.</p>
                <button type="button" className={styles.primary} disabled={!!joining} onClick={() => join(null, true)}>
                  {joining || "내가 맞아요 · 다시 들어가기"}
                </button>
                <p className={styles.muted}>다른 사람이면 이름을 바꿔 입장하세요.</p>
              </div>
            ) : (
              <button type="submit" className={styles.primary} disabled={!!joining}>
                {joining || "입장하기"}
              </button>
            )}
          </form>
        </section>
      ) : (
        <section className={styles.landing}>
          <h1>달고나 틀 맞히기</h1>
          <div className={styles.hero}>
            <Piece points={starPiece()} />
          </div>
          <button type="button" className={`${styles.primary} ${styles.start}`} onClick={createRoom}>
            게임 시작하기
          </button>
          {hostSaved && (
            <button type="button" className={styles.secondary} onClick={reopen}>
              선생님: 방 {hostSaved.code} 다시 열기
            </button>
          )}
          <button type="button" className={styles.link} onClick={() => setManualJoin(true)}>
            학생: 코드로 입장
          </button>
        </section>
      );
  } else if (!state) {
    content = <p className={styles.muted}>방에 연결하는 중...</p>;
  } else if (state.role === "host") {
    content = (
      <HostView
        state={state}
        stages={stages}
        session={session}
        onError={setError}
        onReset={reset}
        onDemo={demo}
        onLeave={closeRoom}
      />
    );
  } else {
    content = (
      <PlayerView
        state={state}
        stages={stages}
        session={session}
        onState={(patch) => setState((current) => (current ? { ...current, ...patch } : current))}
        onError={setError}
      />
    );
  }

  return (
    <div className={styles.root}>
      {(error || notice) && (
        <p className={styles.error} role="alert">
          {error || notice}
        </p>
      )}
      {content}
    </div>
  );
}
