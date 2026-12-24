import assert from "node:assert";
import {
  ensureFactCheckClaims,
  extractFactCheckClaims,
  persistFactCheckClaims,
} from "../functions/api/admin/_fact-check-repair.js";

const context = {
  candidate: {
    title: "Capcom Pragmata feedback report",
    title_ko: "캡콤 프래그마타 개발자 피드백 보도",
    summary_ko: "캡콤 개발자는 프래그마타 초기 플레이어 피드백이 혹독해 여러 차례 연기가 이어졌다고 밝혔다. 개발진은 피드백을 반영한 결과물이 그만한 가치가 있었다고 설명했다.",
    url: "https://example.com/pragmata-feedback",
  },
  research: {
    key_facts: [
      "캡콤 개발자는 프래그마타 초기 플레이어 피드백이 혹독했다고 밝혔다.",
      "혹독한 피드백은 프래그마타의 여러 차례 연기로 이어졌다.",
      "개발진은 피드백 반영 결과물이 그만한 가치가 있었다고 설명했다.",
    ],
    sources: [{ url: "https://example.com/pragmata-feedback" }],
  },
  draft: {
    title: "캡콤 프래그마타, 혹독한 피드백 뒤 연기 반복",
    summary: "캡콤 개발자는 초기 피드백이 혹독해 연기가 반복됐다고 밝혔다.",
    body_markdown: "## 핵심 사실\n\n캡콤 개발자는 프래그마타 초기 플레이어 피드백이 혹독했다고 밝혔다. 그 피드백은 여러 차례 연기로 이어졌다. 개발진은 결과물이 그만한 가치가 있었다고 설명했다.\n\n## 독자 판단\n\n연기 뒤 완성도가 실제로 나아졌는지가 관건이다.",
  },
  source_urls: ["https://example.com/pragmata-feedback"],
  source_material: [{
    url: "https://example.com/pragmata-feedback",
    excerpt: "캡콤 개발자는 프래그마타 초기 플레이어 피드백이 혹독해 여러 차례 연기가 이어졌다고 밝혔다. 개발진은 피드백을 반영한 결과물이 그만한 가치가 있었다고 설명했다.",
  }],
};

const extracted = extractFactCheckClaims(context);
assert.ok(extracted.length >= 3, "at least three claims extracted");
assert.ok(extracted.every((claim) => claim.evidence.length >= 1), "every claim has evidence");
assert.ok(extracted.some((claim) => claim.verification_status === "supported"), "source-backed claim supported");
assert.ok(!extracted.some((claim) => claim.claim_text.includes("관건")), "pure judgement excluded");

