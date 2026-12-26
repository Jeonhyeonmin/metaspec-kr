/* 기사 이미지 적절성 판정.
   본문을 분석해 핵심 주제 토큰과 수치 지표를 뽑고, 각 이미지가
   주제와 맞는지·캡션과 출처가 있는지를 판정한다. 부적절하면
   수리 단계가 둘 중 하나를 반드시 한다: 인터넷 검색으로 본문에
   맞는 이미지를 삽입하거나, 실제 수치로 메타스펙 로고가 들어간
   그래프 이미지를 만들어 삽입한다(2026-12-25 사용자 지시).
   가짜 수치는 만들지 않는다. */
import { chartImageUrl } from "../_chart-svg.js";

const ROLE_WORDS = /^(producer|director|developer|designer|writer|creator|studio|team|dev|ceo|president)$/i;
const STOP = new Set(["the", "and", "for", "with", "game", "games"]);
/* 공식 스토어·플랫폼 스크린샷은 주소에 게임명이 없어도 주제
   이미지로 본다. 캡션·출처가 있을 때만이다. */
const OFFICIAL_IMAGE_HOST_RE = /(steamstatic\.com|steampowered\.com|playstation\.com|xbox\.com|nintendo\.com|epicgames\.com)/i;
/* 로고·아이콘·아바타·스프라이트·배지·배너는 본문 장면 이미지가
   아니다. 검색·대표·후보·스팀·수집기 등 모든 삽입 경로와 게이트가
   이 규칙 하나를 공유한다. 경로마다 따로 검사하면 대표 이미지
   경로처럼 검사가 빠진 곳으로 로고가 들어간다(id=55). */
export const NON_SCENE_IMAGE_RE = /(logo|icon|avatar|sprite|badge)/i;
/* alt는 "엑스박스 로고"처럼 로고 자체를 말할 때만 비장면이다.
   "로고가 찍힌 PS5 패널 사진"은 실제 장면 사진이라 막으면 안 된다. */
const NON_SCENE_ALT_RE = /(로고|아이콘|아바타)\s*$|\b(logo|icon|avatar)\s*$/i;
export function isNonSceneImage(cand) {
  return NON_SCENE_IMAGE_RE.test(`${cand?.url || ""} ${cand?.page_url || ""}`)
    || NON_SCENE_ALT_RE.test(String(cand?.alt || "").trim());
}

/* 제목 앞머리 고유명사 구간에서 주제 토큰을 뽑는다.
   _web-research deriveSearchTopic과 같은 규칙(역할 단어에서 중단). */
/* 한국어 제목 토큰과 영어 alt·주소를 같은 규칙으로 대조한다.
   수리는 영어 검색 주제(hbo, harry, potter)로 판정해 이미지를
   넣었는데 게이트는 한국어 제목 토큰(해리, 포터)으로 판정해
   같은 이미지를 off_topic으로 차단했다(id=55). 토큰 별칭을
   판정 모듈 하나에서 공유해 수리와 게이트가 어긋나지 않게 한다. */
