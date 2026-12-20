const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });

async function sha256(text: string) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
const clean = (v: unknown) => String(v ?? '').replace(/[\u0000-\u001F\u007F\u200B-\u200D\uFEFF]/g, '').trim();
const banned = ['<script','javascript:','onerror=','onload=','onclick=','onmouseover=','document.cookie','eval(','new Function(','data:text/html','http://','https://','www.'];
const profanity = ['씨발','병신','카지노','바카라','토토','성인방송'];

async function ensureVerifiedColumn(env: any) {
  try { await env.DB.prepare('ALTER TABLE comments ADD COLUMN verified_playtime_hours REAL').run(); } catch { /* 이미 있으면 무시 */ }
}

export async function onRequestGet({ request, env }: any) {
  if (!env.DB) return json({ comments: [] });
  await ensureVerifiedColumn(env);
  const slug = new URL(request.url).searchParams.get('slug') ?? '';
  const { results } = await env.DB.prepare(
    'SELECT id, nickname, content, created_at, verified_playtime_hours FROM comments WHERE post_slug = ? ORDER BY (verified_playtime_hours IS NOT NULL) DESC, created_at DESC LIMIT 200'
  ).bind(slug).all();
  return json({ comments: results });
}

export async function onRequestPost({ request, env }: any) {
  if (!env.DB) return json({ error: '댓글 DB가 아직 연결되지 않았습니다.' }, 503);
  const body = await request.json().catch(() => ({}));
  const slug = clean(body.slug);
  const nickname = clean(body.nickname) || '익명 게이머';
  const password = String(body.password ?? '');
  const content = clean(body.content);
  if (!slug || nickname.length < 2 || nickname.length > 16) return json({ error: '닉네임을 확인해 주세요.' }, 400);
  if (password.length < 4 || password.length > 32) return json({ error: '비밀번호는 4~32자입니다.' }, 400);
  if (content.length < 2 || content.length > 600) return json({ error: '댓글은 2~600자입니다.' }, 400);
  const lower = (nickname + ' ' + content).toLowerCase();
  if (banned.some((p) => lower.includes(p)) || /\.(com|net|kr|me|io|gg|xyz)\b/.test(lower) || profanity.some((p) => lower.includes(p))) {
    return json({ error: '허용되지 않는 내용이 포함되어 있습니다.' }, 400);
  }
  if (env.TURNSTILE_SECRET_KEY) {
    const form = new FormData();
    form.append('secret', env.TURNSTILE_SECRET_KEY);
    form.append('response', String(body.turnstileToken ?? ''));
    const verify = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: form });
    const result: any = await verify.json().catch(() => ({}));
    if (!result.success) return json({ error: '자동 입력 방지 확인에 실패했습니다.' }, 403);
  }
  const ip = request.headers.get('cf-connecting-ip') ?? 'unknown';
  const ipHash = await sha256(ip + (env.COMMENT_SALT ?? 'metaspec'));
  const recent = await env.DB.prepare(
    "SELECT id FROM comments WHERE ip_hash = ? AND post_slug = ? AND created_at > datetime('now', '-30 seconds')"
  ).bind(ipHash, slug).first();
  if (recent) return json({ error: '댓글은 30초에 한 번만 작성할 수 있습니다.', retryAfter: 30 }, 429);
  await ensureVerifiedColumn(env);
  let verifiedHours: number | null = null;
  // 인증 배지는 서버 조회로 확인된 경우에만 붙인다. 클라이언트 주장값은 신뢰하지 않는다.
  if (env.STEAM_API_KEY && body.steamId && body.appId) {
      try {
        const { resolveSteamId, fetchOwnedGames } = await import('./steam-playtime');
        const steamId64 = await resolveSteamId(env, String(body.steamId));
        const games = steamId64 ? await fetchOwnedGames(env, steamId64) : null;
        const target = games?.find((g: any) => Number(g.appid) === Number(body.appId));
        verifiedHours = target ? Math.round((target.playtime_forever ?? 0) / 6) / 10 : null;
    } catch { verifiedHours = null; }
  }
  const passwordHash = await sha256(password + slug + (env.COMMENT_SALT ?? 'metaspec'));
  const safeNickname = nickname.replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const safeContent = content.replace(/</g, '&lt;').replace(/>/g, '&gt;');
  await env.DB.prepare(
    'INSERT INTO comments (post_slug, nickname, password_hash, content, ip_hash, verified_playtime_hours) VALUES (?, ?, ?, ?, ?, ?)'
  ).bind(slug, safeNickname, passwordHash, safeContent, ipHash, verifiedHours).run();
  return json({ ok: true }, 201);
}

export async function onRequestDelete({ request, env }: any) {
  if (!env.DB) return json({ error: '댓글 DB가 아직 연결되지 않았습니다.' }, 503);
  const body = await request.json().catch(() => ({}));
  const row = await env.DB.prepare('SELECT post_slug, password_hash FROM comments WHERE id = ?').bind(Number(body.id)).first();
  if (!row) return json({ error: '댓글을 찾을 수 없습니다.' }, 404);
  const hash = await sha256(String(body.password ?? '') + row.post_slug + (env.COMMENT_SALT ?? 'metaspec'));
  // 관리자 비밀번호 단독 삭제 경로는 두지 않는다. 댓글 삭제는 작성자
  // 비밀번호로만 하며, 관리자 조치는 세션 인증을 거치는 화면에서 한다.
  let diff = hash.length ^ String(row.password_hash).length;
  for (let i = 0; i < Math.max(hash.length, String(row.password_hash).length); i += 1) {
    diff |= (hash.charCodeAt(i) || 0) ^ (String(row.password_hash).charCodeAt(i) || 0);
  }
  if (diff !== 0) {
    await new Promise((resolve) => setTimeout(resolve, 400));
    return json({ error: '비밀번호가 일치하지 않습니다.' }, 403);
  }
  await env.DB.prepare('DELETE FROM comments WHERE id = ?').bind(Number(body.id)).run();
  return json({ ok: true });
}
