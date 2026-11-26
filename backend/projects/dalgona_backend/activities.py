# File: backend/projects/dalgona_backend/activities.py
"""활동 1~3(작도 페이지)의 결과를 방 단위로 모으는 중계 API.

작도 페이지는 public/dalgona 의 정적 HTML이고, 방 코드와 토큰을 주소로 받아 여기에 결과를 올린다.
과제 설정과 제출 행을 활동별로 메모리에 두고, 방이 사라지면 같이 사라진다.
"""

import secrets
import time
from typing import Any

from fastapi import APIRouter, Header, HTTPException, Query
from pydantic import BaseModel, Field

from . import participation
from .rooms import Room, get_room, is_host, lock, require_host, touch

router = APIRouter(prefix="/rooms/{code}/activities/{activity}")

MAX_ROWS = 500
MAX_ROW_FIELDS = 24


class ConfigRequest(BaseModel):
    config: dict[str, Any]


class GroupRequest(BaseModel):
    group: int = Field(ge=1, le=20)


def _activity(room: Room, activity: str) -> dict[str, Any]:
    if not activity.replace("-", "").isalnum() or len(activity) > 24:
        raise HTTPException(status_code=404, detail="없는 활동이에요.")
    return room.activities.setdefault(activity, {"config": None, "rows": []})


def _filtered(rows: list[dict[str, Any]], keys: list[str]) -> list[dict[str, Any]]:
    return [r for r in rows if r.get("key") in keys] if keys else rows


@router.get("")
async def get_activity(code: str, activity: str, x_dalgona_token: str | None = Header(default=None)) -> dict[str, Any]:
    with lock:
        room = get_room(code)
        act = _activity(room, activity)
        role = "host" if is_host(room, x_dalgona_token) else "player" if x_dalgona_token in room.nicknames else "none"
        # 도입에서 입장한 이름과 고른 모둠을 그대로 쓰게 한다
        return {
            "config": act["config"],
            "role": role,
            "nickname": room.nicknames.get(x_dalgona_token or "", ""),
            "group": room.groups.get(x_dalgona_token or ""),
        }


@router.post("/group")
async def set_group(code: str, activity: str, payload: GroupRequest, x_dalgona_token: str | None = Header(default=None)) -> dict[str, Any]:
    # 학생이 고른 모둠. 방 단위라 활동 1~3에서 같이 쓴다
    with lock:
        room = get_room(code)
        if not (is_host(room, x_dalgona_token) or x_dalgona_token in room.nicknames):
            raise HTTPException(status_code=401, detail="먼저 방에 들어와 주세요.")
        room.groups[x_dalgona_token] = payload.group
        return {"group": payload.group}


@router.post("/progress")
async def note_progress(code: str, activity: str, x_dalgona_token: str | None = Header(default=None)) -> dict[str, bool]:
    # 학생이 작도를 완성했다는 신호. 통계에서 '참여'로 센다 (선생님 시연은 세지 않는다)
    with lock:
        room = get_room(code)
        _activity(room, activity)
        if x_dalgona_token not in room.nicknames:
            raise HTTPException(status_code=401, detail="먼저 방에 들어와 주세요.")
        participation.note_progress(room, x_dalgona_token, activity)
    return {"ok": True}


@router.put("/config")
async def set_config(code: str, activity: str, payload: ConfigRequest, x_dalgona_token: str | None = Header(default=None)) -> dict[str, Any]:
    with lock:
        room = get_room(code)
        require_host(room, x_dalgona_token)
        act = _activity(room, activity)
        act["config"] = payload.config
        touch(room)
        return {"config": act["config"]}


@router.get("/rows")
async def get_rows(code: str, activity: str, key: list[str] = Query(default=[])) -> list[dict[str, Any]]:
    with lock:
        return _filtered(_activity(get_room(code), activity)["rows"], key)


@router.post("/rows")
async def add_row(code: str, activity: str, payload: dict[str, Any], x_dalgona_token: str | None = Header(default=None)) -> dict[str, str]:
    if len(payload) > MAX_ROW_FIELDS:
        raise HTTPException(status_code=422, detail="보낼 수 있는 항목 수를 넘었어요.")
    with lock:
        room = get_room(code)
        if not (is_host(room, x_dalgona_token) or x_dalgona_token in room.nicknames):
            raise HTTPException(status_code=401, detail="먼저 방에 들어와 주세요.")
        act = _activity(room, activity)
        if len(act["rows"]) >= MAX_ROWS:
            raise HTTPException(status_code=409, detail="비교판이 가득 찼어요. 선생님이 초기화해 주세요.")
        row = {k: v for k, v in payload.items() if k not in ("id", "at")}
        if x_dalgona_token in room.nicknames:
            row["name"] = room.nicknames[x_dalgona_token]
            participation.note_submit(room, x_dalgona_token, activity)
        row["id"] = secrets.token_hex(8)
        row["at"] = int(time.time() * 1000)
        act["rows"].append(row)
        touch(room)  # 선생님 비교판이 바로 다시 불러온다
        return {"id": row["id"]}


@router.delete("/rows/{row_id}")
async def delete_row(code: str, activity: str, row_id: str, x_dalgona_token: str | None = Header(default=None)) -> dict[str, bool]:
    with lock:
        room = get_room(code)
        require_host(room, x_dalgona_token)
        act = _activity(room, activity)
        act["rows"] = [r for r in act["rows"] if r["id"] != row_id]
        touch(room)
        return {"ok": True}


@router.delete("/rows")
async def clear_rows(code: str, activity: str, key: list[str] = Query(default=[]), x_dalgona_token: str | None = Header(default=None)) -> dict[str, bool]:
    with lock:
        room = get_room(code)
        require_host(room, x_dalgona_token)
        act = _activity(room, activity)
        act["rows"] = [r for r in act["rows"] if r.get("key") not in key] if key else []
        touch(room)
        return {"ok": True}
