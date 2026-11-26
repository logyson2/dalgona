/* File: frontend/projects/dalgona_frontend/stats.tsx */
"use client";

/* 수업이 끝난 뒤 학생 참여 통계 (선생님만). 백엔드 /participation 을 읽어 단계별로 묶어 보여 준다. */

import { useEffect, useMemo, useState } from "react";
import { apiBase } from "../../lib/api";
import { buildStages } from "./stages";
import styles from "./dalgona.module.css";

const REFRESH_MS = 5000;
const OK_RATIO = 0.1; // 머문 시간 중 이탈이 이 비율 이하면 '집중'
const WARN_RATIO = 0.3; // 이 비율을 넘으면 '자주 벗어남'
const MIN_PRESENT_SEC = 5; // 이보다 짧게 머문 단계는 판단하지 않는다

interface FocusLog {
  present: number;
  away: number;
  leaves: number;
}

interface StudentRow {
  nickname: string;
  group: number | null;
  away_now: boolean;
  votes: Record<string, string>;
  submitted: Record<string, number>;
  progress: string[];
  focus: Record<string, FocusLog>;
}

// 표의 칸: 단계들을 묶는다
const BUCKETS = [
  { id: "game", label: "달고나 게임", match: (s: string) => s === "intro", acts: [] as string[] },
  { id: "act1", label: "활동 1", match: (s: string) => s === "act1", acts: ["act1"] },
  { id: "act2", label: "활동 2", match: (s: string) => s === "act2", acts: ["act2"] },
  { id: "act3", label: "활동 3", match: (s: string) => s === "act3", acts: ["act3-90", "act3-120", "act3-30"] },
  { id: "ppt", label: "설명(PPT)", match: (s: string) => s.startsWith("ppt"), acts: [] as string[] },
];

function sumFocus(row: StudentRow, match: (step: string) => boolean): FocusLog {
  const out = { present: 0, away: 0, leaves: 0 };
  Object.entries(row.focus).forEach(([step, log]) => {
    if (!match(step)) return;
    out.present += log.present;
    out.away += log.away;
    out.leaves += log.leaves;
  });
  return out;
}

const seconds = (s: number) => (s >= 60 ? `${Math.floor(s / 60)}분 ${s % 60}초` : `${s}초`);

function toneOf(log: FocusLog): string {
  if (log.present < MIN_PRESENT_SEC) return "";
  const ratio = log.away / log.present;
  return ratio <= OK_RATIO ? styles.statOk : ratio <= WARN_RATIO ? styles.statWarn : styles.statBad;
}

function verdict(log: FocusLog): string {
  if (log.present < MIN_PRESENT_SEC) return "기록 부족";
  const ratio = log.away / log.present;
  return ratio <= OK_RATIO ? "집중" : ratio <= WARN_RATIO ? "가끔 벗어남" : "자주 벗어남";
}

