# File: backend/tests/test_dalgona.py
"""달고나 세션 통신 — 입장, 투표 전달, 진행 권한, 세션 종료.

문제와 정답 검증은 frontend/projects/dalgona_frontend/stages.test.mjs 에 있다.

실행: PYTHONPATH=backend python backend/tests/test_dalgona.py   (repo 루트에서)
"""

from __future__ import annotations

from fastapi import FastAPI
from fastapi.testclient import TestClient

from projects.dalgona_backend import router as game
from projects.dalgona_backend.router import router

app = FastAPI()
app.include_router(router)
# 롱폴링이 쓰는 asyncio.Event 는 한 이벤트 루프에 묶이므로, 테스트도 요청마다 루프를 새로 만들지 않게 포털을 하나로 유지한다
client = TestClient(app)
client.__enter__()


def _new_room():
    room = client.post("/dalgona/rooms").json()
    return room["code"], {"X-Dalgona-Token": room["host_token"]}


def _join(code, nickname):
    token = client.post(f"/dalgona/rooms/{code}/join", json={"nickname": nickname}).json()["player_token"]
    return {"X-Dalgona-Token": token}


def _state(code, headers=None):
    return client.get(f"/dalgona/rooms/{code}/state", headers=headers).json()


def _move(code, host, from_phase, from_stage, to_phase, to_stage):
    return client.post(
        f"/dalgona/rooms/{code}/advance",
        headers=host,
        json={"from_phase": from_phase, "from_stage": from_stage, "to_phase": to_phase, "to_stage": to_stage},
    )


def test_rejoin_with_same_name_takes_over():
    code, host = _new_room()
    old = _join(code, "민지")
    _move(code, host, "lobby", 0, "voting", 0)
    client.post(f"/dalgona/rooms/{code}/vote", headers=old, json={"option": "C"})
    client.post(f"/dalgona/rooms/{code}/activities/act1/group", headers=old, json={"group": 4})
    # 같은 이름은 그냥 들어올 수 없고, 다시 들어가기로 이어받는다
    assert client.post(f"/dalgona/rooms/{code}/join", json={"nickname": "민지"}).json()["detail"] == "SAME_NAME"
    new = {"X-Dalgona-Token": client.post(f"/dalgona/rooms/{code}/join", json={"nickname": "민지", "rejoin": True}).json()["player_token"]}
    st = _state(code, new)
    assert st["nickname"] == "민지" and st["my_votes"] == {"0": "C"} and st["player_count"] == 1
    assert client.get(f"/dalgona/rooms/{code}/activities/act1", headers=new).json()["group"] == 4
    assert _state(code, old)["role"] == "none"  # 이전 탭은 끊긴다


def test_votes_are_relayed_per_stage():
    code, host = _new_room()
    a, b = _join(code, "달고나"), _join(code, "달고나2")
    assert _state(code, b)["nickname"] == "달고나2"
    assert client.post(f"/dalgona/rooms/{code}/vote", headers=a, json={"option": "A"}).status_code == 409

    assert _move(code, host, "lobby", 0, "voting", 0).status_code == 200
    for option in ("A", "B"):
        client.post(f"/dalgona/rooms/{code}/vote", headers=a, json={"option": option})
    client.post(f"/dalgona/rooms/{code}/vote", headers=b, json={"option": "B"})
    voting = _state(code, a)
    assert voting["vote_count"] == 2 and voting["my_votes"] == {"0": "B"}
    assert "tallies" not in voting and "tallies" not in _state(code, host)

    _move(code, host, "voting", 0, "revealed", 0)
    revealed = _state(code, a)
    assert revealed["tallies"] == {"A": 0, "B": 2, "C": 0, "D": 0}
    assert client.post(f"/dalgona/rooms/{code}/vote", headers=a, json={"option": "C"}).status_code == 409

    _move(code, host, "revealed", 0, "voting", 1)
    assert _state(code, a)["vote_count"] == 0
    client.post(f"/dalgona/rooms/{code}/vote", headers=a, json={"option": "D"})
    _move(code, host, "voting", 1, "finished", 1)
    assert _state(code, a)["results"] == [
        {"nickname": "달고나", "votes": {"0": "B", "1": "D"}},
        {"nickname": "달고나2", "votes": {"0": "B"}},
    ]


