# File: backend/projects/dalgona_backend/router.py
"""달고나 수업의 세션 통신 전용 API.

문제, 정답, 점수 계산은 프론트가 맡고, 여기서는 입장, 투표, 진행 단계만 화면들 사이에 전달한다.
활동 1~3의 작도 결과 중계는 activities.py 에 있다.
"""

import asyncio
import secrets
import time
from typing import Any, Literal

from fastapi import APIRouter, Header, HTTPException, Query, Request
from pydantic import BaseModel, Field

from . import activities, participation
from .rooms import DEMO_PREFIX, MAX_ROOMS, Room, get_room, is_host, lock, require_host, rooms, sweep, touch

router = APIRouter(prefix="/dalgona", tags=["dalgona"])
router.include_router(activities.router)
router.include_router(participation.router)

MAX_PLAYERS = 100
MAX_STAGE_INDEX = 99
COUNTDOWN_SEC = 1.5  # 3·2·1 을 0.5초씩
REVEAL_HOLD_SEC = 1.2  # 카운트다운이 끝나고 '정답 확인!' 을 이만큼 보여 준 뒤 공개한다
MAX_WAIT_SEC = 25  # 롱폴링 최대 대기. 프록시 타임아웃(60초)보다 짧게
AWAY_AFTER_SEC = 15  # 나간다는 신호를 못 받았어도 이만큼 요청이 없으면 자리 비움으로 본다 (학생 화면은 10초마다 요청한다)
POLL_SLICE_SEC = 1.0  # 기다리는 동안 이 간격으로 연결이 끊겼는지 본다 (공용 미들웨어 아래에서는 잡히지 않아 보조 수단이다)

Phase = Literal["lobby", "voting", "revealed", "finished"]


class JoinRequest(BaseModel):
    nickname: str = Field(min_length=1, max_length=12)
    rejoin: bool = False  # 실수로 나간 학생이 같은 이름으로 돌아올 때: 이전 투표·모둠을 이어받는다


class VoteRequest(BaseModel):
    option: str = Field(pattern="^[ABCD]$")


class AdvanceRequest(BaseModel):
    # 선생님이 버튼을 두 번 눌러도 단계를 건너뛰지 않도록, 보고 있던 단계를 함께 보낸다
    from_phase: Phase
    from_stage: int
    to_phase: Phase
    to_stage: int = Field(ge=0, le=MAX_STAGE_INDEX)


class StepRequest(BaseModel):
    step: str = Field(pattern="^[a-z0-9-]{1,16}$")
    ssa: str = Field(default="90", pattern="^[0-9]{1,3}$")


class DemoRequest(BaseModel):
    # 모의수업용: 이름별 투표. 없는 이름은 더미 학생으로 만들고, 이미 한 투표는 덮어쓰지 않는다.
    # 채운 뒤 last_stage 를 투표 단계로 연다 — 마지막 문제는 학생들이 직접 푼다.
    votes: dict[str, dict[str, str]] = Field(max_length=MAX_PLAYERS)
    last_stage: int = Field(ge=0, le=MAX_STAGE_INDEX)


STUDENT_GROUPS = (1, 2, 3, 4, 5)  # 6모둠은 더미 결과 전용. 학생은 들어올 때 1~5모둠 중 가장 적은 곳에 자동 배정한다


def _auto_group(room: Room) -> int:
    counts = {g: 0 for g in STUDENT_GROUPS}
    for t, g in room.groups.items():
        if not t.startswith(DEMO_PREFIX) and g in counts:
            counts[g] += 1
    return min(STUDENT_GROUPS, key=lambda g: (counts[g], g))


def _unique_nickname(room: Room, nickname: str) -> str:
    taken = set(room.nicknames.values())
    if nickname not in taken:
        return nickname
    suffix = 2
    while f"{nickname}{suffix}" in taken:
        suffix += 1
    return f"{nickname}{suffix}"


def _active_players(room: Room) -> list[str]:
    """지금 화면을 보고 있는 학생. 더미와 자리 비운 학생은 뺀다."""
    now = time.time()
    return [
        t
        for t in room.nicknames
        if not t.startswith(DEMO_PREFIX) and t not in room.away and now - room.last_seen.get(t, 0) < AWAY_AFTER_SEC
    ]


