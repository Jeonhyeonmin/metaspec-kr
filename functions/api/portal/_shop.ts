// 스펙코인·퀘스트·상점 공통 로직.
// 코인은 장부(coin_ledger)의 고유 ref_key로 중복 지급을 막고,
// 잔액 차감은 balance >= 금액 조건부 UPDATE로 음수를 막는다.
import type { PortalEnv } from './_lib';

export const COIN_NAME = '스펙코인';
export const DAILY_CHECKIN_REWARD = 10;

export type ShopSlot = 'frame' | 'name_deco' | 'banner_deco';
export interface ShopItem {
  key: string; slot: ShopSlot; name: string; description: string;
  price: number; style: string; bundle?: string; limited?: string;
}

// 프로필에 실제로 적용되는 꾸미기 아이템만 판다. style은 프로필 화면의
// 장식 클래스 이름과 1:1로 맞춘다.
export const SHOP_ITEMS: ShopItem[] = [
  { key: 'frame-orange', slot: 'frame', name: '엠버 포지 프레임', description: '용암이 흐르는 흑석 링이 프로필 사진을 감쌉니다.', price: 120, style: 'orange', bundle: '엠버 포지 세트' },
  { key: 'banner-grid', slot: 'banner_deco', name: '포지 그리드 배너', description: '프로필 배너 위에 대장간 격자 무늬를 얹습니다.', price: 200, style: 'grid', bundle: '엠버 포지 세트' },
  { key: 'name-orange', slot: 'name_deco', name: '엠버 닉네임', description: '프로필 닉네임을 메타스펙 오렌지로 표시합니다.', price: 180, style: 'orange', bundle: '엠버 포지 세트' },
  { key: 'frame-gold', slot: 'frame', name: '로열 골드 프레임', description: '월계 문양이 새겨진 금빛 링입니다.', price: 350, style: 'gold', bundle: '로열 골드 세트' },
  { key: 'banner-holo', slot: 'banner_deco', name: '로열 홀로그램 배너', description: '프로필 배너 아래쪽에 홀로그램 띠를 두릅니다.', price: 450, style: 'holo', bundle: '로열 골드 세트' },
  { key: 'name-gradient', slot: 'name_deco', name: '골드 그라데이션 닉네임', description: '프로필 닉네임에 오렌지 그라데이션을 입힙니다.', price: 400, style: 'gradient', bundle: '로열 골드 세트' },
  { key: 'frame-holo', slot: 'frame', name: '프리즘 홀로그램 프레임', description: '빛에 따라 색이 바뀌는 무지갯빛 링입니다.', price: 600, style: 'holo', bundle: '프리즘 세트', limited: '기간 한정' },
  { key: 'banner-ember', slot: 'banner_deco', name: '프리즘 오로라 배너', description: '프로필 배너에 오로라빛 흐름을 얹습니다.', price: 380, style: 'ember', bundle: '프리즘 세트' },
  { key: 'name-holo', slot: 'name_deco', name: '프리즘 닉네임', description: '프로필 닉네임에 홀로그램 그라데이션을 입힙니다.', price: 420, style: 'holo', bundle: '프리즘 세트' },
];
export interface ShopBundle { key: string; name: string; concept: string; art: string; itemKeys: string[]; discountRate: number; limited?: string }
export const SHOP_BUNDLES: ShopBundle[] = [
  { key: 'ember-forge', name: '엠버 포지 세트', concept: '흑석과 용암, 대장간의 불꽃', art: '/shop-art/set-ember-forge.webp', itemKeys: ['frame-orange','banner-grid','name-orange'], discountRate: 0.3, limited: '기간 한정' },
  { key: 'royal-gold', name: '로열 골드 세트', concept: '월계 문양과 금빛 위엄', art: '/shop-art/set-royal-gold.webp', itemKeys: ['frame-gold','banner-holo','name-gradient'], discountRate: 0.3 },
  { key: 'prism', name: '프리즘 세트', concept: '빛에 따라 바뀌는 홀로그램', art: '/shop-art/set-prism.webp', itemKeys: ['frame-holo','banner-ember','name-holo'], discountRate: 0.3, limited: '기간 한정' },
];
export const shopBundle = (key: string) => SHOP_BUNDLES.find((b) => b.key === key) ?? null;
export const bundleListPrice = (b: ShopBundle) => b.itemKeys.reduce((sum, k) => sum + (SHOP_ITEMS.find((i) => i.key === k)?.price ?? 0), 0);
export const bundlePrice = (b: ShopBundle) => Math.round(bundleListPrice(b) * (1 - b.discountRate) / 10) * 10;
export const shopItem = (key: string) => SHOP_ITEMS.find((item) => item.key === key) ?? null;
// 판매를 중단한 아바타 장식. 보유자에게 구매가를 돌려주고 보유 기록을 지운다.
export const REMOVED_SHOP_ITEMS: Record<string, { name: string; price: number }> = {
  'deco-flame': { name: '엠버 불꽃 장식', price: 300 },
  'deco-crown': { name: '로열 왕관 장식', price: 250 },
  'deco-star': { name: '프리즘 별 장식', price: 150 },
};