def test_all_voted_starts_countdown_then_auto_reveals(monkeypatch=None):
    import time as _time

    code, host = _new_room()
    a, b = _join(code, "가"), _join(code, "나")
    _move(code, host, "lobby", 0, "voting", 0)
    client.post(f"/dalgona/rooms/{code}/vote", headers=a, json={"option": "A"})
    assert "countdown_ms" not in _state(code, a)
    client.post(f"/dalgona/rooms/{code}/vote", headers=b, json={"option": "B"})
    st = _state(code, a)
    assert st["phase"] == "voting" and 0 < st["countdown_ms"] <= 1500
    # 카운트다운이 끝나도 '정답 확인!' 을 보여 주는 동안은 아직 공개하지 않는다 (countdown_ms 가 0 으로 온다)
    game.rooms[code].reveal_at = _time.time() - 0.2
    st = _state(code, a)
    assert st["phase"] == "voting" and st["countdown_ms"] == 0
    # 시간을 돌려서 그 시간까지 지나면 누가 읽든 공개된다
    game.rooms[code].reveal_at = 0
    assert _state(code, b)["phase"] == "revealed"
    # 더미 학생은 '모두 투표'에 세지 않는다
    _move(code, host, "revealed", 0, "voting", 1)
    client.post(f"/dalgona/rooms/{code}/demo", headers=host, json={"votes": {"더미": {}}, "last_stage": 1})
    client.post(f"/dalgona/rooms/{code}/reset", headers=host)
    _move(code, host, "lobby", 0, "voting", 0)
    client.post(f"/dalgona/rooms/{code}/vote", headers=a, json={"option": "A"})
    client.post(f"/dalgona/rooms/{code}/vote", headers=b, json={"option": "A"})
    assert "countdown_ms" in _state(code, a)


def test_long_poll_returns_when_room_changes():
    import threading
    import time as _time

    code, host = _new_room()
    student = _join(code, "학생")
    v = _state(code, student)["version"]
    # 바뀐 게 없으면 timeout 까지 기다렸다가 같은 번호를 돌려준다
    t0 = _time.monotonic()
    same = client.get(f"/dalgona/rooms/{code}/state", params={"wait": v, "timeout": 0.3}, headers=student).json()
    assert same["version"] == v and _time.monotonic() - t0 >= 0.25
    # 기다리는 동안 선생님이 넘기면 바로 깨어난다
    out: dict = {}
    def waiter():
        t = _time.monotonic()
        out["state"] = client.get(f"/dalgona/rooms/{code}/state", params={"wait": v, "timeout": 5}, headers=student).json()
        out["took"] = _time.monotonic() - t
    th = threading.Thread(target=waiter); th.start()
    _time.sleep(0.3)
    _move(code, host, "lobby", 0, "voting", 0)
    th.join(timeout=5)
    assert out["state"]["phase"] == "voting" and out["state"]["version"] > v and out["took"] < 2
    # 카운트다운이 끝나는 순간에도 깨어나 공개를 전한다
    client.post(f"/dalgona/rooms/{code}/vote", headers=student, json={"option": "A"})
    v2 = _state(code, student)["version"]
    game.rooms[code].reveal_at = _time.time() + 0.3
    t0 = _time.monotonic()
    st = client.get(f"/dalgona/rooms/{code}/state", params={"wait": v2, "timeout": 5}, headers=student).json()
    assert st["phase"] == "revealed" and _time.monotonic() - t0 < 2
    # 방이 닫히면 기다리던 요청이 404 로 풀린다
    v3 = st["version"]
    def closer():
        _time.sleep(0.3); client.post(f"/dalgona/rooms/{code}/close", headers=host)
    threading.Thread(target=closer).start()
    assert client.get(f"/dalgona/rooms/{code}/state", params={"wait": v3, "timeout": 5}, headers=student).status_code == 404