const TOKEN_ALIASES = {
  "해리": ["harry"], "포터": ["potter"], "호그와트": ["hogwarts"],
  "시리즈": ["series"], "파이널": ["final"], "판타지": ["fantasy"],
  "아크": ["arc"], "레이더스": ["raiders"], "스팀": ["steam"],
  "닌텐도": ["nintendo"], "플레이스테이션": ["playstation"],
  "엑스박스": ["xbox"], "건담": ["gundam"], "젤다": ["zelda"],
  "마리오": ["mario"], "포켓몬": ["pokemon"], "디아블로": ["diablo"],
  "엘든": ["elden"], "사이버펑크": ["cyberpunk"], "위쳐": ["witcher"],
  "레지던트": ["resident"], "이블": ["evil"], "콜": ["call"],
  "듀티": ["duty"], "배틀필드": ["battlefield"], "오버워치": ["overwatch"],
  "발로란트": ["valorant"], "리그": ["league"], "레전드": ["legends"],
  "원신": ["genshin"], "명조": ["wuthering"], "쿠키런": ["cookierun"],
  "킹덤": ["kingdom"], "트릭컬": ["trickcal"], "로블록스": ["roblox"],
  "마인크래프트": ["minecraft"], "포트나이트": ["fortnite"],
  "에이펙스": ["apex"], "데스티니": ["destiny"], "헤일로": ["halo"],
  "기어스": ["gears"], "포za": ["forza"], "포르자": ["forza"],
  "그란": ["gran"], "투리스모": ["turismo"], "철권": ["tekken"],
  "스트리트": ["street"], "파이터": ["fighter"], "소닉": ["sonic"],
  "커비": ["kirby"], "동물의": ["animal"], "메트로이드": ["metroid"],
  "파이어": ["fire"], "엠블렘": ["emblem"], "페르소나": ["persona"],
  "드래곤": ["dragon"], "퀘스트": ["quest"], "몬스터": ["monster"],
  "헌터": ["hunter"], "다크": ["dark"], "소울": ["souls"],
  "블러드본": ["bloodborne"], "세키로": ["sekiro"], "니어": ["nier"],
  "오토마타": ["automata"], "데스": ["death"], "스트랜딩": ["stranding"],
  "라스트": ["last"], "어스": ["us"], "갓": ["god"], "워": ["war"],
  "호라이즌": ["horizon"], "스파이더맨": ["spider-man", "spiderman"],
  "울버린": ["wolverine"], "배트맨": ["batman"], "슈퍼맨": ["superman"],
};
const REVERSE_TOKEN_ALIASES = {};
for (const [ko, aliases] of Object.entries(TOKEN_ALIASES)) {
  for (const alias of aliases) (REVERSE_TOKEN_ALIASES[alias] ||= []).push(ko);
}
export function tokenHit(token, hay) {
  if (hay.includes(token)) return true;
  if ((TOKEN_ALIASES[token] || []).some((alias) => hay.includes(alias))) return true;
  /* alt가 한국어 캡션으로 바뀐 기존 초안(id=55)은 영어 토큰
     harry/potter가 alt에 없고 해리/포터만 있다. 역방향 별칭도
     같은 규칙으로 대조해야 수리 판정에서만 탈락하지 않는다. */
  return (REVERSE_TOKEN_ALIASES[token] || []).some((ko) => hay.includes(ko));
}
export function countTokenHits(tokens, hay) {
  return tokens.filter((t) => tokenHit(t, hay)).length;
}

export function topicTokensFromTitle(title, topic = "") {
  const rawTopic = String(topic || "").trim();
  let name = rawTopic && rawTopic.length <= 60 ? rawTopic : "";
  if (!name) {
    const head = String(title || "").split(/[-:|·…]/)[0].trim();
    const proper = [];
    for (const word of head.split(/\s+/).filter(Boolean)) {
      const clean = word.replace(/[^A-Za-z0-9&'.-]/g, "");
      if (ROLE_WORDS.test(clean)) break;
      if (/^[A-Z0-9]/.test(clean) && /[A-Za-z0-9]/.test(clean)) { proper.push(clean); if (proper.length >= 4) break; }
      else break;
    }
    name = proper.length ? proper.join(" ")
      : head.split(/\s+/).filter((w) => /[가-힣]/.test(w)).slice(0, 2).join(" ");
  }
  const tokens = name.toLowerCase().replace(/[^a-z0-9가-힣 ]+/g, " ").split(/\s+/)
    .filter((t) => t.length >= 2 && !STOP.has(t) && !ROLE_WORDS.test(t));
  return { name, tokens: [...new Set(tokens)].slice(0, 4) };
}

export function parseBodyImages(body) {
  const text = String(body || "");
  const lines = text.split("\n");
  const out = [];
  for (const m of text.matchAll(/!\[([^\]]*)\]\((https?:\/\/[^)\s]+|\/api\/chart\?[^)\s]+)(?:\s+"([^"]*)")?\)/g)) {
    const idx = lines.findIndex((line) => line.includes(m[2]));
    const following = idx >= 0 ? lines.slice(idx + 1, idx + 3).join("\n") : "";
    const caption = (following.match(/\*([^*\n]*)\*/) || [])[1] || "";
    /* alt는 한국어 설명, 마크다운 title 속성은 원본 영어 제목이다.
       주제 판정 증거는 원본 제목으로 보존해 alt 한국어화가
       적합한 이미지를 탈락시키지 않게 한다(id=55). */
    out.push({ alt: m[1] || "", url: m[2], caption, evidence: m[3] || "" });
  }
  return out;
}

