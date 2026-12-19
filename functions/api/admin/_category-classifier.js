/* 후보 카테고리 판정.
   카테고리는 기사 '형식'이지 본문에 등장한 단어가 아니다. 예전에는
   요약에 review라는 단어만 있어도 게임 리뷰로 분류해, Valve의
   Steam Next Fest 행사 금지 정책 소식이 리뷰 후보로 뽑혔다.
   로테이션 가산점은 형식이 맞는 후보에만 붙어야 하므로, 정책·행사·
   발표 같은 소식 주제가 리뷰·트렌드 단어보다 먼저 판정한다. */

export const CANDIDATE_CATEGORIES = ["게임 소식", "게임 리뷰", "트렌드", "유출 검증"];

/* 제목 자체가 리뷰 형식인 경우만 리뷰다. 요약 속 review process,
   under review, review policy 같은 언급은 리뷰 형식이 아니다. */
const REVIEW_TITLE_RE = /(?:\breview\s*[:\-–—]|\b(?:hands[-\s]?on|impressions|verdict)\b|\breview\s*$|리뷰\s*[:\-–—]|(?:실측\s*)?리뷰\s*$|체험기|플레이\s*후기|구매\s*가이드|종합\s*평가)/i;
/* 메타스펙 자체 실측 리뷰 후보는 제목·요약에 형식이 명시된다. */
const OWN_REVIEW_RE = /스팀\s*실측\s*리뷰|긍정률[^.。]*구매\s*판단|구매\s*판단[^.。]*긍정률/;
/* 정책·행사·기업 행위가 주제면 소식이다. 리뷰 점수·할인·동접이
   본문에 언급돼도 기사 형식은 바뀌지 않는다. */
const NEWS_SUBJECT_RE = /(?:\b(?:bans?|banned|prohibits?|blocks?|allows?|requires?|announces?|confirms?|reveals?|delays?|cancels?|cancelled|canceled|shuts?\s+down|lays?\s+off|acquires?|sues?|settles?|policy|policies|guidelines?|rules?|event|festival|showcase|direct|state\s+of\s+play|next\s+fest|developers?|platform|storefront|disclosure|embargo|interview|trailer|release\s+date|launch\s+date|update\s+notes|patch\s+notes)\b|금지|차단|정책|가이드라인|행사|축제|쇼케이스|발표|공개|연기|취소|출시일|업데이트|패치|인수|소송|해고|인터뷰|예고편|개발자|플랫폼|스토어\s*정책|심사\s*기준|대체\s*행사)/i;
/* 수치 변화 자체가 주제일 때만 트렌드다. 제목 기준 판정이라
   요약에 가격·할인이 스쳐도 트렌드로 기울지 않는다. */
const TREND_TITLE_RE = /(?:\b(?:sales|sells|sold|concurrent|player\s+count|players|revenue|market\s+share|chart|discount|review\s+scores?|metacritic|price\s+(?:drop|cut|rise|increase)|record\s+(?:high|low)|growth|decline)\b|매출|동접|판매량|점유율|시장\s*(?:규모|동향)|할인율|가격\s*(?:변동|인하|인상)|긍정률\s*(?:변화|상승|하락)|트렌드)/i;
const LEAK_RE = /(?:\b(?:rumor|rumour|leak|leaked)\b|루머|유출)/i;

export function classifyCandidateCategory(title, summary = "") {
  const titleText = String(title || "");
  const summaryText = String(summary || "");
  const text = titleText + " " + summaryText;
  if (LEAK_RE.test(titleText) && !NEWS_SUBJECT_RE.test(titleText)) return "유출 검증";
  /* 소식 주제가 제목에 있으면 리뷰·트렌드 단어가 섞여도 소식이다.
     단, 제목이 명시적 리뷰 형식이고 소식 주제어가 없을 때만 리뷰. */
  if (NEWS_SUBJECT_RE.test(titleText)) return "게임 소식";
  if (REVIEW_TITLE_RE.test(titleText) || OWN_REVIEW_RE.test(text)) return "게임 리뷰";
  if (TREND_TITLE_RE.test(titleText)) return "트렌드";
  if (LEAK_RE.test(text)) return "유출 검증";
  return "게임 소식";
}

/* 저장된 카테고리가 주제 형식과 명백히 어긋나면 바로잡는다.
   로테이션 목표를 맞추려고 소식·트렌드 주제를 리뷰로 등록하는
   일을 수집 이후 단계(후보 목록·초안·게이트 수리)에서도 막는다. */
export function resolveCandidateCategory(input = {}) {
  const stored = String(input.category || "");
  const title = input.title_ko || input.title || "";
  const summary = input.summary_ko || input.summary || "";
  const classified = classifyCandidateCategory(title, summary);
  if (!CANDIDATE_CATEGORIES.includes(stored)) return classified;
  if (stored === classified) return stored;
  /* 명백한 오분류만 교정한다: 리뷰인데 소식·트렌드 주제,
     유출 검증인데 유출 신호 없음, 소식인데 명시적 리뷰·트렌드 형식. */
  if (stored === "게임 리뷰") return classified;
  if (stored === "유출 검증" && classified !== "유출 검증") return classified;
  if (stored === "게임 소식" && classified !== "게임 소식") return classified;
  if (stored === "트렌드" && classified === "게임 리뷰") return classified;
  return stored;
}