class FakeDb {
  constructor() {
    this.claims = [];
    this.evidence = [];
    this.sources = [];
    this.nextClaimId = 1;
    this.nextSourceId = 1;
  }
  prepare(sql) {
    const db = this;
    return {
      binds: [],
      bind(...values) { this.binds = values; return this; },
      async run() {
        if (sql.startsWith("INSERT INTO claims")) {
          const [articleId, runId, text, hash, type, status, confidence] = this.binds;
          const existing = db.claims.find((row) => row.article_id === articleId && row.normalized_claim_hash === hash);
          if (existing) Object.assign(existing, { claim_type: type, verification_status: status, confidence });
          else db.claims.push({ id: db.nextClaimId++, article_id: articleId, created_by_run_id: runId, claim_text: text, normalized_claim_hash: hash, claim_type: type, verification_status: status, confidence });
          return { meta: { changes: 1 } };
        }
        if (sql.startsWith("INSERT OR IGNORE INTO sources")) {
          const [name, publisher, baseUrl, canonicalUrl] = this.binds;
          let row = db.sources.find((s) => s.canonical_url === canonicalUrl);
          if (!row) { row = { id: db.nextSourceId++, name, canonical_url: canonicalUrl }; db.sources.push(row); }
          return { meta: { changes: 1, last_row_id: row.id } };
        }
        if (sql.startsWith("INSERT OR IGNORE INTO claim_evidence")) {
          const [claimId, sourceId, url, canonicalUrl, excerpt, excerptHash, stance] = this.binds;
          const duplicate = db.evidence.some((row) => row.claim_id === claimId && row.canonical_url === canonicalUrl && row.excerpt_hash === excerptHash);
          if (!duplicate) db.evidence.push({ claim_id: claimId, source_id: sourceId, evidence_url: url, canonical_url: canonicalUrl, excerpt, excerpt_hash: excerptHash, stance });
          return { meta: { changes: duplicate ? 0 : 1 } };
        }
        if (sql.startsWith("UPDATE claim_evidence SET source_id")) {
          const [sourceId, claimId, canonicalUrl] = this.binds;
          for (const row of db.evidence) if (row.claim_id === claimId && row.canonical_url === canonicalUrl && row.source_id == null) row.source_id = sourceId;
          return { meta: { changes: 1 } };
        }
        if (sql.startsWith("ALTER TABLE")) return { meta: { changes: 0 } };
        throw new Error("unexpected run SQL: " + sql);
      },
      async first() {
        if (sql.startsWith("SELECT COUNT(*)")) return { count: db.claims.filter((row) => row.article_id === this.binds[0]).length };
        if (sql.startsWith("SELECT id FROM sources")) {
          return db.sources.find((row) => row.canonical_url === this.binds[0]) || null;
        }
        if (sql.startsWith("SELECT id FROM claims")) {
          return db.claims.find((row) => row.article_id === this.binds[0] && row.normalized_claim_hash === this.binds[1]) || null;
        }
        throw new Error("unexpected first SQL: " + sql);
      },
      async all() {
        if (sql.startsWith("SELECT claim_text FROM claims")) {
          return { results: db.claims.filter((row) => row.article_id === this.binds[0]) };
        }
        throw new Error("unexpected all SQL: " + sql);
      },
    };
  }
}

const db = new FakeDb();
// AI가 빈 배열을 준 상황을 흉내 낸다. ensure가 주장·근거를 채워야 한다.
const repaired = await ensureFactCheckClaims(db, 11, context);
assert.equal(repaired.before, 0);
assert.ok(repaired.after >= 3, "claims stored for existing draft");
assert.ok(repaired.evidenceInserted >= 3, "evidence stored for existing draft");
assert.equal(db.claims.length, repaired.after);
assert.ok(db.evidence.length >= 3);
assert.ok(db.evidence.every((row) => row.source_id), "claim_evidence.source_id filled via ensureSourceId");

// 다시 실행해도 중복 주장이 늘지 않는다.
const again = await ensureFactCheckClaims(db, 11, context);
assert.equal(again.after, repaired.after);
assert.equal(again.claimsInserted, 0);

// AI 주장의 confidence 0~100 표기와 중복도 안전하게 저장된다.
const aiDb = new FakeDb();
const persisted = await persistFactCheckClaims(aiDb, 12, [
  { claim_text: "프래그마타 피드백은 혹독했다.", claim_type: "fact", verification_status: "supported", confidence: 85, evidence: [{ url: "https://example.com/a", excerpt: "혹독한 피드백", stance: "supports" }] },
  { claim_text: "프래그마타 피드백은 혹독했다.", claim_type: "fact", verification_status: "supported", confidence: 85, evidence: [{ url: "https://example.com/a", excerpt: "혹독한 피드백", stance: "supports" }] },
]);
assert.equal(persisted.claimsInserted, 1);
assert.equal(aiDb.claims[0].confidence, 0.85);
assert.equal(aiDb.evidence.length, 1);

console.log("fact check repair tests passed");

/* 핵심 주장 필터에 걸리는 문장이 없어도 본문 선언문을 미확인
   주장으로 남겨 주장 목록이 비지 않는다. */
const fallback = extractFactCheckClaims({
  draft: { body_markdown: "## 핵심 사실\n\n새로운 캐릭터의 배경 이야기가 이번 발표의 중심에 놓였다. 시리즈 특유의 격투 흐름은 그대로 유지되는 방향으로 보인다. 팬들의 반응은 공개 직후부터 엇갈리는 모습을 보였다." },
  source_urls: ["https://example.com/injustice"],
});
assert.ok(fallback.length >= 3, "fallback claims fill the registry");
assert.ok(fallback.every((claim) => claim.verification_status === "unverified"), "fallback claims are not inflated to supported");