/* 본문 수치 지표: 차트 블록·수치 표가 있으면 그래프 이미지를
   만들 실제 재료가 있는 것이다. */
export function bodyNumericMaterial(body) {
  const text = String(body || "");
  const chartBlock = /```chart/.test(text);
  const rows = [];
  for (const line of text.split("\n")) {
    const t = line.trim();
    if (!t.startsWith("|") || /^[\s:|-]+$/.test(t.replace(/\|/g, ""))) continue;
    const cells = t.split("|").map((c) => c.trim()).filter(Boolean);
    if (cells.length < 2) continue;
    const valueCell = cells.find((c) => /^-?[\d,]+(\.\d+)?\s*(%|원|달러|명|장|개|FPS|fps)?$/.test(c));
    if (!valueCell || cells[0] === valueCell) continue;
    const value = Number(valueCell.replace(/[^\d.]/g, ""));
    if (Number.isFinite(value) && value > 0) {
      rows.push({ label: cells[0].slice(0, 40), value, unit: (valueCell.match(/(%|원|달러|명|장|개|FPS|fps)$/) || [])[1] || "" });
    }
  }
  const units = [...new Set(rows.map((r) => r.unit))];
  return { chartBlock, rows, chartable: chartBlock || (rows.length >= 3 && units.length === 1) };
}

export function assessImageFitness({ title = "", topic = "", body = "" } = {}) {
  const { name, tokens } = topicTokensFromTitle(title, topic);
  const numeric = bodyNumericMaterial(body);
  const images = parseBodyImages(body).map((img) => {
    const reasons = [];
    const isChart = img.url.startsWith("/api/chart");
    if (!img.caption.includes("출처")) reasons.push("caption_source_missing");
    if (img.alt.trim().length < 8) reasons.push("alt_missing");
    if (!isChart && isNonSceneImage({ ...img, alt: `${img.alt} ${img.evidence || ""}` })) reasons.push("non_scene_image");
    if (!isChart && tokens.length >= 2 && !OFFICIAL_IMAGE_HOST_RE.test(img.url)) {
      /* 주제 판정 증거는 alt·주소·출처명뿐이다. 캡션은 한국어로
         생성되는 설명문이라 판정에 넣으면 캡션 한국어화가 판정을
         깨거나, 반대로 캡션에 주제어를 넣어 무관 이미지를 통과시킬
         수 있다(id=55). 캡션에서는 출처명만 증거로 쓴다. */
      const credit = (img.caption.match(/이미지 출처:\s*([^.*]+)/) || [])[1] || "";
      let hay = `${img.alt} ${img.evidence || ""} ${credit} ${img.url}`.toLowerCase();
      try { hay += " " + decodeURIComponent(img.url).toLowerCase(); } catch { /* 주소 디코딩 실패는 무시 */ }
      const hits = countTokenHits(tokens, hay);
      /* 토큰 하나만 겹치는 동음이의 사진(Resonance 쇼크업소버)을
         거르려면 두 개 이상 겹쳐야 한다. */
      if (hits < Math.min(2, tokens.length)) reasons.push("off_topic");
    }
    return { ...img, isChart, fit: reasons.length === 0, reasons };
  });
  const unfit = images.filter((i) => !i.fit);
  return {
    topicName: name, tokens, numeric, images, unfit,
    hasChartImage: images.some((i) => i.isChart) || numeric.chartBlock,
    /* 이미지 0장도 조치 대상이다(id=55). 장수 채우기는 여전히
       금지지만, 0장이면 검색·대표 이미지·그래프 중 하나로 채우거나
       못 채운 사유를 남겨야 한다. */
    needsAction: unfit.length > 0 || images.length === 0,
  };
}

/* 부적절한 이미지와 그 캡션 줄을 본문에서 걷어낸다. */
export function stripUnfitImages(body, assessment) {
  let out = String(body || "");
  for (const img of assessment?.unfit || []) {
    const escaped = img.url.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    out = out.replace(new RegExp(`!\\[[^\\]]*\\]\\(${escaped}(?:\\s+"[^"]*")?\\)(\\n\\*[^\\n]*\\*)?\\n?`, "g"), "");
  }
  return out.replace(/\n{3,}/g, "\n\n");
}

