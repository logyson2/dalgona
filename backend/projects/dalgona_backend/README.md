<!-- File: backend/projects/dalgona_backend/README.md -->
# dalgona_backend

- title: 달고나 합동 게임
- api_prefix: /dalgona/
- login_required: false (익명 공개, 학생은 QR로 입장)
- default_open: true
- template_source: none
- description: 달고나 틀로 합동 개념을 여는 QR 투표 게임
- owner_note: 수학 합동 단원 도입용

## 역할

세션 통신만 맡는다: 방 만들기·리셋·닫기, 입장, 투표 전달, 진행 단계 전달.
문제, 정답, 점수 계산은 `frontend/projects/dalgona_frontend/stages.ts` 쪽에 있다.

투표에서 들어온 학생(더미 제외)이 모두 답하면 `reveal_at`을 1.5초 뒤로 잡고(3·2·1 을 0.5초씩), 그 뒤에는 누가 state를 읽든 `revealed`로 넘긴다(`_settle`). 선생님 화면이 꺼져 있어도 진행된다.
`POST /rooms/{code}/step`(선생님): 보고 있는 수업 단계. state 의 `step`/`ssa` 로 학생 화면이 따라간다.

`POST /rooms/{code}/demo`(선생님): 모의수업용. 이름별 투표를 받아 없는 이름은 더미 학생으로 만들고, 이미 한 투표는 두고 `last_stage` 앞까지 빈 칸만 채운 뒤 `last_stage` 를 투표 단계로 연다(마지막 문제는 학생들이 직접 푼다). 더미 학생은 `reset` 때 지워져 실제 결과에 섞이지 않는다.

`POST /rooms/{code}/join` 에 `rejoin: true` 를 주면 같은 이름의 기존 학생을 새 토큰으로 옮겨 이어받는다(투표·모둠 유지, 이전 토큰은 무효). `rejoin` 없이 같은 이름이면 409 `SAME_NAME`.
`POST /rooms/{code}/activities/{act}/group`: 학생의 모둠. 방 단위라 활동 1~3에서 같고, `reset` 때 활동 결과와 함께 비운다. 새로 들어오는 학생은 **1~5모둠 중 가장 적은 곳에 자동 배정**된다(`_auto_group`; 6모둠은 더미 결과 전용). state 의 `group` 으로 학생 화면에 보여 준다.

## 자리 비움

학생 화면은 탭이 닫히거나 숨겨질 때(탭 전환·화면 잠김) `POST /rooms/{code}/leave` 를 `navigator.sendBeacon` 으로 보내 `away` 에 들어간다.
그 순간엔 헤더를 못 붙이므로 토큰을 본문(text/plain)으로도 받는다. 다시 요청하면 복귀.
보조로, 15초(`AWAY_AFTER_SEC`) 넘게 요청이 없어도 자리 비움으로 본다(학생 화면은 10초마다 요청한다). 롱폴링이 timeout 으로 끝날 때는 `last_seen` 을 올리지 않는다 — 이미 닫힌 화면일 수 있다.
롱폴링 중 `request.is_disconnected()` 로 끊김을 보는 코드도 있지만, 허브의 공용 `@app.middleware("http")`(BaseHTTPMiddleware) 아래에서는 끊김이 전달되지 않아 실제로는 잡히지 않는다. 그래서 신호 방식이 주된 수단이다.

"모두 답하면 자동 공개" 판정과 `active_count`·`vote_count` 는 자리 비움·더미를 뺀 학생만 센다. 투표하고 나간 학생의 표는 공개 뒤 득표수(`tallies`)에만 남는다.
`_sync_countdown`: 미투표자가 나가서 조건이 맞으면 그 순간 카운트다운이 시작되고, 미투표자가 돌아오거나(새로고침) 투표 중에 새 학생이 들어오면 돌던 카운트다운을 거둔다.

## 참여 기록 (`participation.py`)

`GET /rooms/{code}/participation`(선생님): 학생별로 수업 단계마다 방에 있던 시간(`present`), 화면을 벗어난 시간(`away`)·횟수(`leaves`), 직접 고른 표(`votes`, 건너뛰기가 채운 표는 뺀다), 활동별 제출 수(`submitted`), 작도를 끝까지 한 활동(`progress`, 활동 페이지가 `POST .../activities/{act}/progress` 로 알린다). 3초 미만은 이탈로 세지 않는다(새로고침). 탭 전환·화면 잠김·창 닫기만 잡히고, 화면을 켜 둔 채 딴 곳을 보는 것은 알 수 없다. 더미 학생은 없고, 리셋 때 비우며, 방과 함께 사라진다.

## 롱폴링

`GET /rooms/{code}/state?wait=<version>`: 방의 `version`이 그 번호와 달라질 때까지(최대 25초) 기다렸다가 응답한다.
입장·투표·진행·단계·리셋·더미·닫기와 카운트다운 종료마다 `touch(room)`이 번호를 올리고 기다리던 요청을 깨운다.
그래서 선생님이 넘기면 학생 화면이 왕복 지연만큼(수십 ms)만 늦게 바뀌고, 가만히 있을 땐 요청이 없다.
핸들러는 모두 `async def` 다: `asyncio.Event`는 이벤트 루프 스레드에서만 다뤄야 해서다. 메모리 상태라 워커는 하나여야 한다.

## 활동 결과 중계 (`activities.py`)

`/dalgona/rooms/{code}/activities/{act}`: 활동 페이지(활동 1~3)의 과제 설정(config, 선생님만)과 제출 행(rows, 들어온 사람 누구나)을 방 단위로 둔다.
행은 그대로 저장해 돌려주고 `id`·`at`만 서버가 붙인다. 활동마다 500행까지.

## 저장

아무것도 기록하지 않는다. 세션은 프로세스 메모리에만 있고, 새 세션을 시작하거나 4시간 동안 활동이 없거나
백엔드를 재시작하면 사라진다. uvicorn 워커가 하나라는 전제로 동작한다.

## 테스트

```bash
PYTHONPATH=backend python backend/tests/test_dalgona.py
```
