// File: frontend/projects/dalgona_frontend/stages.test.mjs
// 정답 표시는 사람이 적은 값이라, 좌표에서 합동 여부를 따로 계산해 맞춰 본다.
// 모든 꼭짓점 사이 거리 목록은 돌리고 뒤집어도 변하지 않고, 크기나 모양이 바뀌면 달라진다.
// 실행: node --experimental-strip-types frontend/projects/dalgona_frontend/stages.test.mjs
import assert from "node:assert/strict";
import { buildStages, transform } from "./stages.ts";

const distances = (points) => {
  const out = [];
  points.forEach((p, i) => points.slice(i + 1).forEach((q) => out.push(Math.hypot(p[0] - q[0], p[1] - q[1]))));
  return out.sort((a, b) => a - b);
};
const difference = (a, b) => {
  if (a.length !== b.length) return Infinity;
  const [da, db] = [distances(a), distances(b)];
  return Math.max(...da.map((x, i) => Math.abs(x - db[i])));
};

const stages = buildStages("1234");
assert.equal(stages.length, 10);
for (const stage of stages) {
  assert.deepEqual(stage.options.map((o) => o.id), ["A", "B", "C", "D"], stage.name);
  const correct = stage.options.filter((o) => o.correct);
  assert.equal(correct.length, 1, stage.name);
  assert.ok(difference(stage.mold, correct[0].points) < 0.05, `${stage.name} 정답이 틀과 합동이 아님`);
  for (const option of stage.options.filter((o) => !o.correct)) {
    assert.ok(difference(stage.mold, option.points) > 0.4, `${stage.name} ${option.note} 오답이 틀과 너무 비슷함`);
  }
  // 포개기 애니메이션의 끝 자세가 정답 위에 정확히 놓이는지
  const moved = transform(stage.mold, correct[0].rotate, correct[0].flip);
  moved.forEach((p, i) => {
    const q = correct[0].points[i];
    assert.ok(Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.05, `${stage.name} 포개기 자세`);
  });
  for (const points of [stage.mold, ...stage.options.map((o) => o.points)]) {
    assert.ok(Math.max(...points.map((p) => Math.hypot(p[0], p[1]))) <= 7.6, `${stage.name} 원판 밖으로 나감`);
  }
}

// 마지막 문제는 삼각형이어야 한다 (수업에서 게임의 마지막 삼각형으로 합동인 삼각형의 성질을 묻는다)
const last = stages[stages.length - 1];
assert.equal(last.name, "세모");
assert.equal(last.mold.length, 3);

assert.deepEqual(buildStages("1234"), stages, "같은 방의 모든 화면에서 보기 순서가 같아야 함");
const orders = new Set(
  ["1111", "2222", "3333", "4444"].map((seed) =>
    buildStages(seed).map((s) => s.options.find((o) => o.correct).id).join(""),
  ),
);
assert.ok(orders.size > 1, "방마다 보기 순서가 달라야 함");
console.log("ok stages");
