// 거래성 이메일 발송 추상화 (비활성 기본값).
//
// - 가입 인증·비밀번호 재설정 메일은 Supabase Auth가 보낸다. 그 템플릿은
//   docs/email/의 HTML을 대시보드에 붙여 넣는다.
// - 당첨 안내·내 데이터 내려받기 통지 같은 메타스펙 자체 메일은 이 모듈의
//   아웃박스(mail_outbox)를 거친다. MAIL_ENABLED=1과 발송 서비스 설정이
//   모두 있을 때만 실제로 나간다. 설정이 없으면 큐에 쌓지도 않는다
//   (수신자 주소를 불필요하게 보관하지 않기 위해서다).
// - 광고성 메일은 이 경로로 보내지 않는다. 수신 동의·야간 제한 등 별도
//   요건이 있어 제휴 단계에서 따로 연다.

export interface MailEnv {
  DB?: any;
  MAIL_ENABLED?: string;
  // 발송 서비스의 HTTPS JSON API 주소 (운영자가 등록한 값만 쓴다)
  MAIL_API_URL?: string;
  MAIL_API_KEY?: string;
  // 발신 주소. 예: 메타스펙 <no-reply@metaspecdaily.com>
  MAIL_FROM?: string;
}

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

const EMAIL_RE = /^[^\s@<>,;"'\\]+@[^\s@<>,;"'\\]+\.[^\s@<>,;"'\\]+$/;

export function mailConfigured(env: MailEnv): boolean {
  if (env.MAIL_ENABLED !== '1' || !env.MAIL_API_KEY || !env.MAIL_FROM) return false;
  const from = (env.MAIL_FROM ?? '').trim();
  const fromEmail = from.includes('<') ? from.slice(from.indexOf('<') + 1, from.indexOf('>')) : from;
  if (!EMAIL_RE.test(fromEmail)) return false;
  try {
    const url = new URL(env.MAIL_API_URL ?? '');
    const host = url.hostname.toLowerCase();
    const privateHost = host === 'localhost' || host.endsWith('.local')
      || /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':');
    return url.protocol === 'https:' && !url.username && !url.password && !privateHost;
  } catch {
    return false;
  }
}

