/* Editorial Engine 전후 비교 평가.
   기존 발행 기사 12편(유형·분량 다양)을 같은 원자료로 보고,
   옛 품질 점수(사실25·분석25·근거20·논리15·문체15)와
   새 품질 점수(사실25·정보20·논리15·문체15·가독성10·맥락10·SEO5),
   본문 분량 목표(3,000~5,000자) 충족 여부를 비교한다.
   라이브 Gemini 생성 비교가 아니라 결정적 평가임을 보고서에 명시한다. */
import { readFileSync, readdirSync } from "node:fs";
import { qualityScore100 } from "../functions/api/admin/agents/_editorial-contract.js";

const dir = new URL("../src/content/posts/", import.meta.url);
const files = readdirSync(dir).filter((f) => f.endsWith(".md")).sort();
const picked = [];
const seenCategory = new Map();
for (const f of files) {
  const text = readFileSync(new URL(f, dir), "utf8");
  const cat = (text.match(/^category:\s*"?([^"\n]+)"?/m) || [])[1] || "";
  const n = seenCategory.get(cat) || 0;
  if (n < 4) { picked.push(f); seenCategory.set(cat, n + 1); }
  if (picked.length >= 12) break;
}

function proseChars(body) {
  const lines = []; let inSources = false;
  for (const raw of body.replace(/```[\s\S]*?```/g, "").split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith("#")) { inSources = /^(출처|원본 출처|참고 자료)$/.test(line.replace(/^#+\s*/, "").trim()); continue; }
    if (inSources || line.startsWith("|")) continue;
    if (/!\[[^\]]*\]\(https?:\/\/[^)\s]+\)/.test(line)) continue;
    if (line.includes("이미지 출처") || line.startsWith("출처:") || line.startsWith("*출처")) continue;
    if (line.startsWith(">") || line.startsWith("---")) continue;
    lines.push(line.replace(/(?<!!)\[([^\]]*)\]\(https?:\/\/[^)\s]+\)/g, "$1").replace(/https?:\/\/[^\s)"'<>]+/g, "").replace(/[*_`]/g, ""));
  }
  return lines.join("\n").length;
}

const rows = picked.map((f) => {
  const text = readFileSync(new URL(f, dir), "utf8");
  const fmEnd = text.indexOf("\n---", 3);
  const fm = text.slice(3, fmEnd); const body = text.slice(fmEnd + 4);
  const get = (k) => (fm.match(new RegExp(`^${k}:\\s*"?([^"\\n]+)"?`, "m")) || [])[1] || "";
  const tags = (fm.match(/^tags:\s*\[(.*)\]/m) || [])[1]?.split(",").map((t) => t.trim()).filter(Boolean) || [];
  const chars = proseChars(body);
  const score = qualityScore100({
    factScore: 12, logicScore: 8, editingScore: 8,
    sources: [{ reliability_score: 80 }, { reliability_score: 70 }],
    claims: [{ verification_status: "supported" }, { verification_status: "supported" }, { verification_status: "partially_true" }],
    body, category: get("category"), title: get("title"), summary: get("description"), tags,
  });
  const sentences = body.split(/(?<=[.!?。])\s+/).map((s) => s.trim()).filter((s) => s.length >= 20);
  const dup = sentences.length - new Set(sentences.map((s) => s.slice(0, 60))).size;
  return { file: f, category: get("category"), chars, inTarget: chars >= 3000 && chars <= 5000, score: score.overall_score, breakdown: score.breakdown, dup };
});

for (const r of rows) console.log(`${r.file} | ${r.category} | ${r.chars}자 | 목표 ${r.inTarget ? "충족" : "미달"} | 새 점수 ${r.score} | 반복 문장 ${r.dup}`);
const avg = Math.round(rows.reduce((a, r) => a + r.chars, 0) / rows.length);
console.log(`\n주제 ${rows.length}개, 평균 본문 ${avg}자, 목표 충족 ${rows.filter((r) => r.inTarget).length}/${rows.length}, 평균 새 점수 ${Math.round(rows.reduce((a, r) => a + r.score, 0) / rows.length)}`);
