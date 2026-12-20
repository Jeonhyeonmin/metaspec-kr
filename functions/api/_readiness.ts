// 출시 전 점검·운영 상태 집계 (관리자 전용 응답에 넣는다).
//
// 보안 원칙:
// - 환경 변수 값, 길이, 접두사 등 비밀을 추측할 단서는 응답에 넣지 않는다.
//   설정 여부와 형식 충족 여부만 boolean으로 보여준다.
// - 이 모듈은 상태를 읽기만 한다. AUTH_ENABLED를 켜거나 회원 기능을
//   여는 경로는 만들지 않는다. 설정이 모두 갖춰져도 끝단 시험과 방침
//   고지 같은 수동 확인이 남았음을 함께 표시한다.
// - 소셜 로그인은 연령·동의 검사를 우회할 수 있어 비활성이 기본이다.
//   SOCIAL_LOGIN_ENABLED를 켜도 구현이 없으므로 열리지 않고, 점검에서
//   차단 항목으로 드러난다.
import { mailConfigured, type MailEnv } from './_mail.ts';

export interface ReadinessEnv extends MailEnv {
  DB?: any;
  EDITORIAL_DB?: any;
  MEDIA?: any;
  AUTH_ENABLED?: string;
  SUPABASE_URL?: string;
  SUPABASE_ANON_KEY?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
  AUTH_SIGNUP_PROOF_SECRET?: string;
  AUTH_RATE_LIMIT_SECRET?: string;
  WINNER_INFO_KEY?: string;
  ADMIN_PASSWORD?: string;
  ADMIN_SESSION_SECRET?: string;
  ADMIN_TOTP_SECRET?: string;
  OPS_CRON_SECRET?: string;
  SOCIAL_LOGIN_ENABLED?: string;
}

export type ReadinessState = 'ready' | 'missing' | 'warning' | 'disabled';

export interface ReadinessCheck {
  id: string;
  label: string;
  state: ReadinessState;
  required: boolean;
  detail: string;
}

const REQUIRED_TABLES = [
  'auth_rate_limits',
  'portal_posts',
  'portal_comments',
  'portal_reactions',
  'portal_reports',
  'campaigns',
  'campaign_entries',
  'portal_admin_actions',
  'campaign_draws',
  'campaign_winners',
  'winner_info',
  'portal_media',
  'member_interest_games',
  'member_notifications',
  'admin_login_limits',
  'admin_totp_used',
  'privacy_requests',
  'member_privacy_controls',
  'mail_outbox',
] as const;

function present(value: unknown): boolean {
  return typeof value === 'string' && value.trim().length > 0;
}

function strongSecret(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const text = value.trim();
  return text.length >= 32 && new Set(text).size >= 8;
}

function supabaseUrlOk(value: unknown): boolean {
  try {
    const url = new URL(String(value ?? ''));
    return url.protocol === 'https:'
      && url.hostname.endsWith('.supabase.co')
      && !url.username
      && !url.password
      && (url.pathname === '/' || url.pathname === '');
  } catch {
    return false;
  }
}

function winnerKeyOk(value: unknown): boolean {
  if (!present(value)) return false;
  try {
    const bytes = atob(String(value).trim());
    return bytes.length === 32 && new Set(bytes).size >= 8;
  } catch {
    return false;
  }
}

function totpSecretOk(value: unknown): boolean {
  // base32 128비트 이상. 값 자체는 응답에 넣지 않는다.
  return typeof value === 'string'
    && /^[A-Z2-7]+=*$/i.test(value.trim().replace(/\s+/g, ''))
    && value.trim().replace(/[\s=]+/g, '').length >= 26;
}

function check(
  id: string,
  label: string,
  ok: boolean,
  required: boolean,
  readyDetail: string,
  missingDetail: string,
): ReadinessCheck {
  return {
    id,
    label,
    state: ok ? 'ready' : 'missing',
    required,
    detail: ok ? readyDetail : missingDetail,
  };
}

