import {
  clientIp, consumeRateLimit, json, readJson, requireMember, requireSameOrigin,
} from '../auth/_lib';
import { cleanText, ensurePortalSchema, memberHeaders, portalOpen, portalUnavailable, publicPost, type PortalEnv } from './_lib';

const CATEGORIES = new Set(['free', 'question', 'guide', 'discussion', 'info']);

async function listPosts(env: PortalEnv, request: Request): Promise<Response> {
  if (!portalOpen(env)) return portalUnavailable();
  if (!(await ensurePortalSchema(env))) return portalUnavailable();
  const url = new URL(request.url);
  const type = url.searchParams.get('type') === 'gallery' ? 'gallery' : 'board';
  const category = url.searchParams.get('category') ?? '';
  const game = cleanText(url.searchParams.get('game'), 120);
  const query = cleanText(url.searchParams.get('q'), 80);
  const sort = url.searchParams.get('sort') ?? '';
  const limitParam = Number(url.searchParams.get('limit') ?? 0);
  const perPage = limitParam > 0 ? Math.min(limitParam, 50) : (type === 'gallery' ? 24 : 20);
  const page = Math.max(1, Math.min(Number(url.searchParams.get('page') ?? 1) || 1, 1000));

  const where = ["p.status = 'published'", 'p.type = ?'];
  const binds: unknown[] = [type];
  if (CATEGORIES.has(category)) { where.push('p.category = ?'); binds.push(category); }
  if (game) { where.push('p.game_slug = ?'); binds.push(game); }
  if (query) {
    where.push('(p.title LIKE ? OR p.body LIKE ? OR p.author_nickname LIKE ?)');
    const like = `%${query.replace(/[%_\\]/g, '\\$&')}%`;
    binds.push(like, like, like);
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
  const type = body.type === 'gallery' ? 'gallery' : 'board';
  if (type === 'gallery') {
    // 이미지 저장소(R2)가 연결되기 전에는 외부 이미지 URL을 받지 않는다.
    return json({ error: '갤러리 이미지 업로드는 저장소가 연결된 뒤 열립니다.', code: 'gallery_upload_unavailable' }, 503);
  }
  const category = CATEGORIES.has(String(body.category)) ? String(body.category) : 'free';
  const title = cleanText(body.title, 80);
  const text = cleanText(body.body, 10000);
  const gameSlug = cleanText(body.gameSlug, 120);
  if (title.length < 2) return json({ error: '제목을 2자 이상 입력하세요.' }, 400);
  if (text.length < 2) return json({ error: '본문을 입력하세요.' }, 400);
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
      const seeded = await env.DB.prepare('SELECT COUNT(*) AS total FROM games').first().catch(() => null);
      if (seeded && Number(seeded.total) > 0) return json({ error: '게임을 다시 선택하세요.' }, 400);
      gameName = gameSlug;
    }
  }
  try {
    const row = await env.DB.prepare(
      `INSERT INTO portal_posts
        (author_id, author_nickname, game_slug, game_name, type, category, title, body)
       VALUES (?, ?, ?, ?, 'board', ?, ?, ?) RETURNING id`,
    ).bind(
      required.member.user.id,
      required.member.profile!.nickname,
      gameSlug || null,
      gameName,
      category,
      title,
      text,
    ).first();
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