function cleanHeader(value: string, max: number): string {
  // 헤더 주입 방지: 줄바꿈과 제어 문자를 제거한다.
  return value.replace(/[\r\n\u0000-\u001f\u007f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, ' ').trim().slice(0, max);
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeHttpsUrl(value: string): string {
  try {
    const url = new URL(value);
    const allowed = ['metaspecdaily.com', 'www.metaspecdaily.com'];
    return url.protocol === 'https:' && allowed.includes(url.hostname) && !url.username
      ? url.toString() : 'https://metaspecdaily.com/';
  } catch {
    return 'https://metaspecdaily.com/';
  }
}

interface TemplateInput {
  nickname?: string;
  campaignTitle?: string;
  deadline?: string;
  actionUrl: string;
}

function layout(title: string, paragraphs: string[], buttonLabel: string, actionUrl: string): { text: string; html: string } {
  const url = safeHttpsUrl(actionUrl);
  const text = [
    title,
    '',
    ...paragraphs,
    '',
    `${buttonLabel}: ${url}`,
    '',
    '메타스펙 (metaspecdaily.com)',
    '이 메일은 메타스펙 계정 활동에 대한 안내입니다. 본인이 요청하지 않았다면 무시하세요.',
  ].join('\n');
  const body = paragraphs.map((p) => `<p style="margin:0 0 14px;line-height:1.7">${escapeHtml(p)}</p>`).join('');
  const html = `<!doctype html>
<html lang="ko"><body style="margin:0;background:#f2f4f7;font-family:'Apple SD Gothic Neo','Malgun Gothic',sans-serif;color:#16191e">
<div style="max-width:560px;margin:0 auto;padding:32px 20px">
<div style="background:#ffffff;border:1px solid #e2e5ea;border-top:3px solid #ff5500;padding:28px">
<p style="margin:0 0 6px;font-size:12px;letter-spacing:.12em;color:#5b6472">METASPEC</p>
<h1 style="margin:0 0 18px;font-size:20px;line-height:1.4">${escapeHtml(title)}</h1>
${body}
<p style="margin:22px 0 0"><a href="${escapeHtml(url)}" style="display:inline-block;background:#16191e;color:#ffffff;text-decoration:none;font-weight:700;padding:12px 20px;border-radius:4px">${escapeHtml(buttonLabel)}</a></p>
<p style="margin:18px 0 0;font-size:13px;line-height:1.6;color:#5b6472">버튼이 열리지 않으면 아래 주소를 복사해 여세요.<br>${escapeHtml(url)}</p>
</div>
<p style="margin:16px 4px 0;font-size:12px;line-height:1.6;color:#5b6472">메타스펙 (metaspecdaily.com)<br>이 메일은 메타스펙 계정 활동에 대한 안내입니다. 본인이 요청하지 않았다면 무시하세요.</p>
</div></body></html>`;
  return { text, html };
}

export type MailTemplateKind = 'winner' | 'reserve_promoted' | 'data_export';

export function renderMail(kind: MailTemplateKind, input: TemplateInput): { subject: string; text: string; html: string } {
  const nickname = cleanHeader(input.nickname ?? '', 40);
  const hello = nickname ? `${nickname}님, 안녕하세요.` : '안녕하세요.';
  const campaign = cleanHeader(input.campaignTitle ?? '', 120) || '메타스펙 이벤트';
  const deadline = cleanHeader(input.deadline ?? '', 60);
  switch (kind) {
    case 'winner': {
      const title = '이벤트 당첨 안내';
      const paragraphs = [
        hello,
        `「${campaign}」 이벤트에 당첨되셨습니다.`,
        deadline
          ? `경품 발송을 위해 ${deadline}까지 이벤트 페이지에서 당첨자 정보를 제출해 주세요. 기한이 지나면 당첨이 취소되고 예비 당첨자에게 넘어갑니다.`
          : '경품 발송을 위해 이벤트 페이지에서 당첨자 정보를 제출해 주세요. 기한이 지나면 당첨이 취소되고 예비 당첨자에게 넘어갑니다.',
        '제출한 이름·연락처·주소는 경품 발송에만 쓰고 발송 뒤 30일 안에 파기합니다.',
      ];
      return { subject: `[메타스펙] ${campaign} 당첨 안내`, ...layout(title, paragraphs, '당첨자 정보 제출하기', input.actionUrl) };
    }
    case 'reserve_promoted': {
      const title = '예비 당첨자 승격 안내';
      const paragraphs = [
        hello,
        `「${campaign}」 이벤트 예비 당첨자에서 당첨자로 승격되셨습니다.`,
        deadline
          ? `경품 발송을 위해 ${deadline}까지 이벤트 페이지에서 당첨자 정보를 제출해 주세요.`
          : '경품 발송을 위해 이벤트 페이지에서 당첨자 정보를 제출해 주세요.',
        '제출한 이름·연락처·주소는 경품 발송에만 쓰고 발송 뒤 30일 안에 파기합니다.',
      ];
      return { subject: `[메타스펙] ${campaign} 당첨 안내`, ...layout(title, paragraphs, '당첨자 정보 제출하기', input.actionUrl) };
    }
    case 'data_export': {
      const title = '내 데이터 내려받기 안내';
      const paragraphs = [
        hello,
        '메타스펙 계정의 내 데이터 내려받기가 실행됐습니다.',
        '본인이 실행한 것이 아니라면 비밀번호를 바꾸고 문의해 주세요.',
      ];
      return { subject: '[메타스펙] 내 데이터 내려받기가 실행됐습니다', ...layout(title, paragraphs, '회원 설정 열기', input.actionUrl) };
    }
  }
}

export async function ensureMailSchema(env: MailEnv): Promise<boolean> {
  if (!env.DB) return false;
  try {
    await env.DB.batch([
      env.DB.prepare(`CREATE TABLE IF NOT EXISTS mail_outbox (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        dedupe_key TEXT NOT NULL UNIQUE,
        user_id TEXT,
        kind TEXT NOT NULL,
        recipient TEXT NOT NULL,
        subject TEXT NOT NULL,
        text_body TEXT NOT NULL,
        html_body TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sending','sent','failed')),
        attempts INTEGER NOT NULL DEFAULT 0,
        claimed_at TEXT,
        last_error TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        sent_at TEXT
      )`),
      env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_mail_outbox_status ON mail_outbox(status, id)'),
    ]);
    // 이전 스키마로 만든 테이블에 새 열을 보강한다.
    await env.DB.prepare('ALTER TABLE mail_outbox ADD COLUMN user_id TEXT').run().catch(() => null);
    await env.DB.prepare('ALTER TABLE mail_outbox ADD COLUMN claimed_at TEXT').run().catch(() => null);
    return true;
  } catch {
    return false;
  }
}

// 발송이 비활성이면 큐에 넣지 않고 false를 돌려준다.
export async function enqueueMail(
  env: MailEnv,
  dedupeKey: string,
  kind: MailTemplateKind,
  to: string,
  rendered: { subject: string; text: string; html: string },
  userId?: string,
): Promise<boolean> {
  if (!mailConfigured(env) || to.length > 254 || !EMAIL_RE.test(to)) return false;
  if (!(await ensureMailSchema(env))) return false;
  try {
    const result = await env.DB.prepare(
      `INSERT OR IGNORE INTO mail_outbox (dedupe_key, user_id, kind, recipient, subject, text_body, html_body)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      dedupeKey.slice(0, 200),
      userId ?? null,
      kind,
      to,
      cleanHeader(rendered.subject, 200),
      rendered.text.slice(0, 20000),
      rendered.html.slice(0, 60000),
    ).run();
    // 중복으로 무시됐으면 새로 넣은 것이 아니다.
    return Boolean(result?.meta?.changes);
  } catch {
    return false;
  }
}

// 상태가 바뀐 안내(당첨 취소·탈퇴 등)는 대기 중인 메일을 지운다.
export async function cancelQueuedMail(
  env: MailEnv,
  where: { userId?: string; dedupePrefix?: string },
): Promise<void> {
  if (!env.DB) return;
  try {
    if (where.userId) {
      await env.DB.prepare("DELETE FROM mail_outbox WHERE user_id = ? AND status IN ('pending','failed')")
        .bind(where.userId).run();
    }
    if (where.dedupePrefix) {
      await env.DB.prepare(
        "DELETE FROM mail_outbox WHERE dedupe_key LIKE ? || '%' AND status IN ('pending','failed')",
      ).bind(where.dedupePrefix).run();
    }
  } catch { /* 테이블이 아직 없으면 지울 것도 없다 */ }
}

async function sendOne(env: MailEnv, message: MailMessage, idempotencyKey: string): Promise<{ ok: boolean; error: string }> {
  try {
    const response = await fetch(env.MAIL_API_URL!, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${env.MAIL_API_KEY}`,
        'content-type': 'application/json',
        'idempotency-key': idempotencyKey.slice(0, 200),
      },
      redirect: 'error',
      body: JSON.stringify({
        from: cleanHeader(env.MAIL_FROM!, 200),
        to: message.to,
        subject: cleanHeader(message.subject, 200),
        text: message.text,
        html: message.html,
      }),
      signal: AbortSignal.timeout(10000),
    });
    if (response.ok) return { ok: true, error: '' };
    // 응답 본문은 수신자 정보를 담을 수 있어 기록하지 않는다.
    return { ok: false, error: `provider_http_${response.status}` };
  } catch {
    return { ok: false, error: 'provider_unreachable' };
  }
}

