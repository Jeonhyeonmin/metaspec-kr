/* 분량 보강 재료 배분과 미사용 사실 계산.
   검색으로 재료를 모아도 단계 입력 상한을 공식 출처부터 순서대로
   채우면 상점 내비게이션 문구가 앞자리를 차지하고 백과·커뮤니티
   재료는 통째로 버려졌다(2026-12-25 Invincible VS: 수집 18,562자
   중 보강 입력 11,000자, 커뮤니티·백과 0곳). 모든 출처에 최소
   몫을 먼저 주고 남은 상한을 종류 순으로 나눠, 수집한 재료가
   작성·보강 입력에 실제로 들어가게 한다. */

/* 재료 상한(2026-12-25 축소): 사고 높음(HIGH) 작성·편집이
   시간 초과하지 않게 작성·보강 7,000자, 편집 6,500자로 줄인다.
   출처 다양성은 최소 몫으로 지키고 총량만 줄인다. */
export const STAGE_MATERIAL_CAPS = {
  research: { excerptLimit: 2200, totalCap: 12000 },
  writing: { excerptLimit: 1500, totalCap: 7000 }, /* 재료 총량을 줄여 작성 호출 입력과 응답 시간을 낮춘다 */
  expand: { excerptLimit: 1500, totalCap: 7000 },
  editing: { excerptLimit: 1300, totalCap: 6500 },
  fact_check: { excerptLimit: 1200, totalCap: 6000 },
  planning: { excerptLimit: 0, totalCap: 0 },
};

const KIND_RANK = { official: 0, news: 1, reference: 2, unknown: 3, community: 4 };
const MIN_SHARE = 500;

/* 상점 페이지 발췌 앞부분의 내비게이션·법적 문구가 재료 몫을
   먹는 것을 줄인다. 본문 시작 표지가 앞부분에 있으면 그 지점부터
   쓴다. 표지가 없으면 원문을 그대로 둔다. */
const BODY_MARKERS = ["About This Game", "About the game", "게임 정보", "Description", "게임 설명", "Summary", "개요"];
export function cleanMaterialExcerpt(excerpt) {
  const text = String(excerpt || "");
  for (const marker of BODY_MARKERS) {
    const at = text.indexOf(marker);
    if (at > 120 && at < 1800) return text.slice(at + marker.length).trim();
  }
  return text;
}

export function buildSourceMaterial(materials, stage) {
  const caps = STAGE_MATERIAL_CAPS[stage] || STAGE_MATERIAL_CAPS.editing;
  if (!caps.excerptLimit) return [];
  const sorted = [...(materials || [])]
    .map((m) => ({ ...m, excerpt: cleanMaterialExcerpt(m.excerpt) }))
    .filter((m) => String(m.excerpt || "").length >= 80)
    .sort((a, b) => (KIND_RANK[a.kind] ?? 3) - (KIND_RANK[b.kind] ?? 3));
  const alloc = new Map(sorted.map((m) => [m, 0]));
  let remaining = caps.totalCap;
  /* 1차: 모든 출처에 최소 몫. 커뮤니티·백과가 상한에서 밀려
     통째로 사라지는 것을 막는다. */
  for (const m of sorted) {
    if (remaining <= 0) break;
    const share = Math.min(MIN_SHARE, caps.excerptLimit, m.excerpt.length, remaining);
    alloc.set(m, share);
    remaining -= share;
  }
  /* 2차: 남은 상한을 공식·뉴스 순으로 깊게 채운다. */
  for (const m of sorted) {
    if (remaining <= 0) break;
    const room = Math.min(caps.excerptLimit, m.excerpt.length) - alloc.get(m);
    const add = Math.min(room, remaining);
    if (add > 0) { alloc.set(m, alloc.get(m) + add); remaining -= add; }
  }
  return sorted
    .map((m) => ({
      url: m.url, host: m.host, kind: m.kind || "news", title: m.title,
      snippet_only: m.snippet_only, excerpt: m.excerpt.slice(0, alloc.get(m)),
    }))
    .filter((m) => m.excerpt.length >= 80);
}

function factTokens(text) {
  return [...new Set(String(text || "").toLowerCase()
    .replace(/[^a-z0-9가-힣]+/g, " ").split(/\s+/)
    .filter((t) => t.length >= 3 || /\d/.test(t)))];
}

/* 조사에서 확인됐지만 본문에 아직 안 들어간 사실 목록.
   보강 AI가 재료 전체와 본문을 스스로 대조하게 두면 이미 쓴
   내용만 다듬고 길이가 늘지 않았다. 안 쓴 사실을 명시해 넘긴다. */
