// 회원 게시판·캠페인 공통 로직.
// 회원 원본은 Supabase, 활동 데이터는 D1이다. 쓰기는 이메일 인증 회원만 가능하고
// 화면 숨김이 아니라 requireMember로 서버에서 강제한다.
import { authConfigured, json, sessionHeaders, type AuthEnv, type MemberSession } from '../auth/_lib';
import { richBodyPlainText } from './_rich';
import { BADGE_CATALOG, badgeImagePath, evaluateBadges, type BadgeState, type BadgeStats } from '../../../src/lib/badge-catalog';
export type { BadgeState } from '../../../src/lib/badge-catalog';

export type PortalEnv = AuthEnv;

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS portal_posts (
    id INTEGER PRIMARY KEY AUTOINCREMENT, author_id TEXT, author_nickname TEXT NOT NULL,
    game_slug TEXT, game_name TEXT, type TEXT NOT NULL DEFAULT 'board' CHECK (type IN ('board','gallery')),
    category TEXT NOT NULL DEFAULT 'free' CHECK (category IN ('free','question','guide','discussion','info','gallery')), title TEXT NOT NULL, body TEXT NOT NULL,
    image_url TEXT, image_width INTEGER, image_height INTEGER,
    image_count INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('published','hidden','deleted')),
    view_count INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')))`,
  'CREATE INDEX IF NOT EXISTS idx_portal_posts_list ON portal_posts(status, type, category, id DESC)',
  'CREATE INDEX IF NOT EXISTS idx_portal_posts_game ON portal_posts(status, game_slug, id DESC)',
  `CREATE TABLE IF NOT EXISTS portal_comments (
    id INTEGER PRIMARY KEY AUTOINCREMENT, post_id INTEGER NOT NULL, parent_id INTEGER,
    author_id TEXT, author_nickname TEXT NOT NULL, body TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'published',
    created_at TEXT NOT NULL DEFAULT (datetime('now')))`,
  'CREATE INDEX IF NOT EXISTS idx_portal_comments_post ON portal_comments(post_id, status, id)',
  `CREATE TABLE IF NOT EXISTS portal_reactions (
    post_id INTEGER NOT NULL, user_id TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')), PRIMARY KEY (post_id, user_id))`,
  `CREATE TABLE IF NOT EXISTS portal_reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT, target_type TEXT NOT NULL CHECK (target_type IN ('post','comment')), target_id INTEGER NOT NULL,
    reporter_id TEXT, reason TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved','rejected')),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(target_type, target_id, reporter_id))`,
  `CREATE TABLE IF NOT EXISTS campaigns (
    id INTEGER PRIMARY KEY AUTOINCREMENT, slug TEXT NOT NULL UNIQUE, kind TEXT NOT NULL CHECK (kind IN ('preregistration','event')),
    title TEXT NOT NULL, game_slug TEXT, game_name TEXT, description TEXT NOT NULL DEFAULT '',
    reward TEXT NOT NULL DEFAULT '', official_url TEXT, starts_at TEXT, ends_at TEXT,
    minimum_age INTEGER NOT NULL DEFAULT 14 CHECK (minimum_age BETWEEN 14 AND 19), status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','open','closed')),
    created_at TEXT NOT NULL DEFAULT (datetime('now')))`,
  `CREATE TABLE IF NOT EXISTS campaign_entries (
    campaign_id INTEGER NOT NULL, user_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'entered' CHECK (status IN ('entered','cancelled','invalid')),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (campaign_id, user_id))`,
  `CREATE TABLE IF NOT EXISTS portal_admin_actions (
    id INTEGER PRIMARY KEY AUTOINCREMENT, admin_sub TEXT NOT NULL,
    action TEXT NOT NULL, target_type TEXT NOT NULL, target_id TEXT NOT NULL,
    detail TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT (datetime('now')))`,
  'CREATE INDEX IF NOT EXISTS idx_portal_admin_actions_created ON portal_admin_actions(created_at DESC, id DESC)',
  'CREATE INDEX IF NOT EXISTS idx_portal_reports_open ON portal_reports(status, target_type, target_id, id DESC)',
  // 이벤트 추첨: 동결-실행 2단계. 응모자 해시와 시드 해시를 먼저 남기고
  // 실행 뒤 시드를 공개해 결과를 재현할 수 있게 한다. 재추첨은 사유와 함께
  // 새 attempt로 남고 이전 시도는 superseded로 보존된다.
  `CREATE TABLE IF NOT EXISTS campaign_draws (
    id INTEGER PRIMARY KEY AUTOINCREMENT, campaign_id INTEGER NOT NULL, attempt_no INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL DEFAULT 'frozen' CHECK (status IN ('frozen','drawn','superseded','cancelled')),
    entrant_count INTEGER NOT NULL, entrant_hash TEXT NOT NULL, entrant_tokens TEXT NOT NULL DEFAULT '[]', seed TEXT NOT NULL, seed_hash TEXT NOT NULL,
    winner_count INTEGER NOT NULL, reserve_count INTEGER NOT NULL DEFAULT 0,
    redraw_reason TEXT, frozen_at TEXT NOT NULL DEFAULT (datetime('now')), drawn_at TEXT,
    UNIQUE(campaign_id, attempt_no))`,
  `CREATE TABLE IF NOT EXISTS campaign_winners (
    id INTEGER PRIMARY KEY AUTOINCREMENT, draw_id INTEGER NOT NULL, campaign_id INTEGER NOT NULL,
    user_id TEXT NOT NULL, nickname TEXT NOT NULL DEFAULT '', rank INTEGER NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('winner','reserve')),
    status TEXT NOT NULL DEFAULT 'selected' CHECK (status IN ('selected','reserve','info_submitted','forfeited','expired','completed')),
    info_deadline_at TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')), UNIQUE(draw_id, user_id))`,
  "CREATE UNIQUE INDEX IF NOT EXISTS idx_campaign_draws_active ON campaign_draws(campaign_id) WHERE status IN ('frozen','drawn')",
  'CREATE INDEX IF NOT EXISTS idx_campaign_winners_campaign ON campaign_winners(campaign_id, draw_id, rank)',
  'CREATE INDEX IF NOT EXISTS idx_campaign_winners_user ON campaign_winners(user_id, id DESC)',
  // 당첨자 정보는 평문으로 두지 않는다. AES-GCM 암호문만 저장하고
  // 보관 기한이 지나면 암호문 자체를 지운다(purged_at).
  `CREATE TABLE IF NOT EXISTS winner_info (
    winner_id INTEGER PRIMARY KEY, ciphertext TEXT, iv TEXT, key_version INTEGER NOT NULL DEFAULT 1,
    consent_version TEXT NOT NULL DEFAULT '', submitted_at TEXT NOT NULL DEFAULT (datetime('now')), purge_after TEXT NOT NULL, purged_at TEXT)`,
  // 갤러리 업로드: R2 바인딩(MEDIA)이 있을 때만 열린다. 게시글에 붙지 않은
  // 파일은 고아로 보고 정리 대상이 된다.
  `CREATE TABLE IF NOT EXISTS portal_media (
    id INTEGER PRIMARY KEY AUTOINCREMENT, owner_id TEXT NOT NULL, public_token TEXT NOT NULL UNIQUE, r2_key TEXT NOT NULL UNIQUE,
    content_type TEXT NOT NULL, size INTEGER NOT NULL, width INTEGER, height INTEGER,
    status TEXT NOT NULL DEFAULT 'uploaded' CHECK (status IN ('uploaded','attached','deleted')),
    post_id INTEGER, created_at TEXT NOT NULL DEFAULT (datetime('now')))`,
  'CREATE INDEX IF NOT EXISTS idx_portal_media_owner ON portal_media(owner_id, status, id DESC)',
  `CREATE TABLE IF NOT EXISTS member_profile_images (
    user_id TEXT PRIMARY KEY, public_token TEXT NOT NULL UNIQUE, r2_key TEXT NOT NULL UNIQUE,
    content_type TEXT NOT NULL, size INTEGER NOT NULL, width INTEGER, height INTEGER,
    updated_at TEXT NOT NULL DEFAULT (datetime('now')))`,
  `CREATE TABLE IF NOT EXISTS member_profile_covers (
    user_id TEXT PRIMARY KEY, public_token TEXT NOT NULL UNIQUE, r2_key TEXT NOT NULL UNIQUE,
    content_type TEXT NOT NULL, size INTEGER NOT NULL, width INTEGER, height INTEGER,
    updated_at TEXT NOT NULL DEFAULT (datetime('now')))`,
  // 관심 게임 회원 동기화와 출시 알림 신청. 이메일은 복사하지 않고
  // 사이트 안 알림만 만든다. 메일 발송은 발송 서비스 연결 뒤 별도 동의로 연다.
  `CREATE TABLE IF NOT EXISTS member_interest_games (
    user_id TEXT NOT NULL, game_slug TEXT NOT NULL, game_name TEXT NOT NULL DEFAULT '',
    release_alert INTEGER NOT NULL DEFAULT 0 CHECK (release_alert IN (0,1)),
    alert_enabled_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (user_id, game_slug))`,
  'CREATE INDEX IF NOT EXISTS idx_member_interest_user ON member_interest_games(user_id, updated_at DESC)',
  `CREATE TABLE IF NOT EXISTS member_notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('comment','reply','release')),
    title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '', href TEXT NOT NULL,
    dedupe_key TEXT NOT NULL, read_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(user_id, dedupe_key))`,
  'CREATE INDEX IF NOT EXISTS idx_member_notifications_user ON member_notifications(user_id, read_at, id DESC)',
  // 개인정보 권리 요구(열람·정정·삭제·처리정지)와 처리정지 상태.
  // 요구 본문은 본인과 관리자만 본다. 이메일 원문은 복사하지 않는다.
  `CREATE TABLE IF NOT EXISTS privacy_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, nickname TEXT NOT NULL DEFAULT '',
    type TEXT NOT NULL CHECK (type IN ('access','correction','deletion','restriction','restriction_release')),
    detail TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'received' CHECK (status IN ('received','in_progress','completed','rejected')),
    admin_note TEXT NOT NULL DEFAULT '', due_at TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')), resolved_at TEXT)`,
  'CREATE INDEX IF NOT EXISTS idx_privacy_requests_user ON privacy_requests(user_id, id DESC)',
  'CREATE INDEX IF NOT EXISTS idx_privacy_requests_open ON privacy_requests(status, due_at, id)',
  'CREATE UNIQUE INDEX IF NOT EXISTS idx_privacy_requests_open_unique ON privacy_requests(user_id, type) WHERE status IN (\'received\',\'in_progress\')',
  `CREATE TABLE IF NOT EXISTS member_privacy_controls (
    user_id TEXT PRIMARY KEY,
    processing_restricted INTEGER NOT NULL DEFAULT 0 CHECK (processing_restricted IN (0,1)),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')))`,
  // 공개 프로필 소개. 본인이 직접 적은 소개·링크·커버만 담고
  // 이메일·연령·동의 같은 개인정보는 복사하지 않는다.
  `CREATE TABLE IF NOT EXISTS member_public_profiles (
    user_id TEXT PRIMARY KEY,
    bio TEXT NOT NULL DEFAULT '',
    link_url TEXT NOT NULL DEFAULT '',
    link_label TEXT NOT NULL DEFAULT '',
    cover_style TEXT NOT NULL DEFAULT 'charcoal',
    qa_current_game TEXT NOT NULL DEFAULT '',
    qa_waiting_game TEXT NOT NULL DEFAULT '',
    qa_platform TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT (datetime('now')))`,
  // 레벨·XP: 활동에서 파생되는 이벤트를 고유 키로 저장한다. 같은 활동은
  // 한 번만 쌓이고, 글·댓글이 지워지면 동기화 때 이벤트도 함께 빠진다.
  `CREATE TABLE IF NOT EXISTS member_xp_events (
    event_key TEXT PRIMARY KEY, user_id TEXT NOT NULL, kind TEXT NOT NULL,
    xp INTEGER NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')))`,
  'CREATE INDEX IF NOT EXISTS idx_member_xp_user ON member_xp_events(user_id, kind)',
  // 뱃지 카탈로그: 뱃지 정의(이름·조건·메달 이미지·등급·순서)의 원본.
  // 코드의 BADGE_DEFS는 시드와 획득 판정 규칙이고, 화면 표시는 이 표를 따른다.
  `CREATE TABLE IF NOT EXISTS badge_catalog (
    badge_key TEXT PRIMARY KEY, name TEXT NOT NULL, condition TEXT NOT NULL,
    image_path TEXT NOT NULL, rarity TEXT NOT NULL DEFAULT '일반',
    category TEXT NOT NULL DEFAULT '종합', description TEXT NOT NULL DEFAULT '',
    xp INTEGER NOT NULL DEFAULT 0, icon TEXT NOT NULL DEFAULT 'star',
    sort_order INTEGER NOT NULL DEFAULT 0, is_active INTEGER NOT NULL DEFAULT 1
      CHECK (is_active IN (0,1)),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')))`,
  `CREATE TABLE IF NOT EXISTS member_badges (
    user_id TEXT NOT NULL, badge_key TEXT NOT NULL,
    earned_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (user_id, badge_key))`,
  'CREATE INDEX IF NOT EXISTS idx_member_badges_key ON member_badges(badge_key)',
  // 방명록: 플레인 텍스트만 저장하고 화면에서도 텍스트로만 그린다.
  `CREATE TABLE IF NOT EXISTS member_guestbook (
    id INTEGER PRIMARY KEY AUTOINCREMENT, owner_id TEXT NOT NULL,
    author_id TEXT, author_nickname TEXT NOT NULL, body TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('published','deleted')),
    created_at TEXT NOT NULL DEFAULT (datetime('now')))`,
  'CREATE INDEX IF NOT EXISTS idx_member_guestbook_owner ON member_guestbook(owner_id, status, id DESC)',
  'CREATE INDEX IF NOT EXISTS idx_member_guestbook_author ON member_guestbook(author_id, created_at DESC)',
  // 팔로우: 관계 한 쌍은 한 행만. 닉네임은 목록 표시용 복사본이다.
  `CREATE TABLE IF NOT EXISTS member_follows (
    follower_id TEXT NOT NULL, following_id TEXT NOT NULL,
    follower_nickname TEXT NOT NULL DEFAULT '', following_nickname TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (follower_id, following_id),
    CHECK (follower_id <> following_id))`,
  'CREATE INDEX IF NOT EXISTS idx_member_follows_following ON member_follows(following_id, created_at DESC)',
  'CREATE INDEX IF NOT EXISTS idx_member_follows_follower ON member_follows(follower_id, created_at DESC)',  // 메타스펙 코인·퀘스트·상점. 잔액은 장부와 함께 움직이고 음수가 될 수 없다.
  `CREATE TABLE IF NOT EXISTS coin_balances (
    user_id TEXT PRIMARY KEY, balance INTEGER NOT NULL DEFAULT 0 CHECK (balance >= 0),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')))`,
  `CREATE TABLE IF NOT EXISTS coin_ledger (
    id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL,
    amount INTEGER NOT NULL, balance_after INTEGER NOT NULL,
    kind TEXT NOT NULL, ref_key TEXT NOT NULL UNIQUE, memo TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now')))`,
  'CREATE INDEX IF NOT EXISTS idx_coin_ledger_user ON coin_ledger(user_id, id DESC)',
  `CREATE TABLE IF NOT EXISTS quests (
    id INTEGER PRIMARY KEY AUTOINCREMENT, slug TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
    metric TEXT NOT NULL, target INTEGER NOT NULL CHECK (target > 0),
    reward INTEGER NOT NULL CHECK (reward >= 0),
    starts_at TEXT, ends_at TEXT,
    partner_name TEXT NOT NULL DEFAULT '', partner_image TEXT NOT NULL DEFAULT '',
    partner_url TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('draft','open','closed')),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')))`,
  `CREATE TABLE IF NOT EXISTS quest_claims (
    quest_id INTEGER NOT NULL, user_id TEXT NOT NULL,
    claimed_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (quest_id, user_id))`,
  `CREATE TABLE IF NOT EXISTS member_checkins (
    user_id TEXT NOT NULL, day TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (user_id, day))`,
  `CREATE TABLE IF NOT EXISTS member_items (
    user_id TEXT NOT NULL, item_key TEXT NOT NULL, slot TEXT NOT NULL,
    equipped INTEGER NOT NULL DEFAULT 0,
    acquired_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (user_id, item_key))`,
  'CREATE INDEX IF NOT EXISTS idx_member_items_user ON member_items(user_id, equipped)',
];