def _sync_countdown(room: Room) -> None:
    """화면을 보고 있는 학생이 모두 답했으면 카운트다운을 걸고, 아니면 건 것을 거둔다.

    미투표자가 나가서 조건이 맞아도 시작되고, 미투표자가 돌아오거나(새로고침) 새로 들어오면 멈춘다.
    """
    if room.phase != "voting":
        return
    players = _active_players(room)
    all_voted = bool(players) and all(str(room.stage_index) in room.votes.get(t, {}) for t in players)
    if all_voted and room.reveal_at is None:
        room.reveal_at = time.time() + COUNTDOWN_SEC
        touch(room)
    elif not all_voted and room.reveal_at is not None:
        room.reveal_at = None
        touch(room)


def _settle(room: Room) -> None:
    # 카운트다운이 끝났으면 누가 읽든 공개 단계로 넘긴다. 선생님 화면이 꺼져 있어도 진행된다.
    _sync_countdown(room)
    if room.phase == "voting" and room.reveal_at is not None and time.time() >= room.reveal_at + REVEAL_HOLD_SEC:
        room.phase = "revealed"
        room.reveal_at = None
        touch(room)


def _mark_seen(room: Room, token: str | None) -> None:
    if token and token in room.nicknames:
        now = time.time()
        gap = now - room.last_seen.get(token, now)
        room.last_seen[token] = now
        if token not in room.away and gap > AWAY_AFTER_SEC:
            participation.note_gap(room, token, gap)
        if token in room.away:
            room.away.discard(token)
            participation.note_back(room, token)
            touch(room)
            _sync_countdown(room)


def _mark_away(room: Room, token: str | None) -> None:
    if token and token in room.nicknames and token not in room.away:
        room.away.add(token)
        participation.note_away(room, token)
        touch(room)
        _sync_countdown(room)


def _state(room: Room, token: str | None) -> dict[str, Any]:
    _settle(room)
    host = is_host(room, token)
    nickname = room.nicknames.get(token) if token else None
    stage_key = str(room.stage_index)
    current = [v[stage_key] for v in room.votes.values() if stage_key in v]
    active = _active_players(room)
    # "n / m명 투표"는 지금 보고 있는 학생만 센다. 투표하고 나간 학생의 표는 공개 뒤 득표수에만 남는다
    active_votes = [t for t in active if stage_key in room.votes.get(t, {})]
    state: dict[str, Any] = {
        "code": room.code,
        "role": "host" if host else "player" if nickname else "none",
        "phase": room.phase,
        "stage_index": room.stage_index,
        "player_count": len(room.nicknames),
        "active_count": len(active),
        "vote_count": len(active_votes),
        "step": room.step,
        "ssa": room.ssa,
        "version": room.version,
    }
    if room.reveal_at is not None:
        state["countdown_ms"] = max(0, int((room.reveal_at - time.time()) * 1000))
    if host:
        state["nicknames"] = list(room.nicknames.values())
        state["away_names"] = [n for t, n in room.nicknames.items() if not t.startswith(DEMO_PREFIX) and t not in active]
    if nickname:
        state["nickname"] = nickname
        state["group"] = room.groups.get(token)
        state["my_votes"] = room.votes.get(token, {})
    if room.phase == "revealed":
        state["tallies"] = {option: current.count(option) for option in "ABCD"}
    if room.phase == "finished":
        state["results"] = [
            {"nickname": name, "votes": room.votes.get(player, {})} for player, name in room.nicknames.items()
        ]
    return state


@router.get("/health")
async def dalgona_health() -> dict[str, str]:
    return {"status": "ok", "project": "dalgona"}


@router.post("/rooms")
async def create_room() -> dict[str, str]:
    with lock:
        sweep(time.monotonic())
        if len(rooms) >= MAX_ROOMS:
            raise HTTPException(status_code=503, detail="지금은 방이 너무 많아요. 잠시 뒤에 다시 시도해 주세요.")
        code = f"{secrets.randbelow(9000) + 1000}"
        while code in rooms:
            code = f"{secrets.randbelow(9000) + 1000}"
        host_token = secrets.token_urlsafe(24)
        rooms[code] = Room(code=code, host_token=host_token)
    return {"code": code, "host_token": host_token}


