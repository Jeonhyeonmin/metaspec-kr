import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';

const posts = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/posts' }),
  schema: z.object({
    title: z.string(),
    pubDate: z.coerce.date(),
    description: z.string(),
    category: z.enum(['게임 소식', '게임 리뷰', '할인·트렌드']),
    gameTitle: z.string(),
    specScore: z.string().optional(),
    tags: z.array(z.string()),
  }),
});

export const collections = { posts };
