import type { Post } from './posts';
import { buildGameHubs, specRequirement } from './games';
import steamLive from '../data/steam-live.json';

export interface GameProfile {
  slug: string; name: string;
  positiveRate: number | null; criticScore: number | null; gap: number | null;
  avgPlaytimeHours: number | null; priceKrw: number | null; costPerHour: number | null;
  recScore: number | null; vram: number | null; ram: number | null;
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
    const liveRate = live?.positivePercent > 0 ? live.positivePercent : null;
    const positiveRate = liveRate ?? hub.posts.map((p) => p.data.steamPositiveRate).find((v) => v != null && v > 0) ?? (hub.approval && hub.approval > 0 ? hub.approval : null);
    const criticScore = hub.posts.map((p) => p.data.criticScore).find((v) => v != null) ?? null;
    const priceKrw = first?.data.priceKrw ?? null;
    const avgPlaytimeHours = hub.posts.map((p) => p.data.avgPlaytimeHours).find((v) => v != null) ?? null;
    const req = specRequirement(hub.spec ?? hub.posts[0]);
    const profile: GameProfile = {
      slug: hub.slug, name: hub.name, positiveRate, criticScore,
      gap: positiveRate != null && criticScore != null ? positiveRate - criticScore : null,
      avgPlaytimeHours, priceKrw,
      costPerHour: priceKrw && avgPlaytimeHours ? Math.round(priceKrw / avgPlaytimeHours) : null,
      recScore: req.known ? req.rec : null, vram: req.known ? req.vram : null, ram: req.known ? req.ram : null,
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

export interface DeveloperTrack {
  label: string;
  otherTitles: number;
  avgPositiveRate: number | null;
  issueRate: number | null;
  issueSample: number;
  articles: { title: string; url: string; category: string }[];
}

// 동일 개발사/퍼블리셔의 다른 타이틀만 집계한다. 표본이 없으면 null을 돌려 카드를 띄우지 않는다.
export function developerTrackRecord(current: Post, posts: Post[]): DeveloperTrack | null {
  const developer = current.data.developer?.trim();
  const publisher = current.data.publisher?.trim();
  if (!developer && !publisher) return null;
  const currentGame = (current.data.game ?? current.data.gameTitle).trim().toLowerCase();
  const others = posts.filter((p) => {
    if (p.id === current.id) return false;
    if ((p.data.game ?? p.data.gameTitle).trim().toLowerCase() === currentGame) return false;
    return (developer && p.data.developer?.trim() === developer) || (publisher && p.data.publisher?.trim() === publisher);
  });
  if (!others.length) return null;
  const byGame = new Map<string, Post[]>();
  for (const p of others) {
    const key = (p.data.game ?? p.data.gameTitle).trim().toLowerCase();
    byGame.set(key, [...(byGame.get(key) ?? []), p]);
  }
  const rates: number[] = [];
  let issueSample = 0;
  let issueCount = 0;
  for (const group of byGame.values()) {
    const rate = group.map((p) => p.data.steamPositiveRate ?? Number(p.data.specMetrics?.approvalRate?.match(/\d+/)?.[0])).find((v) => v != null && !Number.isNaN(v));
    if (rate != null) rates.push(rate);
    const scored = group.find((p) => p.data.pcPortScorecard || p.data.patchDelta?.length);
    if (scored) {
      issueSample += 1;
      const card = scored.data.pcPortScorecard;
      const text = card ? `${card.shaderStutter} ${card.stability}` : '';
      const lowStart = scored.data.patchDelta?.[0] && scored.data.patchDelta[0].positiveRate < 70;
      if (/스터터|불안정|프레임 드랍|문제/.test(text) || lowStart) issueCount += 1;
    }
  }
  return {
    label: developer ?? publisher!,
    otherTitles: byGame.size,
    avgPositiveRate: rates.length ? Math.round(rates.reduce((a, b) => a + b, 0) / rates.length) : null,
    issueRate: issueSample ? Math.round((issueCount / issueSample) * 100) : null,
    issueSample,
    articles: others.sort((a, b) => b.data.pubDate.valueOf() - a.data.pubDate.valueOf())
      .map((p) => ({ title: p.data.title, url: `/posts/${p.id}/`, category: p.data.category })),
  };
}