@router.post("/rooms/{code}/join")
async def join_room(code: str, payload: JoinRequest) -> dict[str, str]:
    nickname = payload.nickname.strip()
    if not nickname:
        raise HTTPException(status_code=422, detail="이름을 입력해 주세요.")
    with lock:
        room = get_room(code)
        existing = next((t for t, n in room.nicknames.items() if n == nickname), None)
        if existing is not None and not payload.rejoin:
            raise HTTPException(status_code=409, detail="SAME_NAME")
        token = secrets.token_urlsafe(24)
        if existing is not None:
            # 새 토큰으로 옮겨서 이전 탭은 더 못 쓰게 한다
            room.nicknames[token] = room.nicknames.pop(existing)
            if existing in room.votes:
                room.votes[token] = room.votes.pop(existing)
            if existing in room.groups:
                room.groups[token] = room.groups.pop(existing)
            room.last_seen.pop(existing, None)
            room.away.discard(existing)
            participation.move_token(room, existing, token)
        else:
            if len(room.nicknames) >= MAX_PLAYERS:
                raise HTTPException(status_code=409, detail="방이 가득 찼어요.")
            room.nicknames[token] = nickname
            room.groups[token] = _auto_group(room)  # 활동에서 모둠을 따로 고르지 않아도 되게
        participation.note_joined(room, token)
        room.last_seen[token] = time.time()
        touch(room)
        _sync_countdown(room)  # 투표 중에 들어오면 돌던 카운트다운은 멈춘다
    return {"player_token": token, "nickname": nickname}


@router.get("/rooms/{code}/state")
async def get_state(
    code: str,
    request: Request,
    wait: int | None = Query(default=None, description="이 번호와 달라질 때까지 기다린다(롱폴링)"),
    timeout: float = Query(default=MAX_WAIT_SEC, ge=0, le=MAX_WAIT_SEC),
    x_dalgona_token: str | None = Header(default=None),
) -> dict[str, Any]:
    deadline = time.monotonic() + timeout
    with lock:
        _mark_seen(get_room(code), x_dalgona_token)
    while True:
        with lock:
            room = get_room(code)
            _settle(room)
            # 깨어났을 때는 last_seen 을 올리지 않는다: 끊긴 채 남은 요청이 방금 나간 학생을 되살리면 안 된다 (요청이 시작될 때만 본다)
            if wait is None or room.version != wait:
                return _state(room, x_dalgona_token)
            waiter = room.changed
            reveal_in = room.reveal_at + REVEAL_HOLD_SEC - time.time() if room.phase == "voting" and room.reveal_at is not None else None
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            # 여기서는 last_seen 을 올리지 않는다: 기다리는 동안 닫힌 화면이면 응답을 받을 사람이 없다
            with lock:
                return _state(get_room(code), x_dalgona_token)
        # 카운트다운이 끝나는 순간에도 깨어나야 자동 공개가 바로 전해진다. 기다리는 동안 연결이 끊기면 자리 비움으로 표시한다.
        step = remaining if reveal_in is None else min(remaining, max(reveal_in, 0) + 0.05)
        step = min(step, POLL_SLICE_SEC)
        try:
            await asyncio.wait_for(waiter.wait(), timeout=step)
        except asyncio.TimeoutError:
            if await request.is_disconnected():
                with lock:
                    _mark_away(get_room(code), x_dalgona_token)
                return {}


@router.post("/rooms/{code}/leave")
async def leave_room(code: str, request: Request, x_dalgona_token: str | None = Header(default=None)) -> dict[str, bool]:
    """학생 화면이 닫히거나 숨겨질 때 보내는 신호. 자리 비움으로 표시한다.

    탭을 닫는 순간에는 `navigator.sendBeacon` 만 믿을 수 있고 헤더를 못 붙이므로 토큰을 본문(text/plain)으로도 받는다.
    """
    token = x_dalgona_token or (await request.body()).decode("utf-8", "ignore").strip()[:64]
    with lock:
        _mark_away(get_room(code), token or None)
    return {"away": True}