export const PROFILE_COVER_STYLES = ['charcoal', 'orange', 'gray', 'green', 'blue', 'plum'] as const;

const SCHEMA_UPGRADES = [
  "ALTER TABLE portal_reports ADD COLUMN resolved_at TEXT",
  "ALTER TABLE portal_reports ADD COLUMN resolution TEXT",
  "ALTER TABLE portal_reports ADD COLUMN resolved_by TEXT",
  "ALTER TABLE portal_reports ADD COLUMN reporter_created_at TEXT",
  "ALTER TABLE portal_posts ADD COLUMN hidden_by TEXT",
  "ALTER TABLE portal_comments ADD COLUMN hidden_by TEXT",
  "ALTER TABLE campaigns ADD COLUMN updated_at TEXT",
  "ALTER TABLE campaigns ADD COLUMN winner_count INTEGER NOT NULL DEFAULT 0",
  "ALTER TABLE campaigns ADD COLUMN reserve_count INTEGER NOT NULL DEFAULT 0",
  "ALTER TABLE campaigns ADD COLUMN prize_value_krw INTEGER NOT NULL DEFAULT 0",
  "ALTER TABLE campaign_entries ADD COLUMN nickname TEXT NOT NULL DEFAULT ''",
  "ALTER TABLE campaign_draws ADD COLUMN entrant_tokens TEXT NOT NULL DEFAULT '[]'",
  "ALTER TABLE winner_info ADD COLUMN consent_version TEXT NOT NULL DEFAULT ''",
  "ALTER TABLE portal_media ADD COLUMN public_token TEXT",
  "ALTER TABLE member_public_profiles ADD COLUMN qa_current_game TEXT NOT NULL DEFAULT ''",
  "ALTER TABLE member_public_profiles ADD COLUMN qa_waiting_game TEXT NOT NULL DEFAULT ''",
  "ALTER TABLE member_public_profiles ADD COLUMN qa_platform TEXT NOT NULL DEFAULT ''",
  "ALTER TABLE member_public_profiles ADD COLUMN qa_current_slug TEXT NOT NULL DEFAULT ''",
  "ALTER TABLE member_public_profiles ADD COLUMN qa_waiting_slug TEXT NOT NULL DEFAULT ''",
  "ALTER TABLE member_public_profiles ADD COLUMN qa_current_thumb TEXT NOT NULL DEFAULT ''",
  "ALTER TABLE member_public_profiles ADD COLUMN qa_waiting_thumb TEXT NOT NULL DEFAULT ''",
  "ALTER TABLE badge_catalog ADD COLUMN category TEXT NOT NULL DEFAULT '종합'",
  "ALTER TABLE badge_catalog ADD COLUMN description TEXT NOT NULL DEFAULT ''",
  "ALTER TABLE badge_catalog ADD COLUMN xp INTEGER NOT NULL DEFAULT 0",
  "ALTER TABLE badge_catalog ADD COLUMN icon TEXT NOT NULL DEFAULT 'star'",
];

