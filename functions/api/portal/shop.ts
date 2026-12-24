// 스펙코인·퀘스트·상점 API.
// 잔액·보상은 전부 서버 집계와 장부로만 움직인다.
import {
  clientIp, consumeRateLimit, json, readJson, requireMember, requireSameOrigin,
} from '../auth/_lib';
import {
  cleanText, ensurePortalSchema, memberHeaders, portalOpen, portalUnavailable, type PortalEnv,
} from './_lib';
import {
  COIN_NAME, DAILY_CHECKIN_REWARD, QUEST_METRICS, SHOP_ITEMS, coinBalance,
  ensureSeedQuests, grantCoins, kstDay, questProgress, shopItem, spendCoins,
  SHOP_BUNDLES, bundleListPrice, bundlePrice, shopBundle, REMOVED_SHOP_ITEMS,
} from './_shop';

async function state(env: PortalEnv, userId: string | null) {
  await ensureSeedQuests(env);
  const now = new Date().toISOString();
  const questRows = await env.DB.prepare(
    `SELECT id, slug, title, description, metric, target, reward, starts_at, ends_at,
            partner_name, partner_image, partner_url, status
     FROM quests WHERE status = 'open'
       AND (starts_at IS NULL OR starts_at <= ?) AND (ends_at IS NULL OR ends_at >= ?)
     ORDER BY id`,
  ).bind(now, now).all().catch(() => null);
  const progress = userId ? await questProgress(env, userId) : {};
  const claims = userId
    ? await env.DB.prepare('SELECT quest_id FROM quest_claims WHERE user_id = ?').bind(userId).all().catch(() => null)
    : null;
  const claimed = new Set((claims?.results ?? []).map((row: any) => Number(row.quest_id)));
  const quests = (questRows?.results ?? []).map((row: any) => {
    const current = Math.min(Number(progress[String(row.metric)] ?? 0), Number(row.target));
    return {
      id: Number(row.id), slug: String(row.slug), title: String(row.title),
      description: String(row.description ?? ''),
      metric: String(row.metric), metricLabel: QUEST_METRICS[String(row.metric)] ?? String(row.metric),
      target: Number(row.target), current, reward: Number(row.reward),
      startsAt: row.starts_at ?? null, endsAt: row.ends_at ?? null,
      partnerName: String(row.partner_name ?? ''), partnerImage: String(row.partner_image ?? ''),
      partnerUrl: String(row.partner_url ?? ''),
      claimed: claimed.has(Number(row.id)),
      completable: Boolean(userId) && !claimed.has(Number(row.id)) && current >= Number(row.target),
    };
  });
  let balance = 0;
  let ledger: any[] = [];
  let owned: Record<string, { equipped: boolean }> = {};
  let checkedInToday = false;
  if (userId) {
    // 판매 중단된 아바타 장식은 구매가를 돌려주고 보유 기록을 지운다.
    const removedRows = await env.DB.prepare(
      `SELECT item_key FROM member_items WHERE user_id = ? AND item_key IN (${Object.keys(REMOVED_SHOP_ITEMS).map(() => '?').join(',')})`,
    ).bind(userId, ...Object.keys(REMOVED_SHOP_ITEMS)).all().catch(() => null);
    for (const row of removedRows?.results ?? []) {
      const removed = REMOVED_SHOP_ITEMS[String(row.item_key)];
      if (!removed) continue;
      await grantCoins(env, userId, removed.price, 'refund',
        `removed-item-refund:${String(row.item_key)}:${userId}`, `판매 중단 환불 · ${removed.name}`);
      await env.DB.prepare('DELETE FROM member_items WHERE user_id = ? AND item_key = ?')
        .bind(userId, String(row.item_key)).run().catch(() => null);
    }
    balance = await coinBalance(env, userId);
    const [ledgerRows, itemRows, checkin] = await Promise.all([
      env.DB.prepare(
        'SELECT amount, balance_after, kind, memo, created_at FROM coin_ledger WHERE user_id = ? ORDER BY id DESC LIMIT 30',
      ).bind(userId).all().catch(() => null),
      env.DB.prepare('SELECT item_key, equipped FROM member_items WHERE user_id = ?')
        .bind(userId).all().catch(() => null),
      env.DB.prepare('SELECT 1 AS ok FROM member_checkins WHERE user_id = ? AND day = ?')
        .bind(userId, kstDay()).first().catch(() => null),
    ]);
    ledger = (ledgerRows?.results ?? []).map((row: any) => ({
      amount: Number(row.amount), balanceAfter: Number(row.balance_after),
      kind: String(row.kind), memo: String(row.memo ?? ''), createdAt: String(row.created_at),
    }));
    owned = Object.fromEntries((itemRows?.results ?? []).map((row: any) =>
      [String(row.item_key), { equipped: Number(row.equipped) === 1 }]));
    checkedInToday = Boolean(checkin);
  }
  return {
    ok: true, coinName: COIN_NAME, loggedIn: Boolean(userId), balance, ledger, quests,
    items: SHOP_ITEMS.slice().sort((a, b) => ({ frame: 0, banner_deco: 1, name_deco: 2 }[a.slot] ?? 9) - ({ frame: 0, banner_deco: 1, name_deco: 2 }[b.slot] ?? 9)).map((item) => ({
      ...item, owned: Boolean(owned[item.key]), equipped: Boolean(owned[item.key]?.equipped),
    })),
    bundles: SHOP_BUNDLES.map((bundle) => {
      const missing = bundle.itemKeys.filter((k) => !owned[k]);
      const listPrice = bundleListPrice(bundle);
      const price = bundlePrice(bundle);
      // 이미 가진 아이템이 있으면 남은 구성만 세트 할인율로 산다.
      const missingList = missing.reduce((sum, k) => sum + (shopItem(k)?.price ?? 0), 0);
      const missingPrice = Math.round(missingList * (1 - bundle.discountRate) / 10) * 10;
      return { ...bundle, listPrice, price, missingKeys: missing, missingList, missingPrice,
        ownedCount: bundle.itemKeys.length - missing.length };
    }),
    checkedInToday, checkinReward: DAILY_CHECKIN_REWARD,
    // 실제 결제는 결제 대행·사업자 준비 뒤에 연다. 지금은 충전이 되지 않는다.
    topup: { available: false, note: '스펙코인 충전은 결제 연동 준비 중입니다. 지금은 퀘스트와 출석으로 모을 수 있습니다.' },
  };
}

