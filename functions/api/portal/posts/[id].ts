import {
  clientIp, consumeRateLimit, currentMember, json, readJson, requireMember, requireSameOrigin,
} from '../../auth/_lib';
import { cleanText, dateLabel, ensurePortalSchema, memberHeaders, notifyMember, portalOpen, portalUnavailable, publicPost, type PortalEnv } from '../_lib';
import { storedRichBody } from '../_rich';

async function getPost(env: PortalEnv, request: Request, id: number): Promise<Response> {
  if (!portalOpen(env)) return portalUnavailable();
  if (!(await ensurePortalSchema(env))) return portalUnavailable();
  try {
    const row = await env.DB.prepare(
      `SELECT p.*,
        (SELECT COUNT(*) FROM portal_reactions r WHERE r.post_id = p.id) AS like_count,
        (SELECT COUNT(*) FROM portal_comments c WHERE c.post_id = p.id AND c.status = 'published') AS comment_count
       FROM portal_posts p WHERE p.id = ? AND p.status = 'published'`,
    ).bind(id).first();
    if (!row) return json({ error: '게시글을 찾을 수 없습니다.' }, 404);
    const comments = await env.DB.prepare(
      `SELECT id, parent_id, author_id, author_nickname, body, created_at
       FROM portal_comments WHERE post_id = ? AND status = 'published' ORDER BY id ASC LIMIT 200`,
    ).bind(id).all();
    // 작성자 ID는 내보내지 않고, 로그인한 본인인지 여부만 알려 버튼 표시를 정한다.
    const member = await currentMember(env, request).catch(() => null);
    const viewerId = member?.user.id ?? null;
    return json({
      post: { ...publicPost(row), body: row.body, is_author: Boolean(viewerId && row.author_id === viewerId) },
      comments: (comments.results ?? []).map((c: any) => ({
        id: Number(c.id),
        parent_id: c.parent_id ? Number(c.parent_id) : null,
        author: c.author_nickname,
        body: c.body,
        created_at: c.created_at,
        date_label: dateLabel(c.created_at),
        is_author: Boolean(viewerId && c.author_id === viewerId),
      })),
    });
  } catch {
    return portalUnavailable();
  }
}