def test_away_students_are_excluded_from_the_all_voted_rule():
    import time as _time

    code, host = _new_room()
    a, b = _join(code, "가"), _join(code, "나")
    _move(code, host, "lobby", 0, "voting", 0)
    client.post(f"/dalgona/rooms/{code}/vote", headers=a, json={"option": "A"})
    st = _state(code, host)
    assert "countdown_ms" not in st and st["active_count"] == 2 and st["away_names"] == []
    # '나'의 연결이 끊긴 것으로 표시되면 남은 사람은 모두 답한 셈이라 카운트다운이 시작된다
    room = game.rooms[code]
    nb = next(t for t, n in room.nicknames.items() if n == "나")
    room.away.add(nb)
    st = _state(code, host)
    assert st["active_count"] == 1 and st["away_names"] == ["나"] and "countdown_ms" in st
    # 미투표자가 돌아와서 요청하면 다시 활동 중이고, 잘못 시작된 카운트다운은 멈춘다 (새로고침한 학생)
    st = _state(code, b)
    assert st["active_count"] == 2 and "countdown_ms" not in st and st["phase"] == "voting"
    # 오래 요청이 없어도 자리 비움
    room.last_seen[nb] = _time.time() - 999
    assert _state(code, host)["away_names"] == ["나"]
    # 투표 중에 새 학생이 들어오면 돌던 카운트다운이 멈춘다
    assert "countdown_ms" in _state(code, host)
    c = _join(code, "다")
    assert "countdown_ms" not in _state(code, host)
    client.post(f"/dalgona/rooms/{code}/vote", headers=c, json={"option": "B"})
    assert "countdown_ms" in _state(code, host)


def test_leave_beacon_marks_away_and_votes_of_the_absent_are_not_counted():
    code, host = _new_room()
    a, b, c = _join(code, "가"), _join(code, "나"), _join(code, "다")
    _move(code, host, "lobby", 0, "voting", 0)
    for h in (a, b):
        client.post(f"/dalgona/rooms/{code}/vote", headers=h, json={"option": "A"})
    assert _state(code, host)["vote_count"] == 2
    # 탭을 닫으면 sendBeacon 이 토큰을 본문으로 보낸다 (헤더를 못 붙인다)
    r = client.post(f"/dalgona/rooms/{code}/leave", content=b["X-Dalgona-Token"], headers={"Content-Type": "text/plain"})
    assert r.status_code == 200
    st = _state(code, host)
    # 투표하고 나간 '나'는 "n / m명 투표"에서 빠지고, '다'가 아직 안 냈으니 카운트다운도 없다
    assert st["away_names"] == ["나"] and st["vote_count"] == 1 and st["active_count"] == 2 and "countdown_ms" not in st
    client.post(f"/dalgona/rooms/{code}/vote", headers=c, json={"option": "C"})
    assert "countdown_ms" in _state(code, host)
    game.rooms[code].reveal_at = 0
    # 공개 뒤 득표수에는 나간 학생의 표도 남는다
    assert _state(code, host)["tallies"] == {"A": 2, "B": 0, "C": 1, "D": 0}
    # 모르는 토큰·빈 본문은 조용히 무시한다
    assert client.post(f"/dalgona/rooms/{code}/leave", content="", headers={"Content-Type": "text/plain"}).status_code == 200
    # 헤더로도 받는다
    assert client.post(f"/dalgona/rooms/{code}/leave", headers=a).status_code == 200
    assert sorted(_state(code, host)["away_names"]) == ["가", "나"]


def test_stale_long_poll_does_not_revive_a_student_who_left():
    import threading
    import time as _time

    code, host = _new_room()
    a, b = _join(code, "가"), _join(code, "나")
    v = _state(code, b)["version"]
    # '나'의 화면이 숨겨져 끊겼지만 서버에는 롱폴링이 남아 있다. 나간다는 신호로 깨어나도 되살아나면 안 된다
    th = threading.Thread(target=lambda: client.get(f"/dalgona/rooms/{code}/state", params={"wait": v, "timeout": 5}, headers=b))
    th.start()
    _time.sleep(0.3)
    client.post(f"/dalgona/rooms/{code}/leave", headers=b)
    th.join(timeout=5)
    assert _state(code, host)["away_names"] == ["나"]
    assert a


