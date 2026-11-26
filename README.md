<!-- File: README.md -->
# 달고나 합동 수업 (dalgona)

중학교 1학년 「삼각형의 합동」 한 차시를 통째로 돌리는 수업 프로그램입니다.
선생님 화면 하나로 PPT(칠판 톤 HTML 슬라이드) → 달고나 QR 투표 게임 → 작도 활동 1·2·3 → 정리 → 참여 통계까지 ← → 키로 넘기고,
학생은 휴대폰으로 QR 을 찍어 들어와 투표하고 작도합니다.

- 도입: **달고나 게임** — 달고나 틀(기준 무늬)과 보기 네 개 중 합동인 것을 고르는 QR 투표. 마지막 문제는 삼각형.
- 활동 1: **SSS / SAS / ASA 작도** — 컴퍼스로 길이를 재고 원을 그려 교점을 찾는 방식. 모둠 비교판에 겹쳐 보기.
- 활동 2: **AAA 작도** — 직선 위에 B, C 를 찍고 각도기로 각을 맞춘다. 크기가 다른 삼각형이 나와 "크기" 반박.
- 활동 3: **SSA 작도** — 직각 · 둔각 · 예각 세 과제. 예각에서 삼각형이 두 가지 나와 "모양" 반박.
- 정리: 추측이 다듬어진 흐름, 합동 기호와 대응점 · 대응변 · 대응각.
- 참여 통계: 학생별 게임 답, 활동 제출 여부, 화면을 떠난 시간과 횟수.

수업 설계는 라카토스의 준경험주의(추측 → 반례 → 추측 개선)와 구성주의를 바탕으로 했습니다.
자세한 흐름과 화면별 동작은 [frontend/projects/dalgona_frontend/README.md](frontend/projects/dalgona_frontend/README.md),
API 는 [backend/projects/dalgona_backend/README.md](backend/projects/dalgona_backend/README.md) 에 있습니다.

## 구성

```
frontend/                    Next.js 14 (App Router)
  app/dalgona/page.tsx       /dalgona 한 페이지 (선생님 · 학생 공용)
  projects/dalgona_frontend/ 수업 페이지(page.tsx), 슬라이드(slides.tsx), 통계(stats.tsx), 게임 문제(stages.ts)
  public/dalgona/act*.html   작도 활동 1 · 2 · 3 — 의존성 없는 단일 HTML + Canvas (파일만 열어도 혼자 쓸 수 있음)
backend/                     FastAPI
  app/main.py                CORS + 라우터 (독립 실행용 껍데기)
  projects/dalgona_backend/  방 만들기 · 입장 · 투표 · 작도 결과 모으기 · 참여 통계 (전부 메모리)
  tests/test_dalgona.py      16개 테스트
```

이 코드는 개인 프로젝트 허브(moonpage)에서 쓰던 것을 그대로 떼어낸 것이라, 폴더 이름과 README 의 "허브" 라는 말은 거기서 온 것입니다.

## 로컬에서 돌려 보기

백엔드 (Python 3.10 이상):

```bash
cd backend
python3 -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --port 8000
```

프론트 (Node 18 이상):

```bash
cd frontend
npm install
npm run dev          # http://localhost:3000/dalgona
```

브라우저에서 `http://localhost:3000/dalgona` 를 열면 수업 의도 슬라이드부터 시작합니다. 오른쪽 위 `입장 QR · 방 만들기` 를 누르면 방이 생기고,
학생은 QR(= `/dalgona?room=방코드`)로 들어옵니다. 같은 컴퓨터에서 학생 화면을 보려면 다른 브라우저 창에 그 주소를 열면 됩니다.

- 백엔드 주소를 바꾸려면 프론트에 `NEXT_PUBLIC_DALGONA_API_BASE_URL`, 프론트 주소를 바꾸면 백엔드에 `DALGONA_BACKEND_CORS_ORIGINS`(쉼표 구분)를 넘깁니다.
- 방 · 투표 · 결과는 서버 메모리에만 있어 백엔드를 재시작하면 사라집니다. 수업 한 번 단위로 쓰는 설계입니다.
- 선생님 화면의 `더미 결과 채우기` 로 학생 없이도 비교판과 통계를 시연할 수 있습니다(모둠마다 4개가 되도록 채움).

## 검사

```bash
cd backend && pytest                       # 방 · 투표 · 롱폴링 · 자동 모둠 배정 · 참여 통계
cd frontend && npm run typecheck && npm test   # tsc, 게임 문제의 정답 표시를 좌표로 재검산
```

## 배포

프론트는 Vercel 같은 Next.js 호스팅, 백엔드는 uvicorn 한 프로세스면 충분합니다(교실 한 반 규모).
롱폴링을 쓰므로 프록시의 응답 대기 시간은 15초 이상으로 둡니다.
실제 수업에서는 프론트를 Vercel 에, 백엔드를 작은 VM 의 systemd 서비스로 올려 썼습니다.

## 라이선스

MIT — [LICENSE](LICENSE)
