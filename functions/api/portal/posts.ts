import {
  clientIp, consumeRateLimit, json, readJson, requireMember, requireSameOrigin,
} from '../auth/_lib';
import { cleanText, displayGameName, ensurePortalSchema, memberHeaders, notifyMember, portalOpen, portalUnavailable, publicPost, type PortalEnv } from './_lib';
import { storedRichBody } from './_rich';

const CATEGORIES = new Set(['free', 'question', 'guide', 'discussion', 'info']);

async function listPosts(env: PortalEnv, request: Request): Promise<Response> {
  if (!portalOpen(env)) return portalUnavailable();
  if (!(await ensurePortalSchema(env))) return portalUnavailable();
  if (new URL(request.url).searchParams.get('q')) {
    const rate = await consumeRateLimit(env, [
      { scope: 'board-search-ip', value: clientIp(request), limit: 120, windowSeconds: 3600 },
    ]);
    if (!rate.ok) return json({ error: '검색이 너무 잦습니다. 잠시 뒤 다시 시도하세요.' }, 429);
  }
  const url = new URL(request.url);
  const category = url.searchParams.get('category') ?? '';
  const game = cleanText(url.searchParams.get('game'), 120);
  const query = cleanText(url.searchParams.get('q'), 80);
  const sort = url.searchParams.get('sort') ?? '';
  const limitParam = Number(url.searchParams.get('limit') ?? 0);
  const perPage = limitParam > 0 ? Math.min(limitParam, 50) : 20;
  const page = Math.max(1, Math.min(Number(url.searchParams.get('page') ?? 1) || 1, 1000));

  const where = ["p.status = 'published'"];
  const binds: unknown[] = [];
  if (CATEGORIES.has(category)) { where.push('p.category = ?'); binds.push(category); }
  // 갤러리형 보기에서는 이미지 있는 게시글만 보여준다.
  if (url.searchParams.get('image') === '1') where.push("p.image_url IS NOT NULL AND p.image_url <> ''");
  if (game) { where.push('p.game_slug = ?'); binds.push(game); }
  if (query) {
    // 공백으로 나눈 검색어는 모두 맞아야 한다. 게임 이름도 검색 대상이다.
    // %와 _는 와일드카드가 아니라 글자 그대로 찾는다(ESCAPE).
    const tokens = query.split(/\s+/).filter(Boolean).slice(0, 5);
    for (const token of tokens) {
      where.push("(p.title LIKE ? ESCAPE '\\' OR p.body LIKE ? ESCAPE '\\' OR p.author_nickname LIKE ? ESCAPE '\\' OR COALESCE(p.game_name, '') LIKE ? ESCAPE '\\')");
      const like = `%${token.replace(/[%_\\]/g, '\\$&')}%`;
      binds.push(like, like, like, like);
    }
  }
  const order = sort === 'popular'
    ? 'like_count DESC, p.id DESC'
    : sort === 'comments'
      ? 'comment_count DESC, p.id DESC'
      : 'p.id DESC';
  try {
    const totalRow = await env.DB.prepare(
      `SELECT COUNT(*) AS total FROM portal_posts p WHERE ${where.join(' AND ')}`,
    ).bind(...binds).first();
    const rows = await env.DB.prepare(
      `SELECT p.*,
        (SELECT COUNT(*) FROM portal_reactions r WHERE r.post_id = p.id) AS like_count,
        (SELECT COUNT(*) FROM portal_comments c WHERE c.post_id = p.id AND c.status = 'published') AS comment_count
       FROM portal_posts p WHERE ${where.join(' AND ')}
       ORDER BY ${order} LIMIT ? OFFSET ?`,
    ).bind(...binds, perPage, (page - 1) * perPage).all();
    return json({
      posts: (rows.results ?? []).map(publicPost),
      total: Number(totalRow?.total ?? 0),
      page,
      per_page: perPage,
    });
  } catch {
    return portalUnavailable();
  }
}

