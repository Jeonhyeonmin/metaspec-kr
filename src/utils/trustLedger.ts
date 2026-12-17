import type { Post } from './posts';

export const CLAIM_VERDICTS = ['이행', '부분 과장', '미달', '출시 후 변경'] as const;
export type ClaimVerdict = (typeof CLAIM_VERDICTS)[number];

export interface ClaimEntry {
  claim: string;
  promisedAt: string;
  verdict: ClaimVerdict;
  evidence: string;
  verifiedAt: string;
  postId: string;
  postTitle: string;
  gameTitle: string;
}

export interface CorrectionEntry {
  date: string;
  target: string;
  before: string;
  after: string;
  reason: string;
  postId: string;
  postTitle: string;
  gameTitle: string;
}

/** 전체 발행 기사에서 홍보 문구 검증 항목을 집계한다. 등록분이 없으면 빈 배열이다. */
export function collectClaimAudits(posts: Post[]): ClaimEntry[] {
  return posts.flatMap((post) =>
    (post.data.claimAudits ?? []).map((audit) => ({
      ...audit,
      postId: post.id,
      postTitle: post.data.title,
      gameTitle: post.data.gameTitle,
    })),
  );
}

/** 전체 발행 기사에서 공개 수정 기록을 최신순으로 집계한다. */
export function collectCorrections(posts: Post[]): CorrectionEntry[] {
  return posts
    .flatMap((post) =>
      (post.data.correctionLog ?? []).map((entry) => ({
        ...entry,
        postId: post.id,
        postTitle: post.data.title,
        gameTitle: post.data.gameTitle,
      })),
    )
    .sort((a, b) => b.date.localeCompare(a.date));
}

export function claimVerdictCounts(entries: ClaimEntry[]): Record<ClaimVerdict, number> {
  const counts = Object.fromEntries(CLAIM_VERDICTS.map((v) => [v, 0])) as Record<ClaimVerdict, number>;
  for (const entry of entries) counts[entry.verdict] += 1;
  return counts;
}
