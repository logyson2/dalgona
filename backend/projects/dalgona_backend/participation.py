# File: backend/projects/dalgona_backend/participation.py
"""학생 참여 기록: 수업 단계별로 방에 있던 시간, 화면을 벗어난 시간·횟수, 제출 수.

메모리에만 있고 방과 함께 사라진다. "화면 이탈"은 탭 전환·화면 잠김·창 닫기만 뜻한다.
화면을 켜 둔 채 딴 곳을 보는 것은 알 수 없다.
"""

import time
from typing import Any

from fastapi import APIRouter, Header

from .rooms import DEMO_PREFIX, Room, get_room, lock, require_host

router = APIRouter()

MIN_LEAVE_SEC = 3  # 이보다 짧으면(새로고침 등) 이탈로 세지 않는다


def _real_tokens(room: Room) -> list[str]:
    return [t for t in room.nicknames if not t.startswith(DEMO_PREFIX)]


def _step_log(room: Room, token: str, step: str) -> dict[str, float]:
    return room.focus.setdefault(token, {}).setdefault(step, {"present": 0.0, "away": 0.0, "leaves": 0})


def _add_away(room: Room, token: str, duration: float, count_leave: bool) -> None:
    if duration < MIN_LEAVE_SEC and count_leave:
        return
    log = _step_log(room, token, room.step)
    log["away"] += duration
    if count_leave:
        log["leaves"] += 1


def note_joined(room: Room, token: str) -> None:
    room.joined_at.setdefault(token, time.time())


def note_away(room: Room, token: str) -> None:
    room.away_since.setdefault(token, (time.time(), True))


def note_back(room: Room, token: str) -> None:
    span = room.away_since.pop(token, None)
    if span is not None:
        _add_away(room, token, time.time() - span[0], span[1])


def note_gap(room: Room, token: str, duration: float) -> None:
    # 나간다는 신호 없이 요청이 끊겼던 시간
    _add_away(room, token, duration, True)


def note_vote(room: Room, token: str, stage: str) -> None:
    room.cast.setdefault(token, set()).add(stage)


def note_progress(room: Room, token: str, activity: str) -> None:
    # 작도를 끝까지 했다(제출은 안 했어도). 활동 3처럼 종이에 그리는 활동에서 프로그램을 썼는지 보는 데 쓴다
    room.progress.setdefault(token, set()).add(activity)


def note_submit(room: Room, token: str, activity: str) -> None:
    mine = room.submitted.setdefault(token, {})
    mine[activity] = mine.get(activity, 0) + 1


def roll_step(room: Room) -> None:
    """단계가 바뀌기 직전에 호출: 지금 단계의 시간을 마감한다."""
    now = time.time()
    room.step_seconds[room.step] = room.step_seconds.get(room.step, 0.0) + now - room.step_since
    for token in _real_tokens(room):
        _step_log(room, token, room.step)["present"] += max(0.0, now - max(room.step_since, room.joined_at.get(token, now)))
        span = room.away_since.get(token)
        if span is not None:
            # 벗어난 채 단계가 바뀌면 이탈 횟수는 벗어난 단계에만 센다
            _add_away(room, token, now - span[0], span[1])
            room.away_since[token] = (now, False)
    room.step_since = now


def move_token(room: Room, old: str, new: str) -> None:
    """같은 이름으로 다시 들어온 학생에게 기록을 넘긴다."""
    note_back(room, old)
    for table in (room.joined_at, room.cast, room.focus, room.submitted, room.progress):
        if old in table:
            table[new] = table.pop(old)


def clear(room: Room) -> None:
    now = time.time()
    room.cast, room.focus, room.submitted, room.progress, room.step_seconds = {}, {}, {}, {}, {}
    room.step_since = now
    room.joined_at = {t: now for t in room.joined_at}
    room.away_since = {t: (now, True) for t in room.away_since}


def report(room: Room) -> dict[str, Any]:
    now = time.time()
    students = []
    for token in _real_tokens(room):
        focus = {step: dict(log) for step, log in room.focus.get(token, {}).items()}
        # 진행 중인 단계와 지금 벗어나 있는 시간은 기록을 바꾸지 않고 더해서 보여 준다
        current = focus.setdefault(room.step, {"present": 0.0, "away": 0.0, "leaves": 0})
        current["present"] += max(0.0, now - max(room.step_since, room.joined_at.get(token, now)))
        span = room.away_since.get(token)
        if span is not None and now - span[0] >= MIN_LEAVE_SEC:
            current["away"] += now - span[0]
            current["leaves"] += 1 if span[1] else 0
        cast = room.cast.get(token, set())
        students.append(
            {
                "nickname": room.nicknames[token],
                "group": room.groups.get(token),
                "away_now": token in room.away,
                # 건너뛰기가 채운 표는 빼고 직접 고른 표만
                "votes": {s: o for s, o in room.votes.get(token, {}).items() if s in cast},
                "submitted": room.submitted.get(token, {}),
                "progress": sorted(room.progress.get(token, set())),
                "focus": {
                    step: {"present": round(log["present"]), "away": round(log["away"]), "leaves": int(log["leaves"])}
                    for step, log in focus.items()
                },
            }
        )
    return {"students": students}


@router.get("/rooms/{code}/participation")
async def get_participation(code: str, x_dalgona_token: str | None = Header(default=None)) -> dict[str, Any]:
    with lock:
        room = get_room(code)
        require_host(room, x_dalgona_token)
        return report(room)