export async function onRequest(context: { request: Request; env: PortalEnv }): Promise<Response> {
  // 2026-12-24 격리: 상점·퀘스트를 잠시 닫았다. 데이터와 아래 코드는
  // 그대로 두고 진입만 막는다. 되살릴 때 이 반환만 지우면 된다.
  return json({ error: 'not_found' }, 404);
  const { request, env } = context;
  if (!portalOpen(env)) return json({ error: '회원 기능을 사용할 수 없습니다.' }, 503);
  if (!(await ensurePortalSchema(env))) return portalUnavailable();

  if (request.method === 'GET') {
    const required = await requireMember(env, request, { emailVerified: false }).catch(() => null);
    const userId = required && !('response' in required) ? required.member.user.id : null;
    return json(await state(env, userId));
  }
  if (request.method !== 'POST') return json({ error: '지원하지 않는 요청입니다.' }, 405);
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  const required = await requireMember(env, request, { emailVerified: true });
  if ('response' in required) return required.response;
  const member = required.member;
  const userId = member.user.id;
  const body = await readJson(request);
  if (!body) return json({ error: '요청을 확인하세요.' }, 400);
  const rate = await consumeRateLimit(env, [
    { scope: 'shop-user', value: userId, limit: 60, windowSeconds: 3600 },
    { scope: 'shop-ip', value: clientIp(request), limit: 120, windowSeconds: 3600 },
  ]);
  if (!rate.ok) return json({ error: '너무 자주 요청하고 있습니다. 잠시 뒤 다시 시도하세요.' }, 429);
  const action = cleanText(body.action, 30);

  if (action === 'checkin') {
    const day = kstDay();
    const inserted = await env.DB.prepare(
      'INSERT OR IGNORE INTO member_checkins (user_id, day) VALUES (?, ?)',
    ).bind(userId, day).run().catch(() => null);
    if (!inserted) return portalUnavailable();
    if (Number(inserted.meta?.changes ?? 0) === 0) {
      return json({ error: '오늘은 이미 출석했습니다.' }, 409);
    }
    const result = await grantCoins(env, userId, DAILY_CHECKIN_REWARD, 'checkin', `checkin:${userId}:${day}`, '출석 체크');
    return json({ ok: true, granted: result.granted, balance: result.balance, state: await state(env, userId) }, 200, memberHeaders(member));
  }

  if (action === 'claim') {
    const questId = Number(body.questId);
    if (!Number.isInteger(questId) || questId <= 0) return json({ error: '퀘스트를 확인하세요.' }, 400);
    await ensureSeedQuests(env);
    const now = new Date().toISOString();
    const quest = await env.DB.prepare(
      `SELECT id, title, metric, target, reward FROM quests
       WHERE id = ? AND status = 'open'
         AND (starts_at IS NULL OR starts_at <= ?) AND (ends_at IS NULL OR ends_at >= ?)`,
    ).bind(questId, now, now).first().catch(() => null);
    if (!quest) return json({ error: '받을 수 없는 퀘스트입니다.' }, 404);
    const progress = await questProgress(env, userId);
    if (Number(progress[String(quest.metric)] ?? 0) < Number(quest.target)) {
      return json({ error: '아직 조건을 채우지 못했습니다.' }, 409);
    }
    const claimed = await env.DB.prepare(
      'INSERT OR IGNORE INTO quest_claims (quest_id, user_id) VALUES (?, ?)',
    ).bind(questId, userId).run().catch(() => null);
    if (!claimed) return portalUnavailable();
    if (Number(claimed.meta?.changes ?? 0) === 0) {
      return json({ error: '이미 보상을 받았습니다.' }, 409);
    }
    const result = await grantCoins(
      env, userId, Number(quest.reward), 'quest', `quest:${questId}:${userId}`,
      `퀘스트 보상 · ${String(quest.title)}`,
    );
    return json({ ok: true, granted: result.granted, balance: result.balance, state: await state(env, userId) }, 200, memberHeaders(member));
  }

  if (action === 'purchase') {
    const item = shopItem(cleanText(body.itemKey, 60));
    if (!item) return json({ error: '아이템을 확인하세요.' }, 400);
    const already = await env.DB.prepare(
      'SELECT 1 AS ok FROM member_items WHERE user_id = ? AND item_key = ?',
    ).bind(userId, item.key).first().catch(() => null);
    if (already) return json({ error: '이미 보유한 아이템입니다.' }, 409);
    const spent = await spendCoins(
      env, userId, item.price, 'purchase', `purchase:${item.key}:${userId}`, `상점 구매 · ${item.name}`,
    );
    if (!spent.spent) return json({ error: '스펙코인이 부족합니다.' }, 409);
    const inserted = await env.DB.prepare(
      'INSERT OR IGNORE INTO member_items (user_id, item_key, slot, equipped) VALUES (?, ?, ?, 1)',
    ).bind(userId, item.key, item.slot).run().catch(() => null);
    if (!inserted || Number(inserted.meta?.changes ?? 0) === 0) {
      await grantCoins(env, userId, item.price, 'refund', `refund:${item.key}:${userId}`, `구매 취소 환불 · ${item.name}`);
      return json({ error: '구매를 마치지 못해 스펙코인을 돌려드렸습니다.' }, 409);
    }
    await env.DB.prepare(
      'UPDATE member_items SET equipped = 0 WHERE user_id = ? AND slot = ? AND item_key <> ?',
    ).bind(userId, item.slot, item.key).run().catch(() => null);
    return json({ ok: true, balance: spent.balance, state: await state(env, userId) }, 200, memberHeaders(member));
  }

  if (action === 'purchase_bundle') {
    const bundle = shopBundle(cleanText(body.bundleKey, 60));
    if (!bundle) return json({ error: '세트를 확인하세요.' }, 400);
    const ownedRows = await env.DB.prepare('SELECT item_key FROM member_items WHERE user_id = ?')
      .bind(userId).all().catch(() => null);
    const ownedKeys = new Set((ownedRows?.results ?? []).map((r: any) => String(r.item_key)));
    const missing = bundle.itemKeys.map((k) => shopItem(k)!).filter((i) => i && !ownedKeys.has(i.key));
    if (!missing.length) return json({ error: '이미 세트 전체를 보유하고 있습니다.' }, 409);
    const list = missing.reduce((sum, i) => sum + i.price, 0);
    const price = Math.round(list * (1 - bundle.discountRate) / 10) * 10;
    const spent = await spendCoins(env, userId, price, 'purchase',
      `purchase-bundle:${bundle.key}:${userId}:${missing.map((i) => i.key).join(',')}`,
      `세트 구매 · ${bundle.name}`);
    if (!spent.spent) return json({ error: '스펙코인이 부족합니다.' }, 409);
    for (const item of missing) {
      await env.DB.prepare('INSERT OR IGNORE INTO member_items (user_id, item_key, slot, equipped) VALUES (?, ?, ?, 1)')
        .bind(userId, item.key, item.slot).run().catch(() => null);
      await env.DB.prepare('UPDATE member_items SET equipped = 0 WHERE user_id = ? AND slot = ? AND item_key <> ?')
        .bind(userId, item.slot, item.key).run().catch(() => null);
    }
    return json({ ok: true, balance: spent.balance, state: await state(env, userId) }, 200, memberHeaders(member));
  }

  if (action === 'equip' || action === 'unequip') {
    const item = shopItem(cleanText(body.itemKey, 60));
    if (!item) return json({ error: '아이템을 확인하세요.' }, 400);
    const ownedRow = await env.DB.prepare(
      'SELECT 1 AS ok FROM member_items WHERE user_id = ? AND item_key = ?',
    ).bind(userId, item.key).first().catch(() => null);
    if (!ownedRow) return json({ error: '보유하지 않은 아이템입니다.' }, 404);
    if (action === 'equip') {
      await env.DB.batch([
        env.DB.prepare('UPDATE member_items SET equipped = 0 WHERE user_id = ? AND slot = ?').bind(userId, item.slot),
        env.DB.prepare('UPDATE member_items SET equipped = 1 WHERE user_id = ? AND item_key = ?').bind(userId, item.key),
      ]).catch(() => null);
    } else {
      await env.DB.prepare('UPDATE member_items SET equipped = 0 WHERE user_id = ? AND item_key = ?')
        .bind(userId, item.key).run().catch(() => null);
    }
    return json({ ok: true, state: await state(env, userId) }, 200, memberHeaders(member));
  }

  return json({ error: '요청을 확인하세요.' }, 400);
}