const REQUIRED_COLUMNS: Record<string, string[]> = {
  portal_reports: ['resolved_at', 'resolution', 'resolved_by', 'reporter_created_at'],
  portal_posts: ['hidden_by'],
  portal_comments: ['hidden_by'],
  campaigns: ['updated_at', 'winner_count', 'reserve_count', 'prize_value_krw'],
  campaign_entries: ['nickname'],
  campaign_draws: ['entrant_tokens'],
  winner_info: ['consent_version'],
  portal_media: ['public_token'],
  member_public_profiles: ['qa_current_game', 'qa_waiting_game', 'qa_platform'],
};

let schemaReady = false;
let catalogVerified = false;
export async function ensurePortalSchema(env: PortalEnv): Promise<boolean> {
  if (!env.DB) return false;
  if (schemaReady) return true;
  try {
    // DDL을 하나씩 await하면 콜드 스타트마다 수십 번 왕복한다. batch로 한 번에 보낸다.
    await env.DB.batch(SCHEMA.map((sql) => env.DB.prepare(sql)));
    // 이미 만들어진 운영 테이블에도 관리자 처리 열을 붙인다.
    // 열이 이미 있으면 ALTER만 실패하므로 개별적으로 무시한다.
    await Promise.all(SCHEMA_UPGRADES.map((sql) => env.DB.prepare(sql).run().catch(() => null)));
    // 중복 열이 아닌 이유로 업그레이드가 실패했으면 ready로 캐시하지 않는다.
    for (const [table, columns] of Object.entries(REQUIRED_COLUMNS)) {
      const info = await env.DB.prepare(`PRAGMA table_info(${table})`).all();
      const existing = new Set((info.results ?? []).map((row: any) => String(row.name)));
      if (columns.some((column) => !existing.has(column))) return false;
    }
    schemaReady = true;
    return true;
  } catch {
    return false;
  }
}