def test_participation_report():
    import time as _time

    code, host = _new_room()
    a, b = _join(code, "가"), _join(code, "나")
    client.post(f"/dalgona/rooms/{code}/activities/act1/group", headers=a, json={"group": 2})
    url = f"/dalgona/rooms/{code}/participation"
    assert client.get(url, headers=a).status_code == 403
    _move(code, host, "lobby", 0, "voting", 0)
    client.post(f"/dalgona/rooms/{code}/vote", headers=a, json={"option": "A"})
    room = game.rooms[code]
    # 게임 중에 '나'가 60초 벗어났다 돌아온다. 짧은 새로고침은 세지 않는다
    client.post(f"/dalgona/rooms/{code}/leave", headers=b)
    tb = next(t for t, n in room.nicknames.items() if n == "나")
    room.away_since[tb] = (_time.time() - 60, True)
    _state(code, b)
    client.post(f"/dalgona/rooms/{code}/leave", headers=b)
    _state(code, b)
    # 벗어난 채 단계가 바뀌면 시간은 나눠 담고 횟수는 벗어난 단계에만 센다
    client.post(f"/dalgona/rooms/{code}/leave", headers=a)
    ta = next(t for t, n in room.nicknames.items() if n == "가")
    room.away_since[ta] = (_time.time() - 30, True)
    client.post(f"/dalgona/rooms/{code}/step", headers=host, json={"step": "act1"})
    room.away_since[ta] = (_time.time() - 10, False)
    _state(code, a)
    client.post(f"/dalgona/rooms/{code}/activities/act1/rows", headers=a, json={"key": "k"})
    assert client.post(f"/dalgona/rooms/{code}/activities/act3-30/progress", headers=b).status_code == 200
    assert client.post(f"/dalgona/rooms/{code}/activities/act3-30/progress", headers=host).status_code == 401
    client.post(f"/dalgona/rooms/{code}/activities/act1/rows", headers=host, json={"key": "k", "name": "더미"})
    # 건너뛰기가 채운 표와 더미 학생은 통계에 안 들어간다
    client.post(f"/dalgona/rooms/{code}/demo", headers=host, json={"votes": {"가": {"1": "B"}, "지민": {"0": "A"}}, "last_stage": 2})
    rows = {s["nickname"]: s for s in client.get(url, headers=host).json()["students"]}
    assert set(rows) == {"가", "나"}
    assert rows["가"]["group"] == 2 and rows["가"]["votes"] == {"0": "A"} and rows["가"]["submitted"] == {"act1": 1}
    assert rows["나"]["votes"] == {} and rows["나"]["submitted"] == {} and rows["나"]["progress"] == ["act3-30"]
    assert rows["나"]["focus"]["intro"]["leaves"] == 1 and 59 <= rows["나"]["focus"]["intro"]["away"] <= 61
    assert rows["가"]["focus"]["intro"]["leaves"] == 1 and rows["가"]["focus"]["act1"]["leaves"] == 0
    assert 9 <= rows["가"]["focus"]["act1"]["away"] <= 11
    # 다시 들어와도 기록이 이어지고, 리셋하면 비운다
    new_b = {"X-Dalgona-Token": client.post(f"/dalgona/rooms/{code}/join", json={"nickname": "나", "rejoin": True}).json()["player_token"]}
    assert new_b and {s["nickname"]: s for s in client.get(url, headers=host).json()["students"]}["나"]["focus"]["intro"]["leaves"] == 1
    client.post(f"/dalgona/rooms/{code}/reset", headers=host)
    assert all(s["votes"] == {} and s["submitted"] == {} for s in client.get(url, headers=host).json()["students"])


def test_students_follow_teacher_step():
    code, host = _new_room()
    student = _join(code, "학생")
    assert _state(code, student)["step"] == "intro"
    assert client.post(f"/dalgona/rooms/{code}/step", headers=student, json={"step": "act1"}).status_code == 403
    assert client.post(f"/dalgona/rooms/{code}/step", headers=host, json={"step": "act3", "ssa": "120"}).status_code == 200
    st = _state(code, student)
    assert (st["step"], st["ssa"]) == ("act3", "120")
    assert client.post(f"/dalgona/rooms/{code}/step", headers=host, json={"step": "bad step"}).status_code == 422


def test_only_host_advances_and_double_click_is_rejected():
    code, host = _new_room()
    student = _join(code, "학생")
    assert _move(code, student, "lobby", 0, "voting", 0).status_code == 403
    assert _move(code, None, "lobby", 0, "voting", 0).status_code == 403
    assert _move(code, host, "lobby", 0, "voting", 0).status_code == 200
    assert _move(code, host, "lobby", 0, "voting", 0).status_code == 409
    assert _state(code, host)["phase"] == "voting"


