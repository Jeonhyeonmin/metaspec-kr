import type { Post } from './posts';
import { buildGameHubs, specRequirement } from './games';
import steamLive from '../data/steam-live.json';

export interface GameProfile {
  slug: string; name: string;
  positiveRate: number | null; criticScore: number | null; gap: number | null;
  avgPlaytimeHours: number | null; priceKrw: number | null; costPerHour: number | null;
  recScore: number; vram: number; ram: number;
  koreanSupport: string | null; steamDeck: string | null; aiDisclosure: string | null;
  articles: { title: string; url: string; category: string }[];
  richness: number;
}
export function buildGameCatalog(posts: Post[]): GameProfile[] {
  const ratings = (steamLive as any).ratings ?? [];
  return buildGameHubs(posts).map((hub) => {
    const first = hub.posts.find((p) => p.data.priceKrw) ?? hub.posts[0];
    const appId = hub.posts.map((p) => p.data.steamAppId ?? p.data.appId).find(Boolean);
    const live = ratings.find((r: any) => String(r.steamAppID) === String(appId)) ?? ratings.find((r: any) => hub.name.includes(r.title) || r.title.includes(hub.name));
    const positiveRate = hub.posts.map((p) => p.data.steamPositiveRate).find((v) => v != null) ?? live?.positivePercent ?? hub.approval ?? null;
    const criticScore = hub.posts.map((p) => p.data.criticScore).find((v) => v != null) ?? null;
    const priceKrw = first?.data.priceKrw ?? null;
    const avgPlaytimeHours = hub.posts.map((p) => p.data.avgPlaytimeHours).find((v) => v != null) ?? null;
    const req = specRequirement(hub.spec ?? hub.posts[0]);
    const profile: GameProfile = {
      slug: hub.slug, name: hub.name, positiveRate, criticScore,
      gap: positiveRate != null && criticScore != null ? positiveRate - criticScore : null,
      avgPlaytimeHours, priceKrw,
      costPerHour: priceKrw && avgPlaytimeHours ? Math.round(priceKrw / avgPlaytimeHours) : null,
      recScore: req.rec, vram: req.vram, ram: req.ram,
      koreanSupport: hub.posts.map((p) => p.data.koreanSupport).find(Boolean) ?? null,
      steamDeck: hub.posts.map((p) => p.data.steamDeck).find(Boolean) ?? null,
      aiDisclosure: hub.posts.map((p) => p.data.aiDisclosure).find(Boolean) ?? null,
      articles: hub.posts.map((p) => ({ title: p.data.title, url: `/posts/${p.id}/`, category: p.data.category })),
      richness: 0,
    };
    profile.richness = [positiveRate, criticScore, priceKrw, avgPlaytimeHours, profile.koreanSupport, profile.steamDeck, profile.aiDisclosure].filter((v) => v != null).length + hub.posts.length;
    return profile;
  }).sort((a, b) => b.richness - a.richness || a.name.localeCompare(b.name, 'ko'));
}
export function topMatchups(catalog: GameProfile[], max = 10) {
  const pairs: { pair: string; a: GameProfile; b: GameProfile }[] = [];
  for (let i = 0; i < catalog.length && pairs.length < max; i++)
    for (let j = i + 1; j < catalog.length && pairs.length < max; j++)
      pairs.push({ pair: `${catalog[i].slug}-vs-${catalog[j].slug}`, a: catalog[i], b: catalog[j] });
  return pairs;
}
