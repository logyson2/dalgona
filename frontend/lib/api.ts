/* File: frontend/lib/api.ts */
// 백엔드 주소. 배포할 때는 NEXT_PUBLIC_DALGONA_API_BASE_URL 로 넘긴다(끝에 / 없이).
export const apiBase = process.env.NEXT_PUBLIC_DALGONA_API_BASE_URL || "http://localhost:8000";