def test_reset_keeps_players_but_clears_votes():
    code, host = _new_room()
    student = _join(code, "학생")
    _move(code, host, "lobby", 0, "voting", 0)
    client.post(f"/dalgona/rooms/{code}/vote", headers=student, json={"option": "A"})
    _move(code, host, "voting", 0, "revealed", 0)
    _move(code, host, "revealed", 0, "voting", 1)
    assert client.post(f"/dalgona/rooms/{code}/reset", headers=student).status_code == 403
    reset = client.post(f"/dalgona/rooms/{code}/reset", headers=host).json()
    assert (reset["phase"], reset["stage_index"], reset["player_count"]) == ("lobby", 0, 1)
    after = _state(code, student)
    assert after["nickname"] == "학생" and after["my_votes"] == {}
    # 건너뛰기가 만든 더미 학생은 리셋 때 사라져 실제 결과에 섞이지 않는다
    client.post(f"/dalgona/rooms/{code}/demo", headers=host, json={"votes": {"지민": {"0": "A"}, "서준": {"0": "B"}}, "last_stage": 9})
    assert _state(code, host)["player_count"] == 3
    reset = client.post(f"/dalgona/rooms/{code}/reset", headers=host).json()
    assert reset["player_count"] == 1 and reset["nicknames"] == ["학생"]


def test_demo_fills_missing_votes_and_opens_the_last_stage():
    code, host = _new_room()
    student = _join(code, "학생")
    _move(code, host, "lobby", 0, "voting", 0)
    client.post(f"/dalgona/rooms/{code}/vote", headers=student, json={"option": "A"})
    body = {"votes": {"학생": {"0": "B", "1": "C", "2": "A"}, "더미": {"0": "D", "1": "A", "2": "B"}}, "last_stage": 2}
    assert client.post(f"/dalgona/rooms/{code}/demo", headers=student, json=body).status_code == 403
    state = client.post(f"/dalgona/rooms/{code}/demo", headers=host, json=body).json()
    # 마지막 문제는 투표로 열리고, 더미는 '모두 투표' 판정에 안 들어간다
    assert (state["phase"], state["stage_index"], state["player_count"], state["active_count"]) == ("voting", 2, 2, 1)
    assert state["vote_count"] == 0 and "countdown_ms" not in state
    client.post(f"/dalgona/rooms/{code}/vote", headers=student, json={"option": "D"})
    assert "countdown_ms" in _state(code, host)
    game.rooms[code].reveal_at = 0
    _move(code, host, "revealed", 2, "finished", 2)
    results = {r["nickname"]: r["votes"] for r in _state(code, host)["results"]}
    assert results["학생"] == {"0": "A", "1": "C", "2": "D"}  # 이미 한 투표는 그대로, 빈 칸만 채우고, 마지막은 직접 푼 것
    assert results["더미"] == {"0": "D", "1": "A"}  # 마지막 문제는 더미도 채우지 않는다


def test_closing_a_session_removes_everything():
    code, host = _new_room()
    student = _join(code, "학생")
    assert client.post(f"/dalgona/rooms/{code}/close", headers=student).status_code == 403
    assert client.post(f"/dalgona/rooms/{code}/close", headers=host).status_code == 200
    assert client.get(f"/dalgona/rooms/{code}/state", headers=student).status_code == 404


