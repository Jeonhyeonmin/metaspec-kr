/* 분량 보강 재료 배분 회귀 테스트.
   검색 수집 18,562자가 보강 입력에서 11,000자로 줄고 백과·
   커뮤니티가 통째로 버려져 2,469자에서 멈추던 구조를 막는다. */
import assert from "node:assert/strict";
import { STAGE_MATERIAL_CAPS, buildSourceMaterial, cleanMaterialExcerpt, expandInstruction, unusedMaterialFacts } from "../functions/api/admin/_length-expand.js";
import { readFileSync } from "node:fs";

const mat = (kind, host, chars) => ({ kind, host, url: `https://${host}/x`, title: host, excerpt: "가".repeat(chars) });
const materials = [
  mat("official", "store.steampowered.com", 3200),
  mat("official", "xbox.com", 3200),
  mat("official", "playstation.com", 348),
  mat("news", "candidate.example", 3500),
  mat("news", "walmart.com", 1902),
  mat("news", "metacritic.com", 3200),
  mat("news", "ign.com", 3200),
  mat("reference", "en.wikipedia.org", 3200),
  mat("community", "reddit.com", 3200),
];

for (const stage of ["research", "writing", "expand", "editing"]) {
  const input = buildSourceMaterial(materials, stage);
  const total = input.reduce((s, m) => s + m.excerpt.length, 0);
  assert.ok(input.some((m) => m.kind === "community"), `${stage}: 커뮤니티 재료가 입력에서 버려짐`);
  assert.ok(input.some((m) => m.kind === "reference"), `${stage}: 백과 재료가 입력에서 버려짐`);
  assert.equal(input.length, materials.length, `${stage}: 출처가 통째로 버려짐 (${input.length}/${materials.length})`);
  assert.ok(total <= STAGE_MATERIAL_CAPS[stage].totalCap, `${stage}: 입력 상한 초과 ${total}`);
  console.log(stage, "sources", input.length, "chars", total);
}
const expand = buildSourceMaterial(materials, "expand");
const expandTotal = expand.reduce((s, m) => s + m.excerpt.length, 0);
assert.ok(expandTotal >= 8500 && expandTotal <= 14000, `보강 재료 상한 14,000자 위반 ${expandTotal}`);

// 상점 내비게이션 앞부분은 본문 표지부터 쓴다
assert.equal(cleanMaterialExcerpt("Sign in Store Home Wishlist " + "x".repeat(200) + "About This Game 실제 게임 설명이다."), "실제 게임 설명이다.");

// 미사용 사실: 본문에 없는 사실만 남는다
const research = {
  verified_facts: [
    { fact: "개발사는 Quarter Up이며 3대3 태그 격투게임이다", source_url: "https://example.com/a" },
    { fact: "출시일은 2026년 4월 30일이고 플랫폼은 플레이스테이션5와 엑스박스다", source_url: "https://example.com/b" },
  ],
  community_reactions: ["레딧에서는 태그 시스템 속도에 대한 기대가 크다"],
  statistics: [{ label: "메타크리틱 점수", value: "82점", source_url: "https://example.com/c" }],
};
const unused = unusedMaterialFacts(research, "개발사는 Quarter Up이며 3대3 태그 격투게임이다. ".repeat(10));
assert.ok(!unused.some((u) => u.text.includes("Quarter Up")), "이미 쓴 사실이 미사용으로 남음");
assert.ok(unused.some((u) => u.text.includes("2026년")), "안 쓴 출시일 사실이 빠짐");
assert.ok(unused.some((u) => u.kind === "community_reaction"), "커뮤니티 반응이 빠짐");

// 보강 지시: 필요한 추가 분량 숫자와 보류 금지
const instruction = expandInstruction({ prose: 2469, unusedCount: 6 });
assert.ok(instruction.includes("2469자") && instruction.includes("931자"), "필요 추가 분량 숫자 없음");
assert.ok(instruction.includes("보류를 권고"), "미사용 사실이 있는데 보류 금지 문구 없음");

// 수동 수정 경로도 저장된 검색 재료를 넘긴다
const gateIndex = readFileSync(new URL("../functions/api/admin/quality-gate/index.ts", import.meta.url), "utf8");
assert.ok(gateIndex.includes("buildSourceMaterial(savedState?.material?.materials"), "수동 수정에 검색 재료 미전달");
assert.ok(!gateIndex.includes("길이 제한은 없다"), "옛 모순 지시 잔존");
const draftSystem = readFileSync(new URL("../functions/api/admin/_draft-system.ts", import.meta.url), "utf8");
assert.ok(draftSystem.includes("_unused_material_facts: attemptUnused"), "작성 보강에 미사용 사실 미전달");
assert.ok(draftSystem.includes("buildSourceMaterial(material.materials"), "단계 입력 배분 미적용");

console.log("test_length_expand: ok");