async function createPost(env: PortalEnv, request: Request): Promise<Response> {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  const required = await requireMember(env, request, { emailVerified: true });
  if ('response' in required) return required.response;
  if (!(await ensurePortalSchema(env))) return portalUnavailable();
  const body = await readJson(request);
  if (!body) return json({ error: '요청 형식을 확인하세요.' }, 400);
  const type = 'board';
  const mediaIds = Array.isArray(body.mediaIds)
    ? [...new Set(body.mediaIds.map((v: unknown) => Number(v)).filter((v: number) => Number.isInteger(v) && v > 0))]
    : [];
  if (mediaIds.length > 20) return json({ error: '사진은 최대 20장까지 첨부할 수 있습니다.' }, 400);
  if (mediaIds.length && !env.MEDIA) {
    return json({ error: '이미지 첨부는 저장소가 연결된 뒤 열립니다.', code: 'gallery_upload_unavailable' }, 503);
  }
  const category = CATEGORIES.has(String(body.category)) ? String(body.category) : 'free';
  const title = cleanText(body.title, 80);
  const rich = storedRichBody(body.body);
  const text = rich.text;
  const gameSlug = cleanText(body.gameSlug, 120);
  if (title.length < 2) return json({ error: '제목을 2자 이상 입력하세요.' }, 400);
  if (text.length < 2 && !rich.hasMedia && !rich.hasVideo && !mediaIds.length) return json({ error: '본문을 입력하세요.' }, 400);
  if (gameSlug && !/^[a-z0-9][a-z0-9-]{0,119}$/.test(gameSlug)) {
    return json({ error: '게임을 다시 선택하세요.' }, 400);
  }
  const rate = await consumeRateLimit(env, [
    { scope: 'post-user', value: required.member.user.id, limit: 10, windowSeconds: 3600 },
    { scope: 'post-ip', value: clientIp(request), limit: 20, windowSeconds: 3600 },
  ]);
  if (!rate.ok) return json({ error: '글을 너무 자주 올리고 있습니다. 잠시 뒤 다시 시도하세요.' }, 429);

  let gameName: string | null = null;
  if (gameSlug) {
    const game = await env.DB.prepare('SELECT name FROM games WHERE slug = ?').bind(gameSlug).first().catch(() => null);
    if (game?.name) {
      gameName = String(game.name);
    } else {
      // 기사에서 파생된 게임 허브(GTA 6 등)는 games 테이블에 없을 수 있다.
      // 글쓰기 화면이 고른 표시명을 받되, 주소 이름을 그대로 저장하지 않는다.
      const picked = cleanText(body.gameName, 80).replace(/[<>"']/g, '');
      gameName = displayGameName(gameSlug, picked === '공통 게시판' ? '' : picked);
    }
  }
  try {
    // 붙일 이미지가 전부 본인 소유의 미첨부 파일인지 먼저 확인한다.
    let media: any[] = [];
    if (mediaIds.length) {
      const placeholders = mediaIds.map(() => '?').join(',');
      const rows = await env.DB.prepare(
        `SELECT * FROM portal_media WHERE id IN (${placeholders}) AND owner_id = ? AND status = 'uploaded'`,
      ).bind(...mediaIds, required.member.user.id).all();
      media = rows.results ?? [];
      if (media.length !== mediaIds.length) {
        return json({ error: '첨부 이미지를 확인할 수 없습니다. 다시 업로드하세요.' }, 400);
      }
      media.sort((a, b) => mediaIds.indexOf(Number(a.id)) - mediaIds.indexOf(Number(b.id)));
    }
    const ownedTokens = new Set(media.map((item) => String(item.public_token).toLowerCase()));
    if (rich.mediaTokens.some((token) => !ownedTokens.has(token))) {
      return json({ error: '본문 사진을 확인할 수 없습니다. 다시 첨부하세요.' }, 400);
    }
    const first = media[0] ?? null;
    const row = await env.DB.prepare(
      `INSERT INTO portal_posts
        (author_id, author_nickname, game_slug, game_name, type, category, title, body,
         image_url, image_width, image_height, image_count)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
    ).bind(
      required.member.user.id,
      required.member.profile!.nickname,
      gameSlug || null,
      gameName,
      type,
      category,
      title,
      rich.stored,
      first ? `/api/portal/media/${first.public_token}` : null,
      first?.width ?? null,
      first?.height ?? null,
      media.length,
    ).first();
    for (const item of media) {
      const attached = await env.DB.prepare(
        "UPDATE portal_media SET status = 'attached', post_id = ? WHERE id = ? AND owner_id = ? AND status = 'uploaded'",
      ).bind(row.id, item.id, required.member.user.id).run();
      if (!attached?.meta?.changes) {
        // 일부만 붙은 게시글을 남기지 않는다.
        await env.DB.prepare('DELETE FROM portal_posts WHERE id = ?').bind(row.id).run().catch(() => null);
        await env.DB.prepare(
          "UPDATE portal_media SET status = 'uploaded', post_id = NULL WHERE post_id = ?",
        ).bind(row.id).run().catch(() => null);
        return json({ error: '첨부 이미지를 확인할 수 없습니다. 다시 업로드하세요.' }, 409);
      }
    }
    // 팔로워에게 새 글 알림. 같은 글은 dedupe_key로 한 번만 간다.
    const followers = await env.DB.prepare(
      'SELECT follower_id FROM member_follows WHERE following_id = ? LIMIT 500',
    ).bind(required.member.user.id).all().catch(() => null);
    for (const follower of followers?.results ?? []) {
      await notifyMember(env, {
        userId: String(follower.follower_id),
        kind: 'comment',
        title: `${required.member.profile!.nickname}님이 새 글을 썼습니다.`,
        body: title,
        href: `/community/posts/${row.id}/`,
        dedupeKey: `follow-post:${row.id}`,
      });
    }
    return json({ id: Number(row.id), url: `/community/posts/${row.id}/` }, 201, memberHeaders(required.member));
  } catch {
    return portalUnavailable();
  }
}

export async function onRequest(context: { request: Request; env: PortalEnv }): Promise<Response> {
  if (context.request.method === 'GET') return listPosts(context.env, context.request);
  if (context.request.method === 'POST') return createPost(context.env, context.request);
  return json({ error: '허용되지 않은 요청입니다.' }, 405);
}