// 회원 기능 개방 전에는 읽기 경로도 열지 않는다.
export function portalOpen(env: PortalEnv): boolean {
  return authConfigured(env);
}

export function memberHeaders(member: MemberSession): Array<[string, string]> {
  return member.refreshed ? sessionHeaders(member.refreshed) : [];
}

export function portalUnavailable(): Response {
  return json({ error: '커뮤니티 데이터를 불러오지 못했습니다.', code: 'portal_unavailable' }, 503);
}

export function cleanText(value: unknown, max: number): string {
  return String(value ?? '').replace(/\u0000/g, '').trim().slice(0, max);
}

// 내부 주소 이름(gta-6)을 화면에 그대로 내보내지 않는다.
// 저장된 표시명이 주소 이름과 같으면 대표 표기나 읽기 쉬운 이름으로 바꾼다.
const CANONICAL_GAME_NAMES: Record<string, string> = {
  // GTA 시리즈는 각 작품을 따로 두되 표시명 언어만 영어로 통일한다.
  // 옛 게시글에 한국어 이름이 저장돼 있어도 같은 표기로 내보낸다.
  'gta-6': 'GTA 6',
  'grand-theft-auto-v-enhanced': 'GTA 5',
  'grand-theft-auto-iv-the-complete-edition': 'GTA 4',
  'grand-theft-auto-san-andreas-the-definitive-edition': 'GTA: San Andreas',
  plateup: 'PlateUp!',
  'pubg-battlegrounds': '배틀그라운드',
  'counter-strike-2': '카운터스트라이크 2',
  'dota-2': '도타 2',
  'path-of-exile-2': '패스 오브 엑자일 2',
};
const GAME_NAME_ACRONYMS = new Set(['gta', 'pubg', 'cs', 'ii', 'iii', 'iv', 'vi', 'vii', 'viii', 'ix', 'xi', 'xii', 'xiii', 'xiv', 'xv', 'xvi']);
export function displayGameName(slug: unknown, name: unknown): string | null {
  const slugText = String(slug ?? '').trim();
  const nameText = String(name ?? '').trim();
  if (CANONICAL_GAME_NAMES[slugText]) return CANONICAL_GAME_NAMES[slugText];
  if (nameText && nameText !== slugText) return nameText;
  if (!slugText) return nameText || null;
  return slugText.split('-').filter(Boolean).map((word) =>
    GAME_NAME_ACRONYMS.has(word) ? word.toUpperCase()
      : /^\d+$/.test(word) ? word
        : word.charAt(0).toUpperCase() + word.slice(1)).join(' ');
}

// DB 시각은 UTC로 저장되므로 한국 시간으로 바꿔 표시한다.
export function kstParts(value: unknown): { date: string; time: string } | null {
  const text = String(value ?? '').trim().replace(' ', 'T');
  const parsed = Date.parse(text.endsWith('Z') || /[+-]\d{2}:?\d{2}$/.test(text) ? text : `${text}Z`);
  if (!Number.isFinite(parsed)) return null;
  const kst = new Date(parsed + 9 * 60 * 60 * 1000).toISOString();
  return { date: kst.slice(0, 10), time: kst.slice(11, 16) };
}

export function dateLabel(value: unknown): string {
  const parts = kstParts(value);
  if (!parts) return '';
  const today = new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
  return parts.date === today ? parts.time : `${parts.date.slice(5, 7)}/${parts.date.slice(8, 10)}`;
}

// 목록 닉네임을 소개 페이지로 연결한다. 탈퇴·삭제된 회원(author_id 없음)은 연결하지 않고,
// 회원 ID 자체는 공개 응답에 넣지 않는다.
export function authorProfileHref(row: any): string | null {
  const name = String(row.author_nickname ?? '').trim();
  if (!row.author_id || !/^[가-힣a-zA-Z0-9_]{2,12}$/.test(name)) return null;
  return `/profile/${name}/`;
}