async function postAction(env: PortalEnv, request: Request, id: number): Promise<Response> {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  const required = await requireMember(env, request, { emailVerified: true });
  if ('response' in required) return required.response;
  if (!(await ensurePortalSchema(env))) return portalUnavailable();
  const body = await readJson(request);
  if (!body) return json({ error: '요청 형식을 확인하세요.' }, 400);
  const action = String(body.action ?? '');
  const userId = required.member.user.id;
  try {
    const post = await env.DB.prepare(
      "SELECT id, author_id, title, type, category FROM portal_posts WHERE id = ? AND status = 'published'",
    ).bind(id).first();
    if (!post) return json({ error: '게시글을 찾을 수 없습니다.' }, 404);

    if (action === 'comment') {
      const text = cleanText(body.body, 2000);
      if (text.length < 1) return json({ error: '댓글을 입력하세요.' }, 400);
      const parentId = Number(body.parentId ?? 0) || null;
      let parentAuthorId: string | null = null;
      if (parentId) {
        const parent = await env.DB.prepare(
          "SELECT id, author_id FROM portal_comments WHERE id = ? AND post_id = ? AND status = 'published' AND parent_id IS NULL",
        ).bind(parentId, id).first();
        if (!parent) return json({ error: '답글 대상을 찾을 수 없습니다.' }, 400);
        parentAuthorId = parent.author_id ?? null;
      }
      const rate = await consumeRateLimit(env, [
        { scope: 'comment-user', value: userId, limit: 30, windowSeconds: 3600 },
        { scope: 'comment-ip', value: clientIp(request), limit: 60, windowSeconds: 3600 },
      ]);
      if (!rate.ok) return json({ error: '댓글을 너무 자주 달고 있습니다. 잠시 뒤 다시 시도하세요.' }, 429);
      const row = await env.DB.prepare(
        `INSERT INTO portal_comments (post_id, parent_id, author_id, author_nickname, body)
         VALUES (?, ?, ?, ?, ?) RETURNING id`,
      ).bind(id, parentId, userId, required.member.profile!.nickname, text).first();
      // 알림에는 댓글 본문을 복사하지 않는다. 닉네임과 글 제목만 남긴다.
      const recipients = new Map<string, 'comment' | 'reply'>();
      if (post.author_id && post.author_id !== userId) recipients.set(String(post.author_id), 'comment');
      if (parentAuthorId && parentAuthorId !== userId) recipients.set(String(parentAuthorId), 'reply');
      for (const [recipientId, kind] of recipients) {
        await notifyMember(env, {
          userId: recipientId,
          kind,
          title: kind === 'reply' ? '내 댓글에 답글이 달렸습니다' : '내 글에 댓글이 달렸습니다',
          body: `${required.member.profile!.nickname} · ${String(post.title ?? '').slice(0, 60)}`,
          href: `/community/posts/${id}/`,
          dedupeKey: `comment:${row.id}:${recipientId}`,
        });
      }
      return json({ id: Number(row.id) }, 201, memberHeaders(required.member));
    }

    if (action === 'reaction') {
      if (post.author_id === userId) return json({ error: '자기 글은 추천할 수 없습니다.' }, 400);
      const rate = await consumeRateLimit(env, [
        { scope: 'reaction-user', value: userId, limit: 60, windowSeconds: 3600 },
      ]);
      if (!rate.ok) return json({ error: '요청이 너무 많습니다. 잠시 뒤 다시 시도하세요.' }, 429);
      const existing = await env.DB.prepare(
        'SELECT post_id FROM portal_reactions WHERE post_id = ? AND user_id = ?',
      ).bind(id, userId).first();
      if (existing) {
        await env.DB.prepare('DELETE FROM portal_reactions WHERE post_id = ? AND user_id = ?').bind(id, userId).run();
      } else {
        await env.DB.prepare('INSERT INTO portal_reactions (post_id, user_id) VALUES (?, ?)').bind(id, userId).run();
      }
      const count = await env.DB.prepare('SELECT COUNT(*) AS total FROM portal_reactions WHERE post_id = ?').bind(id).first();
      return json({ reacted: !existing, like_count: Number(count?.total ?? 0) }, 200, memberHeaders(required.member));
    }

    if (action === 'report') {
      const targetType = body.targetType === 'comment' ? 'comment' : 'post';
      const targetId = targetType === 'comment' ? Number(body.targetId ?? 0) : id;
      const reason = cleanText(body.reason, 500);
      if (!targetId || reason.length < 2) return json({ error: '신고 사유를 입력하세요.' }, 400);
      let targetAuthorId = post.author_id;
      if (targetType === 'comment') {
        const comment = await env.DB.prepare(
          "SELECT id, author_id FROM portal_comments WHERE id = ? AND post_id = ? AND status = 'published'",
        ).bind(targetId, id).first();
        if (!comment) return json({ error: '신고 대상을 찾을 수 없습니다.' }, 404);
        targetAuthorId = comment.author_id;
      }
      if (targetAuthorId === userId) return json({ error: '자기 글은 신고할 수 없습니다.' }, 400);
      const rate = await consumeRateLimit(env, [
        { scope: 'report-user', value: userId, limit: 20, windowSeconds: 86400 },
        { scope: 'report-ip', value: clientIp(request), limit: 20, windowSeconds: 86400 },
      ]);
      if (!rate.ok) return json({ error: '신고가 너무 많습니다. 잠시 뒤 다시 시도하세요.' }, 429);
      await env.DB.prepare(
        `INSERT INTO portal_reports (target_type, target_id, reporter_id, reason, reporter_created_at)
         VALUES (?, ?, ?, ?, ?) ON CONFLICT(target_type, target_id, reporter_id) DO NOTHING`,
      ).bind(targetType, targetId, userId, reason, required.member.user.createdAt).run();
      // 가입 24시간이 지난 서로 다른 회원 3명의 열린 신고가 쌓이면
      // 관리자 확인 전까지 숨긴다. 신규 계정만으로 글을 숨기지 못하게 한다.
      const reportCount = await env.DB.prepare(
        `SELECT COUNT(DISTINCT reporter_id) AS total FROM portal_reports
         WHERE target_type = ? AND target_id = ? AND status = 'open'
           AND reporter_id IS NOT NULL
           AND reporter_created_at IS NOT NULL
           AND reporter_created_at <= datetime('now', '-1 day')`,
      ).bind(targetType, targetId).first();
      if (Number(reportCount?.total ?? 0) >= 3) {
        const table = targetType === 'post' ? 'portal_posts' : 'portal_comments';
        await env.DB.prepare(
          `UPDATE ${table} SET status = 'hidden', hidden_by = 'auto_report'${targetType === 'post' ? ", updated_at = datetime('now')" : ''}
           WHERE id = ? AND status = 'published'`,
        ).bind(targetId).run();
      }
      return json({ message: '신고를 접수했습니다.' }, 200, memberHeaders(required.member));
    }

    if (action === 'edit-post') {
      if (post.author_id !== userId) return json({ error: '작성자만 수정할 수 있습니다.' }, 403);
      const title = cleanText(body.title, 80);
      const rich = storedRichBody(body.body);
      const mediaIds = Array.isArray(body.mediaIds)
        ? [...new Set(body.mediaIds.map((v: unknown) => Number(v)).filter((v: number) => Number.isInteger(v) && v > 0))]
        : [];
      if (mediaIds.length > 20) return json({ error: '사진은 최대 20장까지 첨부할 수 있습니다.' }, 400);
      if (title.length < 2) return json({ error: '제목을 2자 이상 입력하세요.' }, 400);
      if (rich.text.length < 2 && !rich.hasMedia && !rich.hasVideo) return json({ error: '본문을 입력하세요.' }, 400);
      // 본문 사진은 새로 올린 본인 파일이거나 이미 이 글에 붙은 파일만 허용한다.
      let newMedia: any[] = [];
      if (mediaIds.length) {
        if (!env.MEDIA) return json({ error: '이미지 첨부는 저장소가 연결된 뒤 열립니다.' }, 503);
        const placeholders = mediaIds.map(() => '?').join(',');
        const rows = await env.DB.prepare(
          `SELECT * FROM portal_media WHERE id IN (${placeholders}) AND owner_id = ? AND status = 'uploaded'`,
        ).bind(...mediaIds, userId).all();
        newMedia = rows.results ?? [];
        if (newMedia.length !== mediaIds.length) return json({ error: '첨부 이미지를 확인할 수 없습니다. 다시 업로드하세요.' }, 400);
      }
      const attachedCount = await env.DB.prepare(
        "SELECT COUNT(*) AS total FROM portal_media WHERE post_id = ? AND status = 'attached'",
      ).bind(id).first().catch(() => null);
      if (Number(attachedCount?.total ?? 0) + newMedia.length > 20) {
        return json({ error: '사진은 최대 20장까지 첨부할 수 있습니다.' }, 400);
      }
      if (rich.mediaTokens.length) {
        const attachedRows = await env.DB.prepare(
          "SELECT public_token FROM portal_media WHERE post_id = ? AND status = 'attached'",
        ).bind(id).all().catch(() => null);
        const allowedTokens = new Set([
          ...(attachedRows?.results ?? []).map((row: any) => String(row.public_token).toLowerCase()),
          ...newMedia.map((row: any) => String(row.public_token).toLowerCase()),
        ]);
        if (rich.mediaTokens.some((token) => !allowedTokens.has(token))) {
          return json({ error: '본문 사진을 확인할 수 없습니다. 다시 첨부하세요.' }, 400);
        }
      }
      const categories = new Set(['free', 'question', 'guide', 'discussion', 'info']);
      const category = post.type === 'gallery'
        ? 'gallery'
        : (categories.has(String(body.category)) ? String(body.category) : post.category);
      const updated = await env.DB.prepare(
        `UPDATE portal_posts SET title = ?, body = ?, category = ?, updated_at = datetime('now')
         WHERE id = ? AND author_id = ? AND status = 'published'`,
      ).bind(title, rich.stored, category, id, userId).run();
      if (!updated?.meta?.changes) return json({ error: '게시글을 수정하지 못했습니다.' }, 409);
      for (const item of newMedia) {
        await env.DB.prepare(
          "UPDATE portal_media SET status = 'attached', post_id = ? WHERE id = ? AND owner_id = ? AND status = 'uploaded'",
        ).bind(id, item.id, userId).run().catch(() => null);
      }
      if (newMedia.length) {
        const first = newMedia[0];
        await env.DB.prepare(
          `UPDATE portal_posts SET
             image_url = COALESCE(image_url, ?), image_width = COALESCE(image_width, ?),
             image_height = COALESCE(image_height, ?),
             image_count = (SELECT COUNT(*) FROM portal_media WHERE post_id = ? AND status = 'attached')
           WHERE id = ?`,
        ).bind(`/api/portal/media/${first.public_token}`, first.width ?? null, first.height ?? null, id, id).run().catch(() => null);
      }
      return json({ message: '게시글을 수정했습니다.' }, 200, memberHeaders(required.member));
    }

    if (action === 'edit-comment' || action === 'delete-comment') {
      const commentId = Number(body.commentId ?? 0);
      if (!Number.isInteger(commentId) || commentId <= 0) return json({ error: '댓글을 찾을 수 없습니다.' }, 404);
      const comment = await env.DB.prepare(
        "SELECT id, author_id FROM portal_comments WHERE id = ? AND post_id = ? AND status = 'published'",
      ).bind(commentId, id).first();
      if (!comment) return json({ error: '댓글을 찾을 수 없습니다.' }, 404);
      if (comment.author_id !== userId) return json({ error: '작성자만 수정하거나 삭제할 수 있습니다.' }, 403);
      if (action === 'edit-comment') {
        const text = cleanText(body.body, 2000);
        if (text.length < 1) return json({ error: '댓글을 입력하세요.' }, 400);
        const updated = await env.DB.prepare(
          "UPDATE portal_comments SET body = ? WHERE id = ? AND post_id = ? AND author_id = ? AND status = 'published'",
        ).bind(text, commentId, id, userId).run();
        if (!updated?.meta?.changes) return json({ error: '댓글을 수정하지 못했습니다.' }, 409);
        return json({ message: '댓글을 수정했습니다.' }, 200, memberHeaders(required.member));
      }
      const deleted = await env.DB.prepare(
        "UPDATE portal_comments SET status = 'deleted' WHERE id = ? AND post_id = ? AND author_id = ? AND status = 'published'",
      ).bind(commentId, id, userId).run();
      if (!deleted?.meta?.changes) return json({ error: '댓글을 삭제하지 못했습니다.' }, 409);
      return json({ message: '댓글을 삭제했습니다.' }, 200, memberHeaders(required.member));
    }

    if (action === 'delete') {
      if (post.author_id !== userId) return json({ error: '작성자만 삭제할 수 있습니다.' }, 403);
      await env.DB.prepare(
        "UPDATE portal_posts SET status = 'deleted', updated_at = datetime('now') WHERE id = ? AND author_id = ?",
      ).bind(id, userId).run();
      await env.DB.prepare(
        'DELETE FROM member_notifications WHERE href = ?',
      ).bind(`/community/posts/${id}/`).run().catch(() => null);
      return json({ message: '게시글을 삭제했습니다.' }, 200, memberHeaders(required.member));
    }

    return json({ error: '알 수 없는 요청입니다.' }, 400);
  } catch {
    return portalUnavailable();
  }
}

export async function onRequest(context: { request: Request; env: PortalEnv; params: { id: string } }): Promise<Response> {
  const id = Number(context.params.id);
  if (!Number.isInteger(id) || id <= 0) return json({ error: '게시글을 찾을 수 없습니다.' }, 404);
  if (context.request.method === 'GET') return getPost(context.env, context.request, id);
  if (context.request.method === 'POST') return postAction(context.env, context.request, id);
  return json({ error: '허용되지 않은 요청입니다.' }, 405);
}
