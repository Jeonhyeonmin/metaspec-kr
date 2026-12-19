// 무로그인 투표의 중복 방지: 원본 IP는 저장하지 않고 솔트 해시만 남긴다.
// 기존 행(ip_hash NULL)은 집계에서 지우지 않으며, 새 표부터 1인 1표로 묶는다.
export interface VoterEnv { COMMENT_SALT?: string; VOTE_SALT?: string }

export async function voterHash(request: Request, env: VoterEnv): Promise<string> {
  const ip = request.headers.get('cf-connecting-ip') ?? 'unknown';
  const salt = env.VOTE_SALT ?? env.COMMENT_SALT ?? 'metaspec-vote';
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${ip}:${salt}`));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const IDENT = /^[a-z_]+$/;

/** 테이블이 이미 있는 운영 DB에도 ip_hash와 부분 유니크 인덱스를 멱등하게 붙인다. */
export async function ensureVoterColumn(db: D1Database, table: string, uniqueColumns: string[]) {
  if (!IDENT.test(table) || uniqueColumns.some((c) => !IDENT.test(c))) throw new Error('invalid vote table');
  try { await db.prepare(`ALTER TABLE ${table} ADD COLUMN ip_hash TEXT`).run(); } catch { /* 이미 있으면 무시 */ }
  const cols = [...uniqueColumns, 'ip_hash'].join(', ');
  await db.prepare(
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_${table}_voter ON ${table} (${cols}) WHERE ip_hash IS NOT NULL`,
  ).run();
}