export function publicPost(row: any) {
  return {
    id: Number(row.id),
    author: String(row.author_nickname ?? ''),
    author_profile_href: authorProfileHref(row),
    game_slug: row.game_slug ?? null,
    game_name: displayGameName(row.game_slug, row.game_name),
    type: row.type,
    category: row.category,
    title: row.title,
    excerpt: richBodyPlainText(row.body).slice(0, 140),
    image_url: row.image_url ?? null,
    image_width: row.image_width ?? null,
    image_height: row.image_height ?? null,
    image_count: Number(row.image_count ?? 0),
    has_image: Boolean(row.image_url),
    view_count: Number(row.view_count ?? 0),
    like_count: Number(row.like_count ?? 0),
    comment_count: Number(row.comment_count ?? 0),
    created_at: row.created_at,
    date_label: dateLabel(row.created_at),
  };
}


// 사이트 안 알림 생성. 같은 사건은 dedupe_key로 한 번만 남는다.
// href는 내부 경로만 받는다(외부 주소로 유도하는 알림 방지).
export async function notifyMember(
  env: PortalEnv,
  input: { userId: string; kind: 'comment' | 'reply' | 'release'; title: string; body?: string; href: string; dedupeKey: string },
): Promise<void> {
  if (!input.userId || !input.href.startsWith('/') || input.href.startsWith('//')) return;
  const control = await env.DB.prepare(
    'SELECT processing_restricted FROM member_privacy_controls WHERE user_id = ?',
  ).bind(input.userId).first().catch(() => null);
  if (Number(control?.processing_restricted ?? 0) === 1) return;
  const recent = await env.DB.prepare(
    "SELECT COUNT(*) AS total FROM member_notifications WHERE user_id = ? AND created_at > datetime('now', '-1 hour')",
  ).bind(input.userId).first().catch(() => null);
  if (recent && Number(recent.total) >= 100) return;
  await env.DB.prepare(
    `INSERT INTO member_notifications (user_id, kind, title, body, href, dedupe_key)
     VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(user_id, dedupe_key) DO NOTHING`,
  ).bind(
    input.userId,
    input.kind,
    cleanText(input.title, 120),
    cleanText(input.body ?? '', 200),
    input.href.slice(0, 300),
    cleanText(input.dedupeKey, 160),
  ).run().catch(() => null);
}


// ── 레벨·XP·뱃지 ──────────────────────────────────────────────
// XP는 클라이언트 값이 아니라 서버 집계에서만 나온다. 활동 행에서 이벤트를
// 다시 맞추므로 기존 회원도 소급되고, 삭제된 활동은 XP에서 빠진다.
export const XP_RULES = {
  signup: 50, post: 30, comment: 10, like: 15, interest: 10, interestCap: 5, qa: 30,
} as const;

// 누적 XP 기준 레벨 구간. Lv.10 이후는 1,000 XP마다 오른다.
const LEVEL_THRESHOLDS = [0, 100, 250, 450, 700, 1000, 1400, 1900, 2500, 3300];
const LEVEL_NAMES = ['루키', '멤버', '멤버', '에디터', '에디터', '스펙 헌터', '스펙 헌터', '베테랑', '베테랑', '마스터'];

export function levelForXp(xp: number): {
  level: number; name: string; xp: number; levelStartXp: number; nextLevelXp: number; progress: number;
} {
  const total = Math.max(0, Math.floor(xp));
  let level = 1;
  let start = 0;
  let next = LEVEL_THRESHOLDS[1];
  for (let i = 0; i < LEVEL_THRESHOLDS.length; i += 1) {
    if (total >= LEVEL_THRESHOLDS[i]) {
      level = i + 1;
      start = LEVEL_THRESHOLDS[i];
      next = LEVEL_THRESHOLDS[i + 1] ?? start + 1000;
    }
  }
  if (total >= LEVEL_THRESHOLDS[LEVEL_THRESHOLDS.length - 1] + 1000) {
    const extra = Math.floor((total - LEVEL_THRESHOLDS[LEVEL_THRESHOLDS.length - 1]) / 1000);
    level = LEVEL_THRESHOLDS.length + extra;
    start = LEVEL_THRESHOLDS[LEVEL_THRESHOLDS.length - 1] + extra * 1000;
    next = start + 1000;
  }
  return {
    level,
    name: LEVEL_NAMES[Math.min(level, LEVEL_NAMES.length) - 1],
    xp: total,
    levelStartXp: start,
    nextLevelXp: next,
    progress: Math.min(1, Math.max(0, (total - start) / (next - start))),
  };
}

export interface GrowthStats extends BadgeStats {
  joinedAt?: string | null; firstPostAt?: string | null; firstCommentAt?: string | null;
  firstLikeAt?: string | null; firstInterestAt?: string | null;
  guestbookCount: number;
}

export function emptyGrowthStats(): GrowthStats {
  return {
    accountDays: 0, posts: 0, comments: 0, replies: 0, likes: 0, likesGiven: 0,
    views: 0, maxPostLikes: 0, maxPostViews: 0, commentsReceived: 0,
    interests: 0, guestbook: 0, guestbookWritten: 0, guestbookReceived: 0,
    categories: 0, gameBoards: 0, imagePosts: 0, longPosts: 0,
    qaCount: 0, profilePoints: 0, level: 1, xp: 0, totalActions: 0,
    activeDays: 0, campaignEntries: 0, badgeCount: 0,
    commentPosts: 0, interestAlerts: 0, guestbookOwners: 0,
    qaComplete: false, guestbookCount: 0,
  };
}

