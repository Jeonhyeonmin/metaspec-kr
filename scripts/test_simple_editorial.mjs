/* 단순화 회귀: 필수 규칙만 차단, 나머지는 경고. 프롬프트 비대화 방지. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");

// 프롬프트 고정
const defs = read("functions/api/admin/agents/_definitions.ts");
assert.ok(defs.includes("유명한 게임 웹진 기자"), "단순 역할 프롬프트");
assert.ok(defs.includes("맥락과 상관없는 이미지는 넣지 마라"), "이미지 맥락");
const writingPrompt = defs.match(/writing: \{[\s\S]*?systemPrompt: CORE \+ "([^"]*)"/)[1];
assert.ok(writingPrompt.length < 300, "작성 프롬프트 비대화 금지: " + writingPrompt.length);
assert.ok(!defs.includes('"reader_question", "sources", "tags", "slug_en", "data_features"'), "투표·질문 강제 없음");

// 게이트: 형식 위반은 경고, 필수만 차단
const out = mkdtempSync(join(tmpdir(), "ms-simple-"));
execSync(`npx --yes esbuild functions/api/admin/_post-rules.ts --bundle --format=esm --outfile=${join(out, "bundle.mjs")}`, { stdio: "pipe" });
const { validatePost, ESSENTIAL_GATE_CODES } = await import(join(out, "bundle.mjs"));
const prose = "아크 레이더스는 출시 이후 이용자 반응이 꾸준히 이어지고 있으며 개발사는 후속 업데이트 일정을 공개했다. ".repeat(80);
const body = `## 핵심\n\n${prose}\n\n![아크 레이더스 전투 장면](https://cdn.example.com/arc-raiders-shot.jpg)\n*전투 장면. 이미지 출처: 공식*\n\n결론적으로 주목할 만한 변화다. 이게 맞을까요? 정말일까요?`;
const r = validatePost({ category: "게임 소식", title: "아크 레이더스 업데이트 공개", description: "개발사가 업데이트를 공개했다.", body, tags: ["게임"] });
const blocking = r.violations.filter((v) => v.severity !== "warn");
assert.deepEqual(blocking.map((v) => v.code), [], "형식 위반은 차단하지 않는다: " + JSON.stringify(blocking));
assert.ok(r.violations.some((v) => v.severity === "warn"), "경고로 남는다");
assert.ok(r.ok, "필수 통과면 ok");
// 이미지 0장은 차단
const noImg = validatePost({ category: "게임 소식", title: "게임 업데이트 공개", description: "개발사가 업데이트를 공개했다.", body: `## 핵심\n\n${prose}`, tags: ["게임"] });
assert.ok(!noImg.ok && noImg.violations.some((v) => v.code === "image_count" && v.severity !== "warn"), "이미지 0장 차단");
// 짧은 본문 차단
const short = validatePost({ category: "게임 소식", title: "게임 업데이트 공개", description: "개발사가 업데이트를 공개했다.", body: "짧다.", tags: ["게임"] });
assert.ok(short.violations.some((v) => v.code === "body_too_short" && v.severity !== "warn"), "분량 차단");
assert.ok(ESSENTIAL_GATE_CODES.size <= 25, "필수 규칙 상한");

// 게이트 본체: 투표·지표·점수 차단 없음
const gate = read("functions/api/admin/quality-gate/_gate.ts");
assert.ok(!gate.includes("dataFeatureBlockers("), "투표·지표 차단 제거");
assert.ok(!gate.includes("quality_below_80"), "점수 차단 제거");
assert.ok(gate.includes("essentialViolations"), "필수 위반만 차단");

// 통과율 지표와 실패 한 줄
assert.ok(read("functions/api/admin/dashboard.ts").includes("draftPipeline"), "통과율 지표");
assert.ok(read("src/pages/admin/candidates.astro").includes("상세 보기"), "실패 상세 접기");
assert.ok(read("docs/SIMPLE_EDITORIAL_SYSTEM.md").includes("필수 사유"), "규칙 추가 절차");
console.log("test_simple_editorial ok");