// 아바타가 보이는 모든 곳(헤더·게시글·댓글·프로필)에서 같은 프레임을 쓴다.
export const AVATAR_FRAME_KEYS = ['frame-orange', 'frame-gold', 'frame-holo'] as const;
export const avatarFrameClass = (key: unknown) =>
  (AVATAR_FRAME_KEYS as readonly string[]).includes(String(key ?? '')) ? String(key) : '';
// 상점 아트와 같은 프레임 이미지를 아바타 위에 겹친다. 미리보기와 장착 모습이 같다.
export const FRAME_ART: Record<string, string> = {
  'frame-orange': '/shop-art/frame-ember-ring.webp',
  'frame-gold': '/shop-art/frame-gold-ring.webp',
  'frame-holo': '/shop-art/frame-holo-ring.webp',
};
export const avatarFrameArtHtml = (key: unknown) => {
  const frame = avatarFrameClass(key);
  return frame ? `<img class="ms-frame-art ${frame}" src="${FRAME_ART[frame]}" alt="" aria-hidden="true" loading="lazy" />` : '';
};
export const FRAME_ART_CSS = `span img.ms-frame-art{position:absolute;left:50%;top:50%;right:auto;bottom:auto;transform:translate(-50%,-50%);height:auto;max-width:none;object-fit:contain;border-radius:0;pointer-events:none;z-index:3}
.ms-frame-art.frame-orange{width:122%}
.ms-frame-art.frame-gold{width:126%}
.ms-frame-art.frame-holo{width:132%}`;

// 퀘스트 조건은 서버가 실제 집계하는 지표만 쓴다.
export const QUEST_METRICS: Record<string, string> = {
  posts: '게시글 작성',
  comments: '댓글 작성',
  likes_given: '추천 누르기',
  likes_received: '추천 받기',
  interests: '관심 게임 등록',
  guestbook_written: '방명록 남기기',
  checkins: '출석 체크',
  active_days: '활동한 날',
  campaign_entries: '사전예약·이벤트 신청',
  follows: '팔로우하기',
};

export const SEED_QUESTS = [
  ['first-post', '첫 글 남기기', '커뮤니티 게시판에 첫 글을 써 보세요.', 'posts', 1, 50],
  ['comments-5', '댓글 다섯 개', '다른 회원의 글에 댓글을 5개 남겨 보세요.', 'comments', 5, 80],
  ['interests-3', '관심 게임 세 개', '관심 게임을 3개 등록해 보세요.', 'interests', 3, 60],
  ['checkin-first', '첫 출석', '오늘 출석 체크를 해 보세요.', 'checkins', 1, 30],
  ['guestbook-1', '첫 방명록', '다른 회원 프로필에 방명록을 남겨 보세요.', 'guestbook_written', 1, 40],
  ['likes-10', '추천 열 번', '좋은 글에 추천을 10번 눌러 보세요.', 'likes_given', 10, 70],
  ['follow-1', '첫 팔로우', '마음에 드는 회원을 팔로우해 보세요.', 'follows', 1, 40],
  ['active-3', '사흘 활동하기', '서로 다른 날 3일 동안 활동해 보세요.', 'active_days', 3, 120],
] as const;

export async function ensureSeedQuests(env: PortalEnv): Promise<void> {
  await env.DB.batch(SEED_QUESTS.map(([slug, title, description, metric, target, reward]) =>
    env.DB.prepare(
      `INSERT OR IGNORE INTO quests (slug, title, description, metric, target, reward, status)
       VALUES (?, ?, ?, ?, ?, ?, 'open')`,
    ).bind(slug, title, description, metric, target, reward),
  )).catch(() => null);
}

export async function coinBalance(env: PortalEnv, userId: string): Promise<number> {
  const row = await env.DB.prepare('SELECT balance FROM coin_balances WHERE user_id = ?')
    .bind(userId).first().catch(() => null);
  return Number(row?.balance ?? 0);
}

