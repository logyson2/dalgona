/* File: frontend/app/layout.tsx */
import type { Metadata, Viewport } from "next";

import "./globals.css";

export const metadata: Metadata = {
  title: "달고나 합동 수업",
  description: "달고나 틀로 합동을 여는 QR 투표 게임과 삼각형 작도 활동",
};

export const viewport: Viewport = {
  themeColor: "#191919",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ko">
      <body>{children}</body>
    </html>
  );
}
