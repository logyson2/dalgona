/* File: frontend/app/page.tsx */
import { redirect } from "next/navigation";

// 수업 페이지는 /dalgona 하나뿐이다(학생 QR 주소도 /dalgona?room=코드).
export default function Home() {
  redirect("/dalgona");
}
