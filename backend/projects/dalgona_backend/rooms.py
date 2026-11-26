# File: backend/projects/dalgona_backend/rooms.py
"""방 상태와 잠금. 게임 진행(router)과 활동 결과 중계(activities)가 함께 쓴다.

세션은 프로세스 메모리에만 있고 아무것도 기록하지 않는다. uvicorn 워커가 하나라는 전제 위에 있다.
"""

import asyncio
import hmac
import threading
import time
from dataclasses import dataclass, field
from typing import Any

from fastapi import HTTPException

ROOM_TTL_SEC = 4 * 60 * 60
MAX_ROOMS = 200
DEMO_PREFIX = "demo-"


@dataclass
class Room:
    code: str
    host_token: str
    phase: str = "lobby"
    stage_index: int = 0
    nicknames: dict[str, str] = field(default_factory=dict)  # player_token -> 이름
    votes: dict[str, dict[str, str]] = field(default_factory=dict)  # player_token -> {스테이지: 보기 id}
    activities: dict[str, dict[str, Any]] = field(default_factory=dict)  # 활동 id -> {config, rows}
    groups: dict[str, int] = field(default_factory=dict)  # player_token -> 모둠. 활동 1~3에서 이어 쓰고 리셋 때 비운다
    last_seen: dict[str, float] = field(default_factory=dict)  # player_token -> 마지막 요청 시각(epoch). 롱폴링이라 활동 중이면 늘 최근이다
    away: set[str] = field(default_factory=set)  # 연결이 끊긴 학생. 판정·인원에서 뺀다
    reveal_at: float | None = None  # 모두 투표했을 때 자동 공개할 시각(epoch 초)
    step: str = "intro"  # 선생님이 보고 있는 수업 단계. 학생 화면이 따라간다
    ssa: str = "90"
    version: int = 0  # 바뀔 때마다 1씩. 학생 화면은 이 번호가 바뀔 때까지 기다린다(롱폴링)
    changed: asyncio.Event = field(default_factory=asyncio.Event)
    touched_at: float = field(default_factory=time.monotonic)
    # 참여 기록 (participation.py)
    joined_at: dict[str, float] = field(default_factory=dict)
    cast: dict[str, set[str]] = field(default_factory=dict)  # 학생이 직접 투표한 스테이지
    focus: dict[str, dict[str, dict[str, float]]] = field(default_factory=dict)  # token -> 단계 -> present·away·leaves
    away_since: dict[str, tuple[float, bool]] = field(default_factory=dict)  # 벗어난 시각, 이탈 횟수에 아직 안 셌는지
    submitted: dict[str, dict[str, int]] = field(default_factory=dict)  # token -> 활동 -> 제출 수
    progress: dict[str, set[str]] = field(default_factory=dict)  # token -> 작도를 끝까지 한 활동
    step_seconds: dict[str, float] = field(default_factory=dict)
    step_since: float = field(default_factory=time.time)


rooms: dict[str, Room] = {}
lock = threading.Lock()


def sweep(now: float) -> None:
    for code in [c for c, r in rooms.items() if now - r.touched_at > ROOM_TTL_SEC]:
        del rooms[code]


def get_room(code: str) -> Room:
    room = rooms.get(code)
    if room is None:
        raise HTTPException(status_code=404, detail="방을 찾을 수 없어요. 코드를 확인해 주세요.")
    room.touched_at = time.monotonic()
    return room


def touch(room: Room) -> None:
    """방이 바뀌었다고 표시하고, 기다리던 요청을 모두 깨운다."""
    room.version += 1
    waiters = room.changed
    room.changed = asyncio.Event()
    waiters.set()


def is_host(room: Room, token: str | None) -> bool:
    return bool(token) and hmac.compare_digest(room.host_token, token)


def require_host(room: Room, token: str | None) -> None:
    if not is_host(room, token):
        raise HTTPException(status_code=403, detail="방을 만든 선생님만 할 수 있어요.")
