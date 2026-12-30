import { isTemplateCaption } from "./_checklist.js";
/* 이미지 캡션 한국어화.
   검색 이미지 alt는 출처 페이지 슬러그에서 만든 영어 제목이라
   그대로 캡션으로 쓰면 "Harry Potter Fans Wild Hbo. 이미지 출처: Aol"
   같은 영어 캡션이 발행된다(id=55). 캡션은 영어 제목을 기계적으로
   붙이지 않고, 장면을 확인한 한국어 설명만 남긴다. 장면을
   모르면 템플릿 문구를 만들지 않고 빈 캡션을 돌려준다. */

const PROPER_NOUNS = [
  [/harry potter/gi, "해리 포터"],
  [/final fantasy/gi, "파이널 판타지"],
  [/arc raiders/gi, "아크 레이더스"],
  [/hogwarts/gi, "호그와트"],
  [/steam/gi, "스팀"],
  [/nintendo/gi, "닌텐도"],
  [/playstation/gi, "플레이스테이션"],
  [/xbox/gi, "엑스박스"],
];

export function isKoreanText(text) {
  const s = String(text || "");
  const hangul = (s.match(/[가-힣]/g) || []).length;
  const latin = (s.match(/[A-Za-z]/g) || []).length;
  return hangul >= 4 && hangul >= latin;
}

function koreanizeProperNouns(text) {
  let out = String(text || "");
  for (const [re, ko] of PROPER_NOUNS) out = out.replace(re, ko);
  return out;
}

/* 기사 제목에서 캡션 주어로 쓸 작품·주제 표현을 뽑는다. */
export function captionSubject(title, topic) {
  const raw = koreanizeProperNouns(String(topic || "").trim() || String(title || "").trim());
  if (!raw) return "이번 기사";
  /* 제목 앞부분(쉼표·콜론 앞)이 보통 작품·주제다. */
  let subject = raw.split(/[,，:：]/)[0].trim();
  subject = subject.replace(/["'“”‘’]/g, "").replace(/\s+/g, " ");
  /* 조사로 끝나는 긴 제목 조각은 주어로 쓰기 어렵다. 핵심 명사구만 남긴다. */
  if (subject.length > 28) {
    const cut = subject.slice(0, 28);
    const boundary = cut.lastIndexOf(" ");
    subject = (boundary >= 8 ? cut.slice(0, boundary) : cut).trim();
  }
  return subject || "이번 기사";
}

/* 템플릿 캡션 생성은 제거했다(2026-12-30 체크리스트).
   키워드만으로 '관련 자료 사진' 같은 캡션을 만들면 장면을
   확인하지 않은 문구가 발행된다. 장면을 모르면 빈 캡션을
   돌려 호출자가 출처만 남기게 한다. */
export { isTemplateCaption };

/* 영어 alt/캡션을 한국어 캡션 한 줄로 바꾼다. 이미 한국어면 그대로 둔다.
   heading(섹션 소제목)이 있으면 맥락을 반영해 캡션 중복을 피한다. */
/* 받침 유무로 조사를 고른다. "반응와" 같은 조사 오류 방지. */
function hasBatchim(word) {
  const ch = String(word || "").trim().slice(-1);
  const code = ch.charCodeAt(0);
  if (code < 0xac00 || code > 0xd7a3) return false;
  return (code - 0xac00) % 28 !== 0;
}
export function objectParticle(word) {
  return hasBatchim(word) ? "을" : "를";
}
export function fixKoreanParticles(text) {
  return String(text || "")
    .replace(/([가-힣]+)(와|과)(?=\s*(?:관련|함께|공개|이어))/g,
      (m, word) => word + (hasBatchim(word) ? "과" : "와"))
    /* "마법 세계의 새 기준를 둘러싼"처럼 캡션 템플릿이 만든
       목적격 조사 오류를 받침 기준으로 고친다(id=55). 일반 명사
       끝 글자(마을 등)를 조사로 오인하지 않도록 캡션 구문 뒤에서만. */
    .replace(/([가-힣]+)(을|를)(?=\s+(?:향한|둘러싼|다룬|비교한|보여주는))/g,
      (m, word) => word + objectParticle(word));
}

export function koreanCaption(scene, { title = "", topic = "", heading = "" } = {}) {
  const text = String(scene || "").trim();
  if (!text || isTemplateCaption(text)) return "";
  if (isKoreanText(text)) return fixKoreanParticles(text.replace(/[.。]\s*$/, ""));
  // 영어 장면 설명을 템플릿 한국어로 바꾸지 않는다. 고유명사만
  // 한국어 표기로 바꾼 원문이 장면을 말할 때만 남긴다.
  const converted = koreanizeProperNouns(text).replace(/[.\s]+$/, "");
  return isKoreanText(converted) && !isTemplateCaption(converted)
    ? fixKoreanParticles(converted)
    : "";
}