// 배지 조건에 쓰는 활동 지표를 한 번의 집계로 모은다. 전부 실제 행에서 센다.
export async function collectGrowthStats(
  env: PortalEnv, userId: string,
  joinedAt: string | null,
  publicProfile: any, hasAvatar: boolean, hasCover: boolean,
): Promise<GrowthStats> {
  const row: any = await env.DB.prepare(
    `SELECT
       (SELECT COUNT(*) FROM portal_posts WHERE author_id = ? AND status = 'published') AS posts,
       (SELECT COUNT(*) FROM portal_comments c JOIN portal_posts p ON p.id = c.post_id
         WHERE c.author_id = ? AND c.status = 'published' AND p.status = 'published') AS comments,
       (SELECT COUNT(*) FROM portal_comments c JOIN portal_posts p ON p.id = c.post_id
         WHERE c.author_id = ? AND c.parent_id IS NOT NULL AND c.status = 'published' AND p.status = 'published') AS replies,
       (SELECT COUNT(DISTINCT c.post_id) FROM portal_comments c JOIN portal_posts p ON p.id = c.post_id
         WHERE c.author_id = ? AND c.status = 'published' AND p.status = 'published') AS comment_posts,
       (SELECT COUNT(*) FROM portal_reactions r JOIN portal_posts p ON p.id = r.post_id
         WHERE p.author_id = ? AND p.status = 'published') AS likes,
       (SELECT COUNT(*) FROM portal_reactions WHERE user_id = ?) AS likes_given,
       (SELECT COALESCE(SUM(view_count), 0) FROM portal_posts WHERE author_id = ? AND status = 'published') AS views,
       (SELECT COALESCE(MAX(view_count), 0) FROM portal_posts WHERE author_id = ? AND status = 'published') AS max_post_views,
       (SELECT COALESCE(MAX(n), 0) FROM (SELECT COUNT(*) AS n FROM portal_reactions r
          JOIN portal_posts p ON p.id = r.post_id WHERE p.author_id = ? AND p.status = 'published' GROUP BY r.post_id)) AS max_post_likes,
       (SELECT COUNT(*) FROM portal_comments c JOIN portal_posts p ON p.id = c.post_id
         WHERE p.author_id = ? AND c.author_id IS NOT ? AND c.status = 'published' AND p.status = 'published') AS comments_received,
       (SELECT COUNT(*) FROM member_interest_games WHERE user_id = ?) AS interests,
       (SELECT COUNT(*) FROM member_interest_games WHERE user_id = ? AND release_alert = 1) AS interest_alerts,
       (SELECT COUNT(*) FROM member_guestbook WHERE status = 'published' AND (owner_id = ? OR author_id = ?)) AS guestbook,
       (SELECT COUNT(*) FROM member_guestbook WHERE author_id = ? AND status = 'published') AS guestbook_written,
       (SELECT COUNT(*) FROM member_guestbook WHERE owner_id = ? AND status = 'published') AS guestbook_received,
       (SELECT COUNT(DISTINCT owner_id) FROM member_guestbook WHERE author_id = ? AND status = 'published') AS guestbook_owners,
       (SELECT COUNT(DISTINCT category) FROM portal_posts WHERE author_id = ? AND status = 'published') AS categories,
       (SELECT COUNT(DISTINCT game_slug) FROM portal_posts WHERE author_id = ? AND status = 'published' AND game_slug IS NOT NULL AND game_slug <> '') AS game_boards,
       (SELECT COUNT(*) FROM portal_posts WHERE author_id = ? AND status = 'published' AND (image_count > 0 OR image_url IS NOT NULL)) AS image_posts,
       (SELECT COUNT(*) FROM portal_posts WHERE author_id = ? AND status = 'published' AND length(body) >= 1000) AS long_posts,
       (SELECT COUNT(*) FROM campaign_entries WHERE user_id = ? AND status = 'entered') AS campaign_entries,
       (SELECT COUNT(DISTINCT d) FROM (
          SELECT date(created_at) AS d FROM portal_posts WHERE author_id = ? AND status = 'published'
          UNION SELECT date(c.created_at) FROM portal_comments c JOIN portal_posts p ON p.id = c.post_id
            WHERE c.author_id = ? AND c.status = 'published' AND p.status = 'published'
          UNION SELECT date(created_at) FROM member_guestbook WHERE author_id = ? AND status = 'published')) AS active_days,
       (SELECT MIN(created_at) FROM portal_posts WHERE author_id = ? AND status = 'published') AS first_post_at,
       (SELECT MIN(c.created_at) FROM portal_comments c JOIN portal_posts p ON p.id = c.post_id
         WHERE c.author_id = ? AND c.status = 'published' AND p.status = 'published') AS first_comment_at,
       (SELECT MIN(r.created_at) FROM portal_reactions r JOIN portal_posts p ON p.id = r.post_id
         WHERE p.author_id = ? AND p.status = 'published') AS first_like_at,
       (SELECT MIN(created_at) FROM member_interest_games WHERE user_id = ?) AS first_interest_at`,
  ).bind(...Array(30).fill(userId)).first().catch(() => null);
  const stats = emptyGrowthStats();
  const num = (v: unknown) => Number(v ?? 0) || 0;
  stats.posts = num(row?.posts); stats.comments = num(row?.comments);
  stats.replies = num(row?.replies); stats.commentPosts = num(row?.comment_posts);
  stats.likes = num(row?.likes); stats.likesGiven = num(row?.likes_given);
  stats.views = num(row?.views); stats.maxPostViews = num(row?.max_post_views);
  stats.maxPostLikes = num(row?.max_post_likes);
  stats.commentsReceived = num(row?.comments_received);
  stats.interests = num(row?.interests); stats.interestAlerts = num(row?.interest_alerts);
  stats.guestbook = num(row?.guestbook);
  stats.guestbookWritten = num(row?.guestbook_written);
  stats.guestbookReceived = num(row?.guestbook_received);
  stats.guestbookCount = stats.guestbookReceived;
  stats.guestbookOwners = num(row?.guestbook_owners);
  stats.categories = num(row?.categories); stats.gameBoards = num(row?.game_boards);
  stats.imagePosts = num(row?.image_posts); stats.longPosts = num(row?.long_posts);
  stats.campaignEntries = num(row?.campaign_entries);
  stats.activeDays = num(row?.active_days);
  stats.totalActions = stats.posts + stats.comments + stats.guestbook;
  stats.joinedAt = joinedAt;
  stats.firstPostAt = row?.first_post_at ?? null;
  stats.firstCommentAt = row?.first_comment_at ?? null;
  stats.firstLikeAt = row?.first_like_at ?? null;
  stats.firstInterestAt = row?.first_interest_at ?? null;
  const joinedMs = joinedAt ? Date.parse(String(joinedAt).replace(' ', 'T')) : NaN;
  stats.accountDays = Number.isFinite(joinedMs)
    ? Math.max(0, Math.floor((Date.now() - joinedMs) / 86400000)) : 0;
  const qa = [publicProfile?.qa_current_game, publicProfile?.qa_waiting_game, publicProfile?.qa_platform]
    .filter((v) => String(v ?? '').trim()).length;
  stats.qaCount = qa;
  stats.qaComplete = qa >= 3;
  stats.profilePoints = [
    String(publicProfile?.bio ?? '').trim(),
    String(publicProfile?.link_url ?? '').trim(),
    hasAvatar ? 'avatar' : '', hasCover ? 'cover' : '',
    qa >= 1 ? 'qa' : '', stats.qaComplete ? 'qa-complete' : '',
  ].filter(Boolean).length;
  return stats;
}