export function unusedMaterialFacts(research, draftBody, limit = 12) {
  const body = String(draftBody || "").toLowerCase();
  const pool = [];
  for (const f of research?.verified_facts || []) {
    if (f?.fact) pool.push({ kind: "fact", text: String(f.fact), source_url: f.source_url || null });
  }
  for (const s of research?.statistics || []) {
    if (s?.label && s?.value) pool.push({ kind: "statistic", text: `${s.label}: ${s.value}`, source_url: s.source_url || null });
  }
  for (const q of research?.direct_quotes || []) {
    if (q?.quote) pool.push({ kind: "quote", text: `${q.speaker ? q.speaker + ": " : ""}${q.quote}`, source_url: q.source_url || null });
  }
  for (const c of research?.contextual_information || []) {
    if (c) pool.push({ kind: "context", text: String(c), source_url: null });
  }
  for (const r of research?.community_reactions || []) {
    if (r) pool.push({ kind: "community_reaction", text: String(r), source_url: null });
  }
  const unused = [];
  for (const item of pool) {
    const tokens = factTokens(item.text);
    if (!tokens.length) continue;
    const hits = tokens.filter((t) => body.includes(t)).length;
    if (hits / tokens.length < 0.35) unused.push(item);
    if (unused.length >= limit) break;
  }
  return unused;
}

/* 검증·편집이 본문을 잘라 분량을 무너뜨리는 것을 코드로 막는다.
   프롬프트로 "90% 미만으로 줄이지 마라"고 해도 편집 AI가 배경·
   맥락까지 지워 3,000자 아래로 떨어지는 일이 반복됐다
   (2026-12-25 본문 2,270자 차단). 핵심 주장만 검증하면 되므로,
   편집 결과가 하한 아래로 떨어지거나 하한 미만 초안을 더 줄이면
   그 편집본을 받지 않고 편집 전 본문을 유지한다. 5,000자 초과
   정리는 허용한다. */
export function acceptEditedProse(before, after, min = 3000) {
  if (before >= min) return after >= min;
  return after >= before;
}

/* 본문 분량이 모자라면 같은 재료로 보강만 반복하지 말고 인터넷
   검색 취합을 다시 돌려 새 재료를 붙인다(2026-12-25 지시).
   무한 재시도는 막고 최대 2회까지만 재서치한다. */
export const MAX_RERESEARCH_ROUNDS = 0; /* 재서치 반복 제거(2026-12-25) */
export function shouldReresearch(prose, rounds = 0, min = 3000) {
  return prose < min && Number(rounds || 0) < MAX_RERESEARCH_ROUNDS;
}

/* 재서치로 모은 재료를 기존 재료에 합친다. 같은 URL은 더 긴
   발췌를 남기고, 출처·이미지·검색 수치는 누적한다. */
export function mergeMaterial(existing, fresh) {
  const byUrl = new Map();
  for (const m of [...(existing?.materials || []), ...(fresh?.materials || [])]) {
    if (!m?.url) continue;
    const prev = byUrl.get(m.url);
    if (!prev || String(m.excerpt || "").length > String(prev.excerpt || "").length) byUrl.set(m.url, m);
  }
  const materials = [...byUrl.values()];
  const imageByUrl = new Map();
  for (const img of [...(existing?.imageCandidates || []), ...(fresh?.imageCandidates || [])]) {
    if (img?.url && !imageByUrl.has(img.url)) imageByUrl.set(img.url, img);
  }
  return {
    ...(existing || {}),
    cross: fresh?.cross?.length ? fresh.cross : (existing?.cross || []),
    materials,
    sourceUrls: [...new Set([...(existing?.sourceUrls || []), ...(fresh?.sourceUrls || []), ...materials.map((m) => m.url)])],
    searchedCount: Number(existing?.searchedCount || 0) + Number(fresh?.searchedCount || 0),
    searchDiagnostics: fresh?.searchDiagnostics || existing?.searchDiagnostics || [],
    materialChars: materials.reduce((sum, m) => sum + String(m.excerpt || "").length, 0),
    imageCandidates: [...imageByUrl.values()].slice(0, 6),
    metrics: fresh?.metrics?.length ? fresh.metrics : (existing?.metrics || []),
    steamData: { ...(existing?.steamData || {}), ...(fresh?.steamData || {}) },
  };
}

/* 보강 지시: 현재 분량과 필요한 추가 분량을 숫자로 주고, 미사용
   사실이 있으면 보류 권고로 빠져나가지 못하게 한다. */
export function expandInstruction({ prose, unusedCount = 0, target = 3400 }) {
  const need = Math.max(0, target - prose);
  const base = `본문 산문이 ${prose}자로 최소 조건 3,000자에 못 미친다. 이번 반환에서 산문을 최소 ${need}자 이상 새로 추가해 ${target}자 안팎(3,000자 이상(상한 없음) 안)으로 만들어 전체를 반환하라. 기존 문장을 다듬기만 하고 길이가 그대로면 실패다. 반복·수식어·없는 사실로 채우지 말고, source_material과 _unused_material_facts에 있는 검증된 배경·공식 발언·실제 시스템·사례 비교·커뮤니티 반응(반응은 반응으로 구분)만으로 채워라.`;
  if (unusedCount > 0) {
    return base + ` _unused_material_facts에 본문에 아직 안 들어간 사실이 ${unusedCount}건 있다. 그중 최소 ${Math.min(5, unusedCount)}건을 본문 문단으로 실제로 녹여라. 재료가 부족하다는 이유로 보류를 권고하거나 짧게 반환하지 마라.`;
  }
  return base + " 검증된 재료가 부족하면 보류하지 말고 source_material의 커뮤니티 반응·배경·맥락으로 문단을 채워라. 커뮤니티 내용은 반응으로 구분하고, 핵심 주장만 출처 있는 것만 써라.";
}
