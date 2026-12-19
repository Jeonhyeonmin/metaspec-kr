// 회원 게시판·캠페인 공통 로직.
// 회원 원본은 Supabase, 활동 데이터는 D1이다. 쓰기는 이메일 인증 회원만 가능하고
// 화면 숨김이 아니라 requireMember로 서버에서 강제한다.
import { authConfigured, json, sessionHeaders, type AuthEnv, type MemberSession } from '../auth/_lib';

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
];

let schemaReady = false;
export async function ensurePortalSchema(env: PortalEnv): Promise<boolean> {
  if (!env.DB) return false;
  if (schemaReady) return true;
  try {
    for (const sql of SCHEMA) await env.DB.prepare(sql).run();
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

export function dateLabel(value: unknown): string {
  const text = String(value ?? '');
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return '';
  const now = new Date(Date.now() + 9 * 60 * 60 * 1000);
  const today = now.toISOString().slice(0, 10);
  return text.slice(0, 10) === today ? text.slice(11, 16) : `${match[2]}/${match[3]}`;
}

export function publicPost(row: any) {
  return {
    id: Number(row.id),
    author: String(row.author_nickname ?? ''),
    game_slug: row.game_slug ?? null,
    game_name: row.game_name ?? null,
    type: row.type,
    category: row.category,
    title: row.title,
    excerpt: String(row.body ?? '').replace(/\s+/g, ' ').slice(0, 140),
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
