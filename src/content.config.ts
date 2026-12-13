import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';

const posts = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/posts' }),
  schema: z.object({
    title: z.string(),
    pubDate: z.coerce.date(),
    description: z.string(),
    category: z.enum(['게임 소식', '게임 리뷰', '트렌드']),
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