async function tableNames(env: ReadinessEnv): Promise<Set<string> | null> {
  if (!env.DB) return null;
  try {
    const rows = await env.DB.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table'",
    ).all();
    return new Set((rows.results ?? []).map((row: any) => String(row.name)));
  } catch {
    return null;
  }
}

async function safeCount(env: ReadinessEnv, tables: Set<string> | null, table: string, sql: string): Promise<number | null> {
  if (!env.DB || !tables?.has(table)) return null;
  try {
    const row = await env.DB.prepare(sql).first();
    const value = Number(row?.total ?? 0);
    return Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

export async function launchReadiness(env: ReadinessEnv) {
  const tables = await tableNames(env);
  const missingTables = tables
    ? REQUIRED_TABLES.filter((name) => !tables.has(name))
    : [...REQUIRED_TABLES];
  const adminSessionDistinct = present(env.ADMIN_SESSION_SECRET)
    && env.ADMIN_SESSION_SECRET !== env.ADMIN_PASSWORD;
  const socialRequested = env.SOCIAL_LOGIN_ENABLED === '1';

  const checks: ReadinessCheck[] = [
    check('portal_db', '커뮤니티 D1 바인딩', Boolean(env.DB), true,
      'DB 바인딩이 있습니다.', 'Cloudflare Pages DB 바인딩이 없습니다.'),
    check('editorial_db', '편집 D1 바인딩', Boolean(env.EDITORIAL_DB), false,
      'EDITORIAL_DB 바인딩이 있습니다.', '편집 기능용 EDITORIAL_DB 바인딩이 없습니다.'),
    check('supabase_url', 'Supabase 프로젝트 주소', supabaseUrlOk(env.SUPABASE_URL), true,
      'Supabase HTTPS 주소 형식입니다.', 'SUPABASE_URL이 없거나 형식이 올바르지 않습니다.'),
    check('supabase_anon', 'Supabase anon 키', present(env.SUPABASE_ANON_KEY), true,
      '서버 환경 변수에 등록돼 있습니다.', 'SUPABASE_ANON_KEY가 없습니다.'),
    check('supabase_service', 'Supabase service_role 키', present(env.SUPABASE_SERVICE_ROLE_KEY), true,
      '서버 환경 변수에 등록돼 있습니다.', 'SUPABASE_SERVICE_ROLE_KEY가 없습니다.'),
    check('turnstile', 'Turnstile 비밀 키', present(env.TURNSTILE_SECRET_KEY), true,
      '서버 환경 변수에 등록돼 있습니다.', 'TURNSTILE_SECRET_KEY가 없습니다.'),
    check('signup_proof', '가입 서명 비밀값', strongSecret(env.AUTH_SIGNUP_PROOF_SECRET), true,
      '32자 이상으로 등록돼 있습니다. Supabase 훅의 값과 같은지는 끝단 시험에서 확인합니다.',
      'AUTH_SIGNUP_PROOF_SECRET가 없거나 32자 미만입니다.'),
    {
      id: 'rate_limit_secret',
      label: '속도 제한 비밀값',
      state: !present(env.AUTH_RATE_LIMIT_SECRET)
        ? 'warning'
        : strongSecret(env.AUTH_RATE_LIMIT_SECRET) ? 'ready' : 'missing',
      required: false,
      detail: !present(env.AUTH_RATE_LIMIT_SECRET)
        ? '선택 항목입니다. 없으면 service_role 키를 파생 재료로 씁니다.'
        : strongSecret(env.AUTH_RATE_LIMIT_SECRET)
          ? '32자 이상으로 등록돼 있습니다.'
          : 'AUTH_RATE_LIMIT_SECRET가 32자 미만입니다.',
    },
    check('winner_key', '당첨자 정보 암호화 키', winnerKeyOk(env.WINNER_INFO_KEY), true,
      'base64 32바이트 형식입니다.', 'WINNER_INFO_KEY가 없거나 base64 32바이트가 아닙니다.'),
    check('admin_password', '관리자 비밀번호', present(env.ADMIN_PASSWORD), true,
      '등록돼 있습니다.', 'ADMIN_PASSWORD가 없습니다.'),
    check('admin_totp', '관리자 2단계 인증', totpSecretOk(env.ADMIN_TOTP_SECRET), true,
      'base32 128비트 이상 형식입니다.', 'ADMIN_TOTP_SECRET가 없거나 형식이 올바르지 않습니다.'),
    check('admin_session_secret', '관리자 세션 서명 키', strongSecret(env.ADMIN_SESSION_SECRET) && adminSessionDistinct, true,
      '비밀번호와 다른 32자 이상 값입니다.',
      'ADMIN_SESSION_SECRET가 없거나 32자 미만이거나 관리자 비밀번호와 같습니다.'),
    check('mail', '거래성 메일 발송', mailConfigured(env), true,
      'MAIL_ENABLED와 발송 서비스 설정이 갖춰졌습니다.',
      'MAIL_ENABLED·MAIL_API_URL·MAIL_API_KEY·MAIL_FROM 중 빠진 설정이 있습니다.'),
    check('ops_cron', '운영 크론 비밀값', strongSecret(env.OPS_CRON_SECRET), true,
      '32자 이상으로 등록돼 있습니다. GitHub Secrets의 값과 같은지는 실행 기록으로 확인합니다.',
      'OPS_CRON_SECRET가 없거나 32자 미만입니다. 메일 자동 발송 크론이 돌지 않습니다.'),
    check('media_r2', '갤러리 R2 바인딩', Boolean(env.MEDIA && typeof env.MEDIA.put === 'function' && typeof env.MEDIA.get === 'function'), true,
      'MEDIA 바인딩이 있습니다.', 'R2 MEDIA 바인딩이 없어 갤러리 업로드가 막혀 있습니다.'),
    {
      id: 'portal_schema',
      label: '포털 D1 스키마',
      state: tables && missingTables.length === 0 ? 'ready' : 'missing',
      required: true,
      detail: tables && missingTables.length === 0
        ? `필수 테이블 ${REQUIRED_TABLES.length}개가 있습니다.`
        : `없는 테이블: ${missingTables.join(', ')}`,
    },
    (() => {
      const secrets = [
        env.AUTH_SIGNUP_PROOF_SECRET,
        env.AUTH_RATE_LIMIT_SECRET,
        env.ADMIN_SESSION_SECRET,
        env.OPS_CRON_SECRET,
        env.SUPABASE_SERVICE_ROLE_KEY,
      ].filter((value): value is string => typeof value === 'string' && value.trim().length > 0);
      const separated = new Set(secrets).size === secrets.length
        && (!env.SUPABASE_ANON_KEY || env.SUPABASE_ANON_KEY !== env.SUPABASE_SERVICE_ROLE_KEY);
      return {
        id: 'secret_separation',
        label: '비밀값 분리',
        state: separated ? 'ready' : 'missing',
        required: true,
        detail: separated
          ? '가입 서명·세션·크론·서버 전용 키가 서로 다릅니다.'
          : '같은 비밀값을 여러 용도로 재사용하고 있습니다. 용도마다 다른 값을 등록하세요.',
      } as ReadinessCheck;
    })(),
    {
      id: 'social_login',
      label: '소셜 로그인',
      state: socialRequested ? 'warning' : 'disabled',
      required: false,
      detail: socialRequested
        ? 'SOCIAL_LOGIN_ENABLED가 켜져 있지만 소셜 로그인은 구현되지 않아 열리지 않습니다. 연령·동의 검사를 붙이기 전에는 끄세요.'
        : '앱 경로 없음 · Supabase 제공자 상태는 이 점검에서 확인할 수 없습니다. 대시보드에서 제공자를 켜지 마세요.',
    },
    {
      id: 'auth_flag',
      label: '회원 기능 개방 플래그',
      state: env.AUTH_ENABLED === '1' ? 'warning' : 'disabled',
      required: false,
      detail: env.AUTH_ENABLED === '1'
        ? 'AUTH_ENABLED가 켜져 있습니다. 아래 차단 항목이 있으면 즉시 끄세요.'
        : 'AUTH_ENABLED가 꺼져 있어 회원 기능이 열리지 않습니다.',
    },
  ];

  const requiredChecks = checks.filter((item) => item.required);
  const readyRequired = requiredChecks.filter((item) => item.state === 'ready').length;
  const blockers = checks
    .filter((item) => item.required && item.state !== 'ready')
    .map((item) => item.label);
  if (socialRequested) blockers.push('소셜 로그인 비활성 유지');
  const configReady = blockers.length === 0;
  const memberOpen = env.AUTH_ENABLED === '1' && configReady;
  const misconfiguredOpen = env.AUTH_ENABLED === '1' && !configReady;

  const operations = {
    openReports: await safeCount(env, tables, 'portal_reports',
      "SELECT COUNT(*) AS total FROM portal_reports WHERE status = 'open'"),
    privacyOpen: await safeCount(env, tables, 'privacy_requests',
      "SELECT COUNT(*) AS total FROM privacy_requests WHERE status IN ('received','in_progress')"),
    privacyOverdue: await safeCount(env, tables, 'privacy_requests',
      "SELECT COUNT(*) AS total FROM privacy_requests WHERE status IN ('received','in_progress') AND due_at < datetime('now')"),
    mailPending: await safeCount(env, tables, 'mail_outbox',
      "SELECT COUNT(*) AS total FROM mail_outbox WHERE status IN ('pending','sending')"),
    mailFailed: await safeCount(env, tables, 'mail_outbox',
      "SELECT COUNT(*) AS total FROM mail_outbox WHERE status = 'failed'"),
    campaignsOpen: await safeCount(env, tables, 'campaigns',
      "SELECT COUNT(*) AS total FROM campaigns WHERE status = 'open'"),
    campaignsDraft: await safeCount(env, tables, 'campaigns',
      "SELECT COUNT(*) AS total FROM campaigns WHERE status = 'draft'"),
    drawsFrozen: await safeCount(env, tables, 'campaign_draws',
      "SELECT COUNT(*) AS total FROM campaign_draws WHERE status = 'frozen'"),
    winnersAwaitingInfo: await safeCount(env, tables, 'campaign_winners',
      "SELECT COUNT(*) AS total FROM campaign_winners WHERE status = 'selected'"),
    posts7d: await safeCount(env, tables, 'portal_posts',
      "SELECT COUNT(*) AS total FROM portal_posts WHERE created_at >= datetime('now', '-7 days') AND status != 'deleted'"),
    comments7d: await safeCount(env, tables, 'portal_comments',
      "SELECT COUNT(*) AS total FROM portal_comments WHERE created_at >= datetime('now', '-7 days') AND status != 'deleted'"),
  };

  return {
    state: misconfiguredOpen
      ? 'misconfigured_open'
      : memberOpen
        ? 'open'
        : configReady
          ? 'config_ready_manual_checks'
          : 'preparing',
    configReady,
    memberOpen,
    authEnabled: env.AUTH_ENABLED === '1',
    requiredReady: readyRequired,
    requiredTotal: requiredChecks.length,
    percent: requiredChecks.length
      ? Math.round((readyRequired / requiredChecks.length) * 100)
      : 0,
    blockers,
    checks,
    operations,
    manualChecks: [
      '실제 계정 가입 → 인증 메일 → 콜백 → 로그인 → 비밀번호 재설정 끝단 시험',
      'Supabase 공개 API 직접 가입 거부와 거부 안내 문구 확인',
      '공개 키와 타인 토큰으로 profiles·consents·age_checks 조회·수정·삭제 불가(RLS) 시험',
      '개인정보 보호책임자 실명·연락처와 국외 이전 항목을 방침에 확정',
      '발신 도메인 SPF·DKIM·DMARC와 자체 SMTP 발송 확인',
      '백업 복구 시험과 복원 뒤 탈퇴·삭제·처리정지 재적용 확인',
      '관리자 2단계 인증 코드 재사용 거부와 옛 세션 무효 확인',
    ],
  };
}
