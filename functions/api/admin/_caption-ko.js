/* 이미지 캡션 한국어화.
   검색 이미지 alt는 출처 페이지 슬러그에서 만든 영어 제목이라
   그대로 캡션으로 쓰면 "Harry Potter Fans Wild Hbo. 이미지 출처: Aol"
   같은 영어 캡션이 발행된다(id=55). 캡션은 영어 제목을 기계적으로
   붙이지 않고, 기사 제목·섹션 맥락과 이미지 키워드로 자연스러운
   한국어 한 줄을 만든다. 장면을 지어내지 않도록 확인 가능한
   키워드(팬 반응·초기 반응·출연진·스틸 등)만 반영한다. */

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

const KEYWORD_CAPTIONS = [
  [/\bfans?\b.*\b(wild|react|reaction|excited|response)\b|\bfan reaction/i, (s) => `${s}${objectParticle(s)} 향한 팬들의 반응을 전한 보도 사진`],
  [/\b(first reactions?|reviews?|critics?|excellent|praise|magic is back)\b/i, (s) => `${s} 초기 반응을 다룬 보도 사진`],
  [/\b(criticism|controversy|backlash|concerns?)\b/i, (s) => `${s}${objectParticle(s)} 둘러싼 우려와 반응을 다룬 보도 사진`],
  [/\b(differences?|tracker|compared?|comparison|vs\.?)\b/i, (s) => `${s}의 차이점을 비교한 자료 사진`],
  [/\b(cast|actors?|characters?)\b/i, (s) => `${s} 출연진과 등장인물을 보여주는 사진`],
  [/\b(official stills?|stills?|screenshots?|gameplay)\b/i, (s) => `${s} 장면을 담은 공식 자료 사진`],
  [/\bkey art\b/i, (s) => `${s} 키 아트`],
  [/\btrailer\b/i, (s) => `${s} 예고편 장면`],
  [/\b(update|patch|season|episode)\b/i, (s) => `${s} 업데이트와 관련해 공개된 자료 사진`],
  [/\b(release|launch|preorder|pre-order)\b/i, (s) => `${s} 출시와 관련해 공개된 자료 사진`],
  [/\b(concurrent|players?|sales|revenue|chart|data)\b/i, (s) => `${s} 관련 수치를 보여주는 자료 사진`],
];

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
  if (text && isKoreanText(text)) return fixKoreanParticles(text.replace(/[.。]\s*$/, ""));
  const subject = captionSubject(title, topic);
  const hay = `${text} ${heading}`;
  for (const [re, make] of KEYWORD_CAPTIONS) {
    if (re.test(hay)) return fixKoreanParticles(make(subject));
  }
  const cleanHeading = koreanizeProperNouns(String(heading || "").trim());
  if (cleanHeading && isKoreanText(cleanHeading) && cleanHeading.length <= 40) {
    /* 섹션 제목만으로 캡션을 만들면 주제어(해리 포터)가 사라져
       alt로 쓰일 때 주제 판정에서 탈락하고 적합한 이미지가
       과잉 제거된다(id=55 6장→2장). 주어(작품·주제)를 항상 넣는다. */
    if (subject && !cleanHeading.includes(subject)) {
      return fixKoreanParticles(`${subject} 관련, ${cleanHeading} 맥락의 자료 사진`);
    }
    return fixKoreanParticles(`${cleanHeading}${hasBatchim(cleanHeading) ? "과" : "와"} 관련해 공개된 자료 사진`);
  }
  return `${subject} 관련 자료 사진`;
}