export function baseXpFromStats(stats: GrowthStats): number {
  return XP_RULES.signup
    + stats.posts * XP_RULES.post
    + stats.comments * XP_RULES.comment
    + stats.likes * XP_RULES.like
    + Math.min(stats.interests, XP_RULES.interestCap) * XP_RULES.interest
    + (stats.qaComplete ? XP_RULES.qa : 0);
}

// 배지 XP는 회원 XP에 더해진다. 이벤트 고유 키로 멱등하게 쌓이고,
// 조건이 깨져 배지가 회수되면 XP 이벤트도 함께 빠진다.
export function evaluateGrowth(stats: GrowthStats): { xp: number; badgeXp: number; badges: BadgeState[] } {
  const base = baseXpFromStats(stats);
  let badgeXp = 0;
  let badges: BadgeState[] = [];
  for (let i = 0; i < 4; i += 1) {
    const total = base + badgeXp;
    const withXp: GrowthStats = { ...stats, xp: total, level: levelForXp(total).level };
    badges = evaluateBadges(withXp, new Map());
    const next = badges.filter((b) => b.earned).reduce((sum, b) => sum + b.xp, 0);
    if (next === badgeXp) break;
    badgeXp = next;
  }
  return { xp: base + badgeXp, badgeXp, badges };
}

export function badgesFromStats(stats: GrowthStats): BadgeState[] {
  return evaluateGrowth(stats).badges;
}

export function xpFromStats(stats: GrowthStats): number {
  return evaluateGrowth(stats).xp;
}

const LEGACY_EARNED_AT: Record<string, (s: GrowthStats) => string | null | undefined> = {
  open_member: (s) => s.joinedAt,
  first_post: (s) => s.firstPostAt,
  first_comment: (s) => s.firstCommentAt,
  popular_start: (s) => s.firstLikeAt,
  taste_open: (s) => s.firstInterestAt,
};