/* 교체 후보가 없을 때의 최종 강제: 부적절한 이미지를 본문에서
   제거한다. 남은 이미지가 1장 이상이면 off_topic 차단이 남지
   않는다. 수리 루프 마지막 교체가 다시 부적절한 이미지를 넣어도
   여기서 걷어낸다(id=55 후보 6건 전부 본문에 있어 교체 불가). */
export function enforceImageFitness(body, { title = "", topic = "" } = {}) {
  const gateView = assessImageFitness({ title, body });
  const searchView = topic ? assessImageFitness({ title, topic, body }) : gateView;
  const unfitByUrl = new Map([...gateView.unfit, ...searchView.unfit].map((i) => [i.url, i]));
  if (!unfitByUrl.size) return { body: String(body || ""), removed: [], assessment: gateView };
  const stripped = stripUnfitImages(body, { unfit: [...unfitByUrl.values()] });
  return {
    body: stripped,
    removed: [...unfitByUrl.values()],
    assessment: assessImageFitness({ title, body: stripped }),
  };
}

/* 실제 수치 표로 그래프 이미지 블록을 만든다. 수치가 모자라면
   null을 돌려 가짜 그래프를 만들지 않는다. */
export function chartImageBlockFromBody(body, title = "") {
  const numeric = bodyNumericMaterial(body);
  if (numeric.chartBlock || numeric.rows.length < 3) return null;
  const units = [...new Set(numeric.rows.map((r) => r.unit))];
  if (units.length !== 1) return null;
  const chart = {
    type: "bar",
    title: String(title || "핵심 수치 비교").slice(0, 80),
    ...(units[0] ? { unit: units[0] } : {}),
    items: numeric.rows.slice(0, 8),
    source: "본문 표 기준 · 메타스펙 데이터",
  };
  const url = chartImageUrl(chart);
  return `![${chart.title} 그래프](${url})\n*${chart.title}. 이미지 출처: 메타스펙 데이터*`;
}

/* 이미지 후보가 본문 내용과 직접 맞는가.
   주제 토큰이 주소에 겹치는 것만으로는 의미가 없다. alt가 실제
   장면을 설명하고, 주제 전체가 확인되며, alt의 내용 단어가 본문
   문단에도 실제로 등장해야 넣는다. 공식 스토어 스크린샷은 실제
   게임 화면이라 alt에 게임명이 있으면 본문 단어 대조를 면제한다. */