def test_activity_rows_are_relayed_per_room():
    code, host = _new_room()
    student = _join(code, "학생")
    base = f"/dalgona/rooms/{code}/activities/act1"
    # 설정은 선생님만, 제출은 들어온 사람 누구나
    assert client.put(f"{base}/config", headers=student, json={"config": {"task": 1}}).status_code == 403
    assert client.put(f"{base}/config", headers=host, json={"config": {"task": {"a": 8}}}).status_code == 200
    assert client.get(base, headers=student).json() == {"config": {"task": {"a": 8}}, "role": "player", "nickname": "학생", "group": 1}  # 들어올 때 자동 배정
    # 모둠은 방 단위로 기억돼 다른 활동에서도 같고, 리셋하면 활동 결과와 함께 사라진다
    assert client.post(f"{base}/group", headers=student, json={"group": 3}).status_code == 200
    assert client.get(f"/dalgona/rooms/{code}/activities/act2", headers=student).json()["group"] == 3
    assert client.post(f"{base}/group", json={"group": 3}).status_code == 401
    assert client.get(base, headers=host).json()["role"] == "host"
    assert client.post(f"{base}/rows", json={"key": "k1", "group": 1}).status_code == 401
    first = client.post(f"{base}/rows", headers=student, json={"key": "k1", "group": 1, "L": 6.0, "id": "x", "name": "가짜"}).json()["id"]
    client.post(f"{base}/rows", headers=host, json={"key": "k2", "group": 2})
    rows = client.get(f"{base}/rows", params=[("key", "k1")]).json()
    assert [r["id"] for r in rows] == [first] and rows[0]["L"] == 6.0 and first != "x"
    assert rows[0]["name"] == "학생"  # 학생이 보낸 이름은 입장 이름으로 바뀐다
    assert len(client.get(f"{base}/rows").json()) == 2
    # 다른 활동, 다른 방과 섞이지 않는다
    assert client.get(f"/dalgona/rooms/{code}/activities/act2/rows").json() == []
    other, _ = _new_room()
    assert client.get(f"/dalgona/rooms/{other}/activities/act1/rows").json() == []
    # 지우기는 선생님만
    assert client.delete(f"{base}/rows/{first}", headers=student).status_code == 403
    assert client.delete(f"{base}/rows/{first}", headers=host).status_code == 200
    assert [r["key"] for r in client.get(f"{base}/rows").json()] == ["k2"]
    assert client.delete(f"{base}/rows", headers=host, params=[("key", "k2")]).status_code == 200
    assert client.get(f"{base}/rows").json() == []
    assert client.get(f"/dalgona/rooms/{code}/activities/bad..name").status_code == 404
    client.post(f"{base}/rows", headers=student, json={"key": "k9"})
    v = _state(code, student)["version"]
    client.post(f"{base}/rows", headers=student, json={"key": "k9"})
    assert _state(code, student)["version"] > v  # 제출이 방 버전을 올려 비교판이 바로 깨어난다
    client.post(f"/dalgona/rooms/{code}/reset", headers=host)
    assert client.get(f"{base}/rows").json() == [] and client.get(base, headers=student).json()["group"] is None


def test_students_are_auto_assigned_to_groups_1_to_5():
    code, host = _new_room()
    tokens = [_join(code, f"학생{i}") for i in range(7)]
    groups = [_state(code, t)["group"] for t in tokens]
    assert groups == [1, 2, 3, 4, 5, 1, 2]  # 가장 적은 모둠부터, 6모둠은 더미 전용이라 안 준다
    # 직접 고르면 그게 우선이고, 다시 들어와도 유지된다
    client.post(f"/dalgona/rooms/{code}/activities/act1/group", headers=tokens[0], json={"group": 4})
    again = {"X-Dalgona-Token": client.post(f"/dalgona/rooms/{code}/join", json={"nickname": "학생0", "rejoin": True}).json()["player_token"]}
    assert _state(code, again)["group"] == 4
    # 건너뛰기가 만든 더미는 배정에 안 센다
    client.post(f"/dalgona/rooms/{code}/demo", headers=host, json={"votes": {"더미": {"0": "A"}}, "last_stage": 1})
    assert _state(code, _join(code, "학생7"))["group"] == 1  # 1·3·5모둠이 1명씩이라 가장 번호가 작은 1모둠
    assert host


def test_rejects_bad_input():
    code, _ = _new_room()
    assert client.get("/dalgona/rooms/0000/state").status_code == 404
    assert client.post(f"/dalgona/rooms/{code}/join", json={"nickname": "   "}).status_code == 422
    assert client.post(f"/dalgona/rooms/{code}/join", json={"nickname": "가" * 13}).status_code == 422
    assert client.post(f"/dalgona/rooms/{code}/vote", json={"option": "A"}).status_code == 401
    assert _state(code, {"X-Dalgona-Token": "모르는토큰".encode().hex()})["role"] == "none"


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok", name)
