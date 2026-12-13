import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';

const posts = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/posts' }),
  schema: z.object({
    title: z.string(),
    pubDate: z.coerce.date(),
    description: z.string(),
    category: z.enum(['게임 소식', '게임 리뷰', '트렌드', '루머 & 유출 검증', 'rumor-radar']),
    gameTitle: z.string(),
    specScore: z.string().optional(),
    tags: z.array(z.string()),
    appId: z.number().optional(),
    coverImage: z.string().optional(),
    imageCredit: z.string().optional(),
    updatedDate: z.coerce.date().optional(),
    steamDeckStatus: z.string().optional(),
    refundWindowStatus: z.string().optional(),
    steamDeckNote: z.string().optional(),
    // 루머 & 유출 검증(Rumor Radar) 전용 필드 (docs/RUMOR_PROMPT.md)
    rumor_tier: z.enum(['Tier S', 'Tier A', 'Tier B', 'Tier C', 'Tier D', 'S', 'A', 'B', 'C', 'D']).optional(),
    rumor_score: z.coerce.number().min(0).max(100).optional(),
    verification_status: z.enum(['unconfirmed', 'confirmed', 'debunked']).optional(),
    leaker_name: z.string().optional(),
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
