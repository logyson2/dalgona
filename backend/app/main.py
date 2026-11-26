# File: backend/app/main.py
"""달고나 수업 API 서버(독립 실행용).

수업 로직은 전부 projects/dalgona_backend 에 있고, 이 파일은 CORS 를 열고 라우터를 붙이기만 한다.
방·투표·작도 결과는 메모리에만 두므로 서버를 재시작하면 모두 사라진다(수업 한 번 단위로 쓰는 설계).

실행: cd backend && uvicorn app.main:app --port 8000
"""
from __future__ import annotations

import os

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from projects.dalgona_backend.router import router

app = FastAPI(title="dalgona", docs_url="/docs")

# 프론트 주소. 여러 개면 쉼표로 구분한다.
_origins = [
    o.strip()
    for o in os.getenv("DALGONA_BACKEND_CORS_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000").split(",")
    if o.strip()
]
app.add_middleware(CORSMiddleware, allow_origins=_origins, allow_methods=["*"], allow_headers=["*"])
app.include_router(router)


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}