// XP 이벤트와 배지를 현재 활동에 맞게 다시 맞추고 합계를 돌려준다.
// 실패해도 프로필 자체는 열려야 하므로 호출 쪽에서 폴백을 쓴다.
export async function syncMemberGrowth(
  env: PortalEnv, userId: string, stats: GrowthStats,
): Promise<{ xp: number; badgeXp: number; badges: BadgeState[] } | null> {
  try {
    const statements: Array<{ sql: string; binds: unknown[] }> = [
      { sql: `INSERT OR IGNORE INTO member_xp_events (event_key, user_id, kind, xp) VALUES (?, ?, 'signup', ?)`,
        binds: [`signup:${userId}`, userId, XP_RULES.signup] },
      { sql: `DELETE FROM member_xp_events WHERE user_id = ? AND kind = 'post' AND NOT EXISTS (
          SELECT 1 FROM portal_posts p WHERE p.author_id = ? AND p.status = 'published'
            AND member_xp_events.event_key = 'post:' || p.id)`, binds: [userId, userId] },
      { sql: `INSERT OR IGNORE INTO member_xp_events (event_key, user_id, kind, xp)
          SELECT 'post:' || id, ?, 'post', ? FROM portal_posts
          WHERE author_id = ? AND status = 'published'`, binds: [userId, XP_RULES.post, userId] },
      { sql: `DELETE FROM member_xp_events WHERE user_id = ? AND kind = 'comment' AND NOT EXISTS (
          SELECT 1 FROM portal_comments c JOIN portal_posts p ON p.id = c.post_id
          WHERE c.author_id = ? AND c.status = 'published' AND p.status = 'published'
            AND member_xp_events.event_key = 'comment:' || c.id)`, binds: [userId, userId] },
      { sql: `INSERT OR IGNORE INTO member_xp_events (event_key, user_id, kind, xp)
          SELECT 'comment:' || c.id, ?, 'comment', ? FROM portal_comments c
          JOIN portal_posts p ON p.id = c.post_id
          WHERE c.author_id = ? AND c.status = 'published' AND p.status = 'published'`,
        binds: [userId, XP_RULES.comment, userId] },
      { sql: `DELETE FROM member_xp_events WHERE user_id = ? AND kind = 'like' AND NOT EXISTS (
          SELECT 1 FROM portal_reactions r JOIN portal_posts p ON p.id = r.post_id
          WHERE p.author_id = ? AND p.status = 'published'
            AND member_xp_events.event_key = 'like:' || r.post_id || ':' || r.user_id)`,
        binds: [userId, userId] },
      { sql: `INSERT OR IGNORE INTO member_xp_events (event_key, user_id, kind, xp)
          SELECT 'like:' || r.post_id || ':' || r.user_id, ?, 'like', ?
          FROM portal_reactions r JOIN portal_posts p ON p.id = r.post_id
          WHERE p.author_id = ? AND p.status = 'published'`, binds: [userId, XP_RULES.like, userId] },
      { sql: `DELETE FROM member_xp_events WHERE user_id = ? AND kind = 'interest' AND event_key NOT IN (
          SELECT 'interest:' || ? || ':' || game_slug FROM member_interest_games
          WHERE user_id = ? ORDER BY created_at ASC, game_slug ASC LIMIT ${XP_RULES.interestCap})`,
        binds: [userId, userId, userId] },
      { sql: `INSERT OR IGNORE INTO member_xp_events (event_key, user_id, kind, xp)
          SELECT 'interest:' || ? || ':' || game_slug, ?, 'interest', ?
          FROM member_interest_games WHERE user_id = ?
          ORDER BY created_at ASC, game_slug ASC LIMIT ${XP_RULES.interestCap}`,
        binds: [userId, userId, XP_RULES.interest, userId] },
    ];
    if (stats.qaComplete) {
      statements.push({ sql: `INSERT OR IGNORE INTO member_xp_events (event_key, user_id, kind, xp) VALUES (?, ?, 'qa', ?)`,
        binds: [`qa:${userId}`, userId, XP_RULES.qa] });
    } else {
      statements.push({ sql: `DELETE FROM member_xp_events WHERE event_key = ?`, binds: [`qa:${userId}`] });
    }

    const evaluated = evaluateGrowth(stats);
    const earnedKeys = new Set(evaluated.badges.filter((b) => b.earned).map((b) => b.key));

    // 카탈로그 시드는 개수나 이미지 형식이 어긋날 때만 다시 한다.
    // 확인 자체도 isolate 안에서 한 번만 한다(프로필 열 때마다 조회하지 않는다).
    const catalogState: any = catalogVerified ? null : await env.DB.prepare(
      `SELECT COUNT(*) AS n, SUM(CASE WHEN image_path LIKE '/badges-art/%?v=7' THEN 1 ELSE 0 END) AS svg_n
       FROM badge_catalog WHERE is_active = 1`,
    ).first().catch(() => null);
    if (!catalogVerified && (Number(catalogState?.n ?? 0) !== BADGE_CATALOG.length
      || Number(catalogState?.svg_n ?? 0) !== BADGE_CATALOG.length)) {
      const seed: Array<{ sql: string; binds: unknown[] }> = BADGE_CATALOG.map((def, index) => ({
        sql: `INSERT INTO badge_catalog
                (badge_key, name, condition, image_path, rarity, category, description, xp, icon, sort_order, is_active)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
              ON CONFLICT(badge_key) DO UPDATE SET name = excluded.name,
                condition = excluded.condition, image_path = excluded.image_path,
                rarity = excluded.rarity, category = excluded.category,
                description = excluded.description, xp = excluded.xp, icon = excluded.icon,
                sort_order = excluded.sort_order, is_active = 1, updated_at = datetime('now')`,
        binds: [def.key, def.name, def.condition, badgeImagePath(def), def.rarity,
          def.category, def.description, def.xp, def.icon, index + 1],
      }));
      for (let i = 0; i < seed.length; i += 50) {
        await env.DB.batch(seed.slice(i, i + 50).map((item) => env.DB.prepare(item.sql).bind(...item.binds)));
      }
    }

    catalogVerified = true;
    // 획득 기록과 배지 XP는 바뀐 것만 반영한다.
    const existingRows = await env.DB.prepare(
      'SELECT badge_key, earned_at FROM member_badges WHERE user_id = ?',
    ).bind(userId).all().catch(() => null);
    const existing = new Map<string, string>(
      (existingRows?.results ?? []).map((row: any) => [String(row.badge_key), String(row.earned_at ?? '')]),
    );
    for (const badge of evaluated.badges) {
      if (badge.earned && !existing.has(badge.key)) {
        const at = LEGACY_EARNED_AT[badge.key]?.(stats);
        statements.push(at
          ? { sql: 'INSERT OR IGNORE INTO member_badges (user_id, badge_key, earned_at) VALUES (?, ?, ?)',
              binds: [userId, badge.key, String(at).replace('T', ' ').slice(0, 19)] }
          : { sql: 'INSERT OR IGNORE INTO member_badges (user_id, badge_key) VALUES (?, ?)',
              binds: [userId, badge.key] });
      } else if (!badge.earned && existing.has(badge.key)) {
        statements.push({ sql: 'DELETE FROM member_badges WHERE user_id = ? AND badge_key = ?',
          binds: [userId, badge.key] });
      }
      if (badge.earned) {
        statements.push({
          sql: `INSERT INTO member_xp_events (event_key, user_id, kind, xp) VALUES (?, ?, 'badge', ?)
                ON CONFLICT(event_key) DO UPDATE SET xp = excluded.xp`,
          binds: [`badge:${userId}:${badge.key}`, userId, badge.xp],
        });
      }
    }
    for (const key of existing.keys()) {
      if (!earnedKeys.has(key) && !BADGE_CATALOG.some((def) => def.key === key)) {
        // 카탈로그에서 사라진 옛 배지 기록은 지우지 않는다.
        continue;
      }
    }
    statements.push({
      sql: `DELETE FROM member_xp_events WHERE user_id = ? AND kind = 'badge'
            AND event_key NOT IN (${[...earnedKeys].map(() => '?').join(',') || "''"})`,
      binds: [userId, ...[...earnedKeys].map((key) => `badge:${userId}:${key}`)],
    });

    const badgeChanges = statements.some((item) => item.sql.includes('member_badges'));
    const xpRow: any = await env.DB.prepare(
      'SELECT COALESCE(SUM(xp), 0) AS total, COUNT(*) AS n FROM member_xp_events WHERE user_id = ?',
    ).bind(userId).first().catch(() => null);
    const expectedEvents = 1 + stats.posts + stats.comments + stats.likes
      + Math.min(stats.interests, XP_RULES.interestCap) + (stats.qaComplete ? 1 : 0) + earnedKeys.size;
    const unchanged = !badgeChanges && xpRow
      && Number(xpRow.total) === evaluated.xp && Number(xpRow.n) === expectedEvents;
    if (!unchanged) {
      for (let i = 0; i < statements.length; i += 50) {
        await env.DB.batch(statements.slice(i, i + 50).map((item) => env.DB.prepare(item.sql).bind(...item.binds)));
      }
    }
    // 변경이 없으면 이미 읽은 획득 기록과 계산한 XP를 그대로 쓴다.
    // 프로필을 열 때마다 같은 조회를 두 번 더 하지 않기 위해서다.
    if (unchanged) {
      const badges = evaluated.badges.map((badge) => ({
        ...badge,
        earnedAt: badge.earned ? (existing.get(badge.key) || null) : null,
      }));
      return { xp: evaluated.xp, badgeXp: evaluated.badgeXp, badges };
    }
    const [xpTotalRow, badgeRows] = await Promise.all([
      env.DB.prepare('SELECT COALESCE(SUM(xp), 0) AS xp FROM member_xp_events WHERE user_id = ?')
        .bind(userId).first(),
      env.DB.prepare('SELECT badge_key, earned_at FROM member_badges WHERE user_id = ?')
        .bind(userId).all(),
    ]);
    const earnedAtByKey = new Map<string, string>(
      (badgeRows.results ?? []).map((row: any) => [String(row.badge_key), String(row.earned_at ?? '')]),
    );
    const badges = evaluated.badges.map((badge) => ({
      ...badge,
      earnedAt: badge.earned ? (earnedAtByKey.get(badge.key) || null) : null,
    }));
    return { xp: Number(xpTotalRow?.xp ?? evaluated.xp), badgeXp: evaluated.badgeXp, badges };
  } catch {
    return null;
  }
}