export interface MailFlushResult {
  configured: boolean;
  sent: number;
  failed: number;
  pending: number;
}

// 관리자 수동 실행 전용. 한 번에 최대 20건, 건당 최대 5회 시도한다.
// 보낸 메일은 본문을 지우고 30일 뒤 행을 파기한다. 실패 행은 90일 뒤 파기한다.
async function purgeMailOutbox(env: MailEnv): Promise<void> {
  if (!env.DB) return;
  await env.DB.prepare(
    `DELETE FROM mail_outbox
     WHERE (status = 'sent' AND sent_at < datetime('now', '-30 days'))
        OR (status = 'failed' AND created_at < datetime('now', '-90 days'))
        OR (status = 'pending' AND created_at < datetime('now', '-30 days'))`,
  ).run().catch(() => null);
}

export async function flushMailOutbox(env: MailEnv, options: { limit?: number } = {}): Promise<MailFlushResult> {
  if (!(await ensureMailSchema(env))) {
    return { configured: false, sent: 0, failed: 0, pending: 0 };
  }
  // 파기는 발송 설정이 꺼져 있어도 돈다. 대기 메일도 30일이 지나면 지운다.
  await purgeMailOutbox(env);
  if (!mailConfigured(env)) {
    return { configured: false, sent: 0, failed: 0, pending: 0 };
  }
  // 이전 실행이 중간에 끊겨 sending에 남은 행만 되돌린다. 리스(claimed_at)
  // 기준이라 지금 발송 중인 행을 다른 실행이 가로채지 않는다.
  await env.DB.prepare(
    "UPDATE mail_outbox SET status = 'pending', claimed_at = NULL WHERE status = 'sending' AND (claimed_at IS NULL OR claimed_at < datetime('now', '-10 minutes'))",
  ).run().catch(() => null);

  const rows = await env.DB.prepare(
    "SELECT id, dedupe_key, recipient, subject, text_body, html_body, attempts FROM mail_outbox WHERE status = 'pending' ORDER BY id LIMIT ?",
  ).bind(Math.max(1, Math.min(20, Math.floor(options.limit ?? 20)))).all();
  let sent = 0;
  let failed = 0;
  for (const row of rows.results ?? []) {
    const claimed = await env.DB.prepare(
      "UPDATE mail_outbox SET status = 'sending', claimed_at = datetime('now'), attempts = attempts + 1 WHERE id = ? AND status = 'pending'",
    ).bind(row.id).run();
    if (!claimed?.meta?.changes) continue;
    const result = await sendOne(env, {
      to: String(row.recipient),
      subject: String(row.subject),
      text: String(row.text_body),
      html: String(row.html_body),
    }, String(row.dedupe_key));
    if (result.ok) {
      sent += 1;
      await env.DB.prepare(
        `UPDATE mail_outbox SET status = 'sent', sent_at = datetime('now'), claimed_at = NULL,
           recipient = '', subject = '', text_body = '', html_body = '', last_error = ''
         WHERE id = ? AND status = 'sending'`,
      ).bind(row.id).run();
    } else {
      failed += 1;
      const exhausted = Number(row.attempts) + 1 >= 5;
      await env.DB.prepare(
        "UPDATE mail_outbox SET status = ?, claimed_at = NULL, last_error = ? WHERE id = ? AND status = 'sending'",
      ).bind(exhausted ? 'failed' : 'pending', result.error, row.id).run();
    }
  }
  const pendingRow = await env.DB.prepare(
    "SELECT COUNT(*) AS total FROM mail_outbox WHERE status IN ('pending','sending')",
  ).first();
  return { configured: true, sent, failed, pending: Number(pendingRow?.total ?? 0) };
}

export async function mailOutboxCounts(env: MailEnv): Promise<Record<string, number> | null> {
  if (!env.DB) return null;
  const exists = await env.DB.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'mail_outbox'",
  ).first().catch(() => null);
  if (!exists) return { pending: 0, sending: 0, sent: 0, failed: 0 };
  await purgeMailOutbox(env);
  const rows = await env.DB.prepare(
    'SELECT status, COUNT(*) AS total FROM mail_outbox GROUP BY status',
  ).all();
  const counts: Record<string, number> = { pending: 0, sending: 0, sent: 0, failed: 0 };
  for (const row of rows.results ?? []) counts[String(row.status)] = Number(row.total ?? 0);
  return counts;
}