export function Participation({ code, token }: { code: string; token: string }) {
  const [rows, setRows] = useState<StudentRow[] | null>(null);
  const [error, setError] = useState("");
  const stages = useMemo(() => buildStages(code), [code]);

  useEffect(() => {
    let on = true;
    const load = async () => {
      try {
        const res = await fetch(`${apiBase}/dalgona/rooms/${code}/participation`, { headers: { "X-Dalgona-Token": token } });
        if (!res.ok) throw new Error(String(res.status));
        const data = (await res.json()) as { students: StudentRow[] };
        if (on) {
          setRows(data.students);
          setError("");
        }
      } catch {
        if (on) setError("통계를 불러오지 못했어요. 잠시 뒤 다시 시도해요.");
      }
    };
    load();
    const id = window.setInterval(load, REFRESH_MS);
    return () => {
      on = false;
      window.clearInterval(id);
    };
  }, [code, token]);

  const correctOf = (row: StudentRow) =>
    stages.filter((stage, i) => stage.options.find((o) => o.correct)?.id === row.votes[String(i)]).length;
  const sorted = [...(rows ?? [])].sort((a, b) => (a.group ?? 99) - (b.group ?? 99) || a.nickname.localeCompare(b.nickname));
  const all = () => true;
  const total = sorted.length;
  const answered = sorted.reduce((sum, r) => sum + Object.keys(r.votes).length, 0);
  const submittedCount = (acts: string[]) => sorted.filter((r) => acts.some((a) => r.submitted[a])).length;
  // 작도를 끝까지 했거나 제출했으면 참여로 본다 (활동 3은 종이에 그리므로 프로그램을 쓴 학생만 잡힌다)
  const joinedCount = (acts: string[]) => sorted.filter((r) => acts.some((a) => r.submitted[a] || r.progress.includes(a))).length;
  const focused = sorted.filter((r) => verdict(sumFocus(r, all)) === "집중").length;

  return (
    <div className={styles.root}>
      <section className={styles.stats2}>
        <h2>학생 참여 통계</h2>
        {error && (
          <p className={styles.error} role="alert">
            {error}
          </p>
        )}
        <div className={styles.statCards}>
          <div>
            <b>{total}명</b>
            <span>참여</span>
          </div>
          <div>
            <b>{total ? Math.round((answered / (total * stages.length)) * 100) : 0}%</b>
            <span>게임 응답률</span>
          </div>
          <div>
            <b>
              {submittedCount(["act1"])} / {total}
            </b>
            <span>활동 1 제출</span>
          </div>
          <div>
            <b>
              {submittedCount(["act2"])} / {total}
            </b>
            <span>활동 2 제출</span>
          </div>
          <div>
            <b>
              {joinedCount(["act3-90", "act3-120", "act3-30"])} / {total}
            </b>
            <span>활동 3 프로그램 참여</span>
          </div>
          <div>
            <b>
              {focused} / {total}
            </b>
            <span>집중</span>
          </div>
        </div>
        {rows && total === 0 ? (
          <p className={styles.muted}>아직 들어온 학생이 없어요.</p>
        ) : (
          <div className={styles.statTableWrap}>
            <table className={styles.statTable}>
              <thead>
                <tr>
                  <th>모둠</th>
                  <th>이름</th>
                  {BUCKETS.map((b) => (
                    <th key={b.id}>{b.label}</th>
                  ))}
                  <th>전체</th>
                </tr>
              </thead>
              <tbody>
                {sorted.map((row) => {
                  const overall = sumFocus(row, all);
                  return (
                    <tr key={row.nickname}>
                      <td>{row.group ?? "-"}</td>
                      <td className={styles.statName}>
                        {row.nickname}
                        {row.away_now && <small>자리 비움</small>}
                      </td>
                      {BUCKETS.map((b) => {
                        const log = sumFocus(row, b.match);
                        const count = b.acts.reduce((sum, a) => sum + (row.submitted[a] ?? 0), 0);
                        const drew = b.acts.some((a) => row.progress.includes(a));
                        return (
                          <td key={b.id} className={toneOf(log)}>
                            {b.id === "game" && (
                              <b>
                                응답 {Object.keys(row.votes).length}/{stages.length} · 정답 {correctOf(row)}
                              </b>
                            )}
                            {b.acts.length > 0 && <b>{count ? `제출 ${count}` : drew ? "작도만 하고 미제출" : b.id === "act3" ? "프로그램 안 씀" : "미참여"}</b>}
                            <span>{log.present < MIN_PRESENT_SEC ? "-" : log.leaves || log.away ? `이탈 ${log.leaves}회 · ${seconds(log.away)}` : "이탈 없음"}</span>
                          </td>
                        );
                      })}
                      <td className={toneOf(overall)}>
                        <b>{verdict(overall)}</b>
                        <span>이탈 {seconds(overall.away)}</span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <p className={styles.muted}>
          이탈은 탭 전환·화면 잠김·창 닫기만 셉니다(3초 미만 제외). 화면을 켜 둔 채 딴 곳을 보는 것은 알 수 없어요. 판정은 머문 시간 중 이탈 비율입니다: 10% 이하 집중, 30% 이하 가끔 벗어남, 그 이상 자주 벗어남.
        </p>
      </section>
    </div>
  );
}