const GENERIC_ALT_RE = /(관련 보도 사진|관련 이미지|자료 사진|이미지|사진|image|photo|picture)$/i;
export function isMeaningfulImageCandidate(cand, { title = "", topic = "", body = "" } = {}) {
  const alt = String(cand?.alt || "").trim();
  const url = String(cand?.url || "");
  if (!url || alt.length < 12 || GENERIC_ALT_RE.test(alt)) return false;
  if (alt === String(title || "").trim()) return false;
  /* 대표 이미지도 로고·아이콘·아바타는 안 된다. 경로 예외 없음. */
  if (isNonSceneImage(cand)) return false;
  const { name, tokens } = topicTokensFromTitle(title, topic);
  const official = OFFICIAL_IMAGE_HOST_RE.test(url);
  /* 주제 연결이 확보 단계에서 검증된 대표 이미지(엔티티 매핑·
     이름 대조를 통과한 스팀/위키 검색)만 alt로 통과한다.
     후보에 붙어 있던 대표 이미지는 alt를 제목으로 지어 채우면
     무엇이든 통과하므로, 주소·출처 페이지에서 주제 토큰이
     확인될 때만 넣는다(id=55 Harry Potter 로고). */
  if (cand?.hero && cand?.topicVerified) return true;
  const evidenceHay = cand?.hero
    ? `${cand?.page_url || ""} ${url} ${cand?.source || ""}`.toLowerCase()
    : `${alt} ${cand?.page_url || ""} ${url}`.toLowerCase();
  const hay = evidenceHay;
  if (tokens.length >= 2) {
    const hits = countTokenHits(tokens, hay);
    /* 핵심 토큰 두 개 이상 겹쳐야 한다. 전부 요구하면 토큰 넷인
       주제(Harry Potter HBO series)는 장면 사진도 탈락해 후보
       0건이 됐다(id=55). 하나만 겹치는 동음이의는 여전히 탈락.
       대표 이미지(hero)는 아래에서 전부 겹침을 유지한다. */
    if (hits < Math.min(2, tokens.length) && !official) return false;
    if (cand?.hero && hits < tokens.length) return false;
  } else if (tokens.length === 1 && !tokenHit(tokens[0], hay) && !official) return false;
  else if (tokens.length === 1 && cand?.hero && !tokenHit(tokens[0], hay)) return false;
  if (official && name && alt.toLowerCase().includes(name.toLowerCase()) && !cand?.hero) return true;
  if (cand?.hero) return tokens.length > 0;
  /* 장면 증거: 출처 주소·alt에 주제 전체 구와 장면 단어
     (screenshot·gameplay·전투 등)가 함께 있으면, 영어 alt가
     한국어 본문 단어와 안 겹쳐도 본문 주제의 실제 장면이다.
     이 대조가 없어 검색 이미지가 전부 탈락하고 썸네일 한 장만
     남았다. 주제 구 없이 장면 단어만으로는 통과하지 않는다. */
  const phrase = tokens.join("-");
  const hayNorm = hay.replace(/_/g, "-");
  const SCENE_RE = /(screenshot|gameplay|key-?art|trailer|combat|battle|character|world|boss|dungeon|전투|스크린샷|키아트|트레일러|캐릭터|보스|던전)/i;
  if (tokens.length >= 2 && hayNorm.includes(phrase) && SCENE_RE.test(hayNorm)) return true;
  /* alt가 주제 밖 내용 단어를 셋 이상 말하고 주제 토큰이 전부
     확인되면, 그 기사를 설명하는 장면 이미지다(영어 alt와
     한국어 본문은 단어가 겹치지 않는 게 정상이다). */
  const altContent = [...new Set(alt.toLowerCase().replace(/[^a-z0-9가-힣]+/g, " ").split(/\s+/)
    .filter((w) => w.length >= 3 && !tokens.includes(w)))];
  if (tokens.length >= 2 && altContent.length >= 3) return true;
  /* alt 내용 단어(주제 토큰 제외)가 본문에 실제로 있어야
     그 문단을 설명하는 이미지다. */
  const bodyLower = String(body || "").toLowerCase();
  const words = [...new Set(alt.toLowerCase().replace(/[^a-z0-9가-힣]+/g, " ").split(/\s+/)
    .filter((w) => (w.length >= 3 || /[가-힣]{2}/.test(w)) && !tokens.includes(w) && !/^(공식|스크린샷|대표|화면|장면|설명|사진|이미지)$/.test(w)))];
  return words.some((w) => bodyLower.includes(w));
}