@router.post("/rooms/{code}/vote")
async def vote(code: str, payload: VoteRequest, x_dalgona_token: str | None = Header(default=None)) -> dict[str, str]:
    with lock:
        room = get_room(code)
        if not x_dalgona_token or x_dalgona_token not in room.nicknames:
            raise HTTPException(status_code=401, detail="먼저 방에 들어와 주세요.")
        if room.phase != "voting":
            raise HTTPException(status_code=409, detail="지금은 투표 시간이 아니에요.")
        room.votes.setdefault(x_dalgona_token, {})[str(room.stage_index)] = payload.option
        _mark_seen(room, x_dalgona_token)
        participation.note_vote(room, x_dalgona_token, str(room.stage_index))
        touch(room)
        # 화면을 보고 있는 학생이 모두 답하면 카운트다운 뒤 자동 공개 (더미·자리 비움은 세지 않는다)
        _sync_countdown(room)
    return {"my_vote": payload.option}


@router.post("/rooms/{code}/advance")
async def advance(code: str, payload: AdvanceRequest, x_dalgona_token: str | None = Header(default=None)) -> dict[str, Any]:
    with lock:
        room = get_room(code)
        require_host(room, x_dalgona_token)
        _settle(room)
        if payload.from_phase != room.phase or payload.from_stage != room.stage_index:
            raise HTTPException(status_code=409, detail="이미 다음 단계로 넘어갔어요.")
        room.phase = payload.to_phase
        room.stage_index = payload.to_stage
        room.reveal_at = None
        touch(room)
        return _state(room, x_dalgona_token)


@router.post("/rooms/{code}/step")
async def set_step(code: str, payload: StepRequest, x_dalgona_token: str | None = Header(default=None)) -> dict[str, Any]:
    # 선생님이 보는 수업 단계. 학생 화면은 state 를 보고 따라간다
    with lock:
        room = get_room(code)
        require_host(room, x_dalgona_token)
        if payload.step != room.step:
            participation.roll_step(room)
        room.step = payload.step
        room.ssa = payload.ssa
        touch(room)
        return _state(room, x_dalgona_token)


@router.post("/rooms/{code}/reset")
async def reset_room(code: str, x_dalgona_token: str | None = Header(default=None)) -> dict[str, Any]:
    # 들어온 학생은 그대로 두고 투표·진행·모둠·활동 결과를 처음으로 되돌린다. 건너뛰기가 만든 더미 학생은 지운다
    with lock:
        room = get_room(code)
        require_host(room, x_dalgona_token)
        for t in [t for t in room.nicknames if t.startswith(DEMO_PREFIX)]:
            del room.nicknames[t]
            room.last_seen.pop(t, None)
            room.away.discard(t)
        participation.clear(room)
        room.phase = "lobby"
        room.stage_index = 0
        room.votes = {}
        room.reveal_at = None
        room.groups = {}
        room.activities = {}
        touch(room)
        return _state(room, x_dalgona_token)


@router.post("/rooms/{code}/demo")
async def demo_finish(code: str, payload: DemoRequest, x_dalgona_token: str | None = Header(default=None)) -> dict[str, Any]:
    with lock:
        room = get_room(code)
        require_host(room, x_dalgona_token)
        by_name = {name: token for token, name in room.nicknames.items()}
        for name, votes in payload.votes.items():
            token = by_name.get(name)
            if token is None:
                if len(room.nicknames) >= MAX_PLAYERS:
                    break
                token = DEMO_PREFIX + secrets.token_urlsafe(8)
                room.nicknames[token] = _unique_nickname(room, name[:12] or "학생")
            mine = room.votes.setdefault(token, {})
            for stage, option in list(votes.items())[: MAX_STAGE_INDEX + 1]:
                # 마지막 문제(last_stage)는 채우지 않는다: 지금부터 투표로 연다
                if option in ("A", "B", "C", "D") and stage.isdigit() and int(stage) < payload.last_stage and stage not in mine:
                    mine[stage] = option
        room.phase = "voting"
        room.stage_index = payload.last_stage
        room.reveal_at = None
        touch(room)
        _sync_countdown(room)
        return _state(room, x_dalgona_token)


@router.post("/rooms/{code}/close")
async def close_room(code: str, x_dalgona_token: str | None = Header(default=None)) -> dict[str, bool]:
    with lock:
        room = get_room(code)
        require_host(room, x_dalgona_token)
        touch(room)  # 기다리던 학생 화면을 깨워 404 를 받게 한다
        del rooms[code]
    return {"closed": True}