// 지급: ref_key가 이미 있으면 아무것도 하지 않는다(중복 지급 방지).
export async function grantCoins(
  env: PortalEnv, userId: string, amount: number, kind: string, refKey: string, memo: string,
): Promise<{ granted: boolean; balance: number }> {
  if (!Number.isInteger(amount) || amount <= 0) return { granted: false, balance: await coinBalance(env, userId) };
  await env.DB.prepare(
    'INSERT OR IGNORE INTO coin_balances (user_id, balance) VALUES (?, 0)',
  ).bind(userId).run().catch(() => null);
  const inserted = await env.DB.prepare(
    `INSERT OR IGNORE INTO coin_ledger (user_id, amount, balance_after, kind, ref_key, memo)
     VALUES (?, ?, 0, ?, ?, ?)`,
  ).bind(userId, amount, kind, refKey, memo).run().catch(() => null);
  if (!inserted || Number(inserted.meta?.changes ?? 0) === 0) {
    return { granted: false, balance: await coinBalance(env, userId) };
  }
  await env.DB.prepare(
    "UPDATE coin_balances SET balance = balance + ?, updated_at = datetime('now') WHERE user_id = ?",
  ).bind(amount, userId).run();
  const balance = await coinBalance(env, userId);
  await env.DB.prepare('UPDATE coin_ledger SET balance_after = ? WHERE ref_key = ?')
    .bind(balance, refKey).run().catch(() => null);
  return { granted: true, balance };
}

// 차감: 잔액이 모자라면 조건부 UPDATE가 0행이라 음수가 되지 않는다.
export async function spendCoins(
  env: PortalEnv, userId: string, amount: number, kind: string, refKey: string, memo: string,
): Promise<{ spent: boolean; balance: number }> {
  if (!Number.isInteger(amount) || amount <= 0) return { spent: false, balance: await coinBalance(env, userId) };
  const updated = await env.DB.prepare(
    "UPDATE coin_balances SET balance = balance - ?, updated_at = datetime('now') WHERE user_id = ? AND balance >= ?",
  ).bind(amount, userId, amount).run().catch(() => null);
  if (!updated || Number(updated.meta?.changes ?? 0) === 0) {
    return { spent: false, balance: await coinBalance(env, userId) };
  }
  const balance = await coinBalance(env, userId);
  const inserted = await env.DB.prepare(
    `INSERT OR IGNORE INTO coin_ledger (user_id, amount, balance_after, kind, ref_key, memo)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).bind(userId, -amount, balance, kind, refKey, memo).run().catch(() => null);
  if (!inserted || Number(inserted.meta?.changes ?? 0) === 0) {
    // 이미 같은 구매가 기록돼 있으면 차감을 되돌린다.
    await env.DB.prepare(
      "UPDATE coin_balances SET balance = balance + ?, updated_at = datetime('now') WHERE user_id = ?",
    ).bind(amount, userId).run().catch(() => null);
    return { spent: false, balance: await coinBalance(env, userId) };
  }
  return { spent: true, balance };
}

export async function questProgress(env: PortalEnv, userId: string): Promise<Record<string, number>> {
  const row: any = await env.DB.prepare(
    `SELECT
       (SELECT COUNT(*) FROM portal_posts WHERE author_id = ? AND status = 'published') AS posts,
       (SELECT COUNT(*) FROM portal_comments WHERE author_id = ? AND status = 'published') AS comments,
       (SELECT COUNT(*) FROM portal_reactions WHERE user_id = ?) AS likes_given,
       (SELECT COUNT(*) FROM portal_reactions r JOIN portal_posts p ON p.id = r.post_id
         WHERE p.author_id = ? AND p.status = 'published') AS likes_received,
       (SELECT COUNT(*) FROM member_interest_games WHERE user_id = ?) AS interests,
       (SELECT COUNT(*) FROM member_guestbook WHERE author_id = ? AND status = 'published') AS guestbook_written,
       (SELECT COUNT(*) FROM member_checkins WHERE user_id = ?) AS checkins,
       (SELECT COUNT(*) FROM campaign_entries WHERE user_id = ? AND status = 'entered') AS campaign_entries,
       (SELECT COUNT(*) FROM member_follows WHERE follower_id = ?) AS follows,
       (SELECT COUNT(DISTINCT d) FROM (
          SELECT date(created_at) AS d FROM portal_posts WHERE author_id = ? AND status = 'published'
          UNION SELECT date(created_at) FROM portal_comments WHERE author_id = ? AND status = 'published'
          UNION SELECT day AS d FROM member_checkins WHERE user_id = ?)) AS active_days`,
  ).bind(...Array(12).fill(userId)).first().catch(() => null);
  const out: Record<string, number> = {};
  for (const key of Object.keys(QUEST_METRICS)) out[key] = Number(row?.[key] ?? 0) || 0;
  return out;
}

export function kstDay(offsetDays = 0): string {
  return new Date(Date.now() + 9 * 60 * 60 * 1000 + offsetDays * 86400000).toISOString().slice(0, 10);
}
