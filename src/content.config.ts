import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';

const posts = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/posts' }),
  schema: z.object({
    title: z.string(),
    pubDate: z.coerce.date(),
    description: z.string(),
    category: z.enum(['게임 소식', '게임 리뷰', '트렌드', '유출 검증']),
    // MetaSpec 2.0: 콘텐츠 유형은 카테고리(주제·형식)와 분리한다. 없으면 카테고리에서 파생 표시한다.
    articleType: z.enum(['news', 'review', 'analysis', 'opinion', 'industry', 'guide', 'fact-check']).optional(),
    // 편집자가 지정한 대표 기사. 홈 히어로는 자동 최신순이 아니라 이 지정을 먼저 따른다.
    featured: z.boolean().optional(),
    // 기존 기사(status 없음)는 published로 간주해 URL/SEO를 그대로 보존한다.
    // AI 초안은 pending_review로 저장되며 사이트에 노출되지 않는다.
    status: z.enum(['pending_review', 'published']).default('published'),
    gameTitle: z.string(),
    game: z.string().optional(),
    engine: z.string().optional(),
    developer: z.string().optional(),
    publisher: z.string().optional(),
    metrics: z.array(z.object({ label: z.string(), value: z.string(), source: z.string().optional(), asOf: z.string().optional() })).max(4).optional(),
    specScore: z.string().optional(),
    tags: z.array(z.string()),
    appId: z.number().optional(),
    steamAppId: z.number().optional(),
    koreanSupport: z.string().optional(),
    drm: z.string().optional(),
    steamDeck: z.string().optional(),
    gamepad: z.string().optional(),
    subscription: z.string().optional(),
    priceKrw: z.number().optional(),
    avgPlaytimeHours: z.number().optional(),
    matchTags: z.array(z.string()).optional(),
    editLog: z.array(z.object({ date: z.string(), status: z.string(), note: z.string() })).optional(),
    maintenanceEnd: z.string().optional(),
    eventEndsAt: z.coerce.date().optional(),
    aiDisclosure: z.enum(['none', 'partial', 'heavy', 'undisclosed']).optional(),
    pcPortScorecard: z.object({
      shaderStutter: z.string(),
      upscaling: z.string(),
      displaySupport: z.string(),
      stability: z.string(),
    }).optional(),
    criticScore: z.number().min(0).max(100).optional(),
    steamPositiveRate: z.number().min(0).max(100).optional(),
    releaseDate: z.string().optional(),
    patchHistory: z.array(z.object({
      version: z.string(),
      date: z.string(),
      summary: z.string(),
      positiveRate: z.number().min(0).max(100).optional(),
    })).optional(),
    patchDelta: z.array(z.object({ label: z.string(), date: z.string(), avgFps: z.number(), positiveRate: z.number().min(0).max(100), note: z.string().optional() })).optional(),
    sentimentSplit: z.array(z.object({ bucket: z.string(), positiveRate: z.number().min(0).max(100), focus: z.string().optional() })).optional(),
    priceHistory: z.object({ regularPrice: z.number(), currentPrice: z.number(), lowestPrice: z.number(), currency: z.string().optional() }).optional(),
    fpsCheatSheet: z.object({
      recommendedPreset: z.string(),
      options: z.array(z.object({ setting: z.string(), change: z.string(), gainPercent: z.number() })),
    }).optional(),
    steamReviewRadar: z.object({
      overallPositive: z.number().optional(),
      recentPositive: z.number().optional(),
      negativeUnder2h: z.number().optional(),
      negativeOver50h: z.number().optional(),
      totalReviews: z.number().optional(),
    }).optional(),
    coverImage: z.string().optional(),
    imageCredit: z.string().optional(),
    updatedDate: z.coerce.date().optional(),
    editorialArticleId: z.number().optional(),
    editorialContentHash: z.string().optional(),
    steamDeckStatus: z.string().optional(),
    refundWindowStatus: z.string().optional(),
    steamDeckNote: z.string().optional(),
    // 유출 검증 전용 선택 필드 (docs/RUMOR_PROMPT.md 참고)
    evidence_level: z.enum(['evidence', 'reviewing', 'low']).optional(),
    verification_status: z.enum(['unconfirmed', 'confirmed', 'debunked']).optional(),
    credibility_score: z.number().min(0).max(100).optional(),
    rumor_score: z.number().min(0).max(100).optional(),
    leaker_name: z.string().optional(),
    rumorSource: z.string().optional(),
    rumorSourceUrl: z.string().url().optional(),
    claim_summary: z.string().optional(),
    completionFunnel: z.array(z.object({ stage: z.string(), rate: z.number().min(0).max(100), note: z.string().optional() })).optional(),
    subscriptionInfo: z.object({ services: z.array(z.string()).min(1), monthlyPriceKrw: z.number().positive(), buyPriceKrw: z.number().positive().optional() }).optional(),
    ownershipSpec: z.object({ drm: z.string(), alwaysOnline: z.string(), antiCheat: z.string(), familyShareAndLoc: z.string(), warnings: z.array(z.string()).optional() }).optional(),
    reviewBombNote: z.object({ dateRange: z.string(), reason: z.string(), adjustedPositiveRate: z.number().min(0).max(100) }).optional(),
    claimAudits: z.array(z.object({
      claim: z.string(),
      promisedAt: z.string(),
      verdict: z.enum(['이행', '부분 과장', '미달', '출시 후 변경']),
      evidence: z.string(),
      verifiedAt: z.string(),
    })).optional(),
    correctionLog: z.array(z.object({
      date: z.string(),
      target: z.string(),
      before: z.string(),
      after: z.string(),
      reason: z.string(),
    })).optional(),
    reactions: z.tuple([z.string(), z.string(), z.string()]).optional(),
    poll: z.object({ question: z.string(), options: z.tuple([z.string(), z.string()]) }).optional(),
    specMetrics: z
      .object({
        approvalRate: z.string(),
        optimizationTier: z.string(),
        playtimeValue: z.string(),
        targetPlayer: z.string(),
      })
      .optional(),
  }),
});

export const collections = { posts };
