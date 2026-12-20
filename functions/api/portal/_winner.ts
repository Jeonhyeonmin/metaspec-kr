// 이벤트 추첨·당첨자 정보 공통 로직.
//
// 보안 원칙(보고서 6.5·6.6):
// - 추첨은 동결(응모자 해시·시드 해시 공개) 뒤 실행하고, 실행 뒤 시드를
//   공개해 결과를 재현할 수 있게 한다. 재추첨은 사유를 남긴 새 시도다.
// - 당첨자 정보는 AES-GCM 암호문으로만 저장한다. 키(WINNER_INFO_KEY)가
//   없으면 수집 자체를 열지 않는다(fail-closed). 주민등록번호는 받지 않는다.
// - 보관 기한이 지나면 암호문을 지운다. 관리자 열람은 이력에 남긴다.
import { maskNickname, randomHex, seededShuffle, sha256Hex } from '../../../src/lib/event-draw.js';
import type { PortalEnv } from './_lib';

export { maskNickname };

export const WINNER_INFO_DEADLINE_DAYS = 7;
export const WINNER_INFO_RETENTION_DAYS = 30;
// 건별 5만 원을 넘는 경품은 원천징수·본인확인 절차가 따로 필요하다.
// 그 준비가 끝나기 전에는 당첨자 정보 수집을 열지 않는다(보고서 5장).
export const PRIZE_TAX_THRESHOLD_KRW = 50000;

function base64ToBytes(value: string): Uint8Array | null {
  try {
    const binary = atob(value.trim());
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

async function winnerKey(env: PortalEnv): Promise<CryptoKey | null> {
  if (!env.WINNER_INFO_KEY) return null;
  const raw = base64ToBytes(env.WINNER_INFO_KEY);
  if (!raw || raw.length !== 32) return null;
  return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

export async function winnerInfoReady(env: PortalEnv): Promise<boolean> {
  return Boolean(await winnerKey(env));
}

export async function encryptWinnerInfo(
  env: PortalEnv,
  winnerId: number,
  campaignId: number,
  info: Record<string, string>,
): Promise<{ ciphertext: string; iv: string } | null> {
  const key = await winnerKey(env);
  if (!key) return null;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plaintext = new TextEncoder().encode(JSON.stringify(info));
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(`winner:${campaignId}:${winnerId}`) },
    key,
    plaintext,
  );
  return { ciphertext: bytesToBase64(new Uint8Array(encrypted)), iv: bytesToBase64(iv) };
}

export async function decryptWinnerInfo(
  env: PortalEnv,
  winnerId: number,
  campaignId: number,
  ciphertext: string,
  iv: string,
): Promise<Record<string, string> | null> {
  const key = await winnerKey(env);
  const cipherBytes = base64ToBytes(ciphertext);
  const ivBytes = base64ToBytes(iv);
  if (!key || !cipherBytes || !ivBytes) return null;
  try {
    const decrypted = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: ivBytes, additionalData: new TextEncoder().encode(`winner:${campaignId}:${winnerId}`) },
      key,
      cipherBytes,
    );
    const parsed = JSON.parse(new TextDecoder().decode(decrypted));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

// 보관 기한이 지난 당첨자 정보 암호문을 지운다. 크론이 없어도 관리자·회원
// 조회 경로에서 기회적으로 호출해 기한을 넘긴 평문 복호화 가능성을 없앤다.
export async function purgeExpiredWinnerInfo(env: PortalEnv): Promise<number> {
  if (!env.DB) return 0;
  const result = await env.DB.prepare(
    `UPDATE winner_info SET ciphertext = NULL, iv = NULL, purged_at = datetime('now')
     WHERE ciphertext IS NOT NULL AND datetime(purge_after) <= datetime('now')`,
  ).run().catch(() => null);
  return Number(result?.meta?.changes ?? 0);
}

export async function eligibleEntrants(env: PortalEnv, campaignId: number): Promise<any[]> {
  const rows = await env.DB.prepare(
    `SELECT e.user_id, e.nickname FROM campaign_entries e
     LEFT JOIN member_privacy_controls pc ON pc.user_id = e.user_id
     WHERE e.campaign_id = ? AND e.status = 'entered'
       AND COALESCE(pc.processing_restricted, 0) = 0
     ORDER BY e.user_id ASC`,
  ).bind(campaignId).all();
  return rows.results ?? [];
}

export async function entrantHash(entrants: any[]): Promise<string> {
  return sha256Hex(entrants.map((row) => String(row.user_id)).join('\n'));
}

// 응모자 가명 토큰. user_id를 드러내지 않으면서 동결된 응모자 순서와
// 공개 시드로 누구나 추첨 순서를 재현할 수 있게 한다.
export async function entrantTokens(entrants: any[], campaignId: number): Promise<string[]> {
  const tokens: string[] = [];
  for (const row of entrants) {
    tokens.push((await sha256Hex(`entrant:${campaignId}:${row.user_id}`)).slice(0, 16));
  }
  return tokens;
}

// 시드는 동결 중 암호문으로만 저장한다. DB를 봐도 실행 전에 결과를 알 수 없고,
// 실행 시점에 평문으로 바꿔 공개한다.
async function encryptSeed(env: PortalEnv, seed: string): Promise<string | null> {
  const key = await winnerKey(env);
  if (!key) return null;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode('draw-seed') }, key,
    new TextEncoder().encode(seed),
  );
  return `enc:${bytesToBase64(iv)}:${bytesToBase64(new Uint8Array(encrypted))}`;
}

async function decryptSeed(env: PortalEnv, stored: string): Promise<string | null> {
  if (!stored.startsWith('enc:')) return stored;
  const key = await winnerKey(env);
  const [, ivText, cipherText] = stored.split(':');
  const iv = base64ToBytes(ivText ?? '');
  const cipher = base64ToBytes(cipherText ?? '');
  if (!key || !iv || !cipher) return null;
  try {
    const decrypted = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode('draw-seed') }, key, cipher,
    );
    return new TextDecoder().decode(decrypted);
  } catch {
    return null;
  }
}

export async function freezeDraw(
  env: PortalEnv,
  campaign: any,
  redrawReason: string,
): Promise<{ draw?: any; error?: string; status?: number }> {
  const entrants = await eligibleEntrants(env, campaign.id);
  const winnerCount = Number(campaign.winner_count ?? 0);
  const reserveCount = Number(campaign.reserve_count ?? 0);
  if (winnerCount < 1) return { error: '당첨자 수를 먼저 정하세요.', status: 400 };
  if (entrants.length < winnerCount) {
    return { error: `응모자가 당첨자 수보다 적습니다. 응모 ${entrants.length}명, 당첨 ${winnerCount}명입니다.`, status: 400 };
  }
  if (!(await winnerInfoReady(env))) {
    return { error: '당첨자 정보 암호화 키가 설정되지 않아 추첨을 시작할 수 없습니다.', status: 503 };
  }
  const seed = randomHex(32);
  const encryptedSeed = await encryptSeed(env, seed);
  if (!encryptedSeed) return { error: '당첨자 정보 암호화 키가 설정되지 않아 추첨을 시작할 수 없습니다.', status: 503 };
  const tokens = await entrantTokens(entrants, campaign.id);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const attemptRow = await env.DB.prepare(
      'SELECT COALESCE(MAX(attempt_no), 0) + 1 AS next FROM campaign_draws WHERE campaign_id = ?',
    ).bind(campaign.id).first();
    const row = await env.DB.prepare(
      `INSERT INTO campaign_draws
        (campaign_id, attempt_no, status, entrant_count, entrant_hash, entrant_tokens, seed, seed_hash,
         winner_count, reserve_count, redraw_reason)
       VALUES (?, ?, 'frozen', ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`,
    ).bind(
      campaign.id,
      Number(attemptRow?.next ?? 1),
      entrants.length,
      await entrantHash(entrants),
      JSON.stringify(tokens),
      encryptedSeed,
      await sha256Hex(seed),
      winnerCount,
      reserveCount,
      redrawReason || null,
    ).first().catch(() => null);
    if (row) return { draw: row };
    const active = await env.DB.prepare(
      "SELECT id FROM campaign_draws WHERE campaign_id = ? AND status IN ('frozen','drawn') LIMIT 1",
    ).bind(campaign.id).first().catch(() => null);
    if (active) return { error: '이미 동결했거나 실행한 추첨이 있습니다. 재추첨을 쓰세요.', status: 409 };
  }
  return { error: '추첨 동결이 겹쳤습니다. 다시 시도하세요.', status: 409 };
}

export async function executeDraw(
  env: PortalEnv,
  draw: any,
): Promise<{ winners?: any[]; error?: string; status?: number }> {
  const entrants = await eligibleEntrants(env, draw.campaign_id);
  // 동결 뒤 응모자 집합이 바뀌었으면 그대로 뽑지 않는다. 다시 동결해야 한다.
  if (entrants.length !== Number(draw.entrant_count)
    || (await entrantHash(entrants)) !== draw.entrant_hash) {
    return { error: '동결 뒤 응모자가 바뀌었습니다. 추첨을 취소하고 다시 동결하세요.', status: 409 };
  }
  const seed = await decryptSeed(env, String(draw.seed));
  if (!seed || (await sha256Hex(seed)) !== draw.seed_hash) {
    return { error: '추첨 시드를 확인하지 못했습니다. 암호화 키를 확인하세요.', status: 503 };
  }
  // 상태를 먼저 확정해 부분 당첨자가 동결 상태로 남지 않게 한다.
  const claimed = await env.DB.prepare(
    "UPDATE campaign_draws SET status = 'drawn', seed = ?, drawn_at = datetime('now') WHERE id = ? AND status = 'frozen'",
  ).bind(seed, draw.id).run();
  if (!claimed?.meta?.changes) return { error: '이미 실행된 추첨입니다.', status: 409 };
  const shuffled = await seededShuffle(entrants, seed);
  const winnerCount = Number(draw.winner_count);
  const reserveCount = Math.min(Number(draw.reserve_count ?? 0), Math.max(0, shuffled.length - winnerCount));
  const deadline = new Date(Date.now() + WINNER_INFO_DEADLINE_DAYS * 86400000).toISOString();
  const selected = shuffled.slice(0, winnerCount + reserveCount);
  const inserts = selected.map((entrant, index) => {
    const kind = index < winnerCount ? 'winner' : 'reserve';
    return env.DB.prepare(
      `INSERT INTO campaign_winners
        (draw_id, campaign_id, user_id, nickname, rank, kind, status, info_deadline_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      draw.id,
      draw.campaign_id,
      entrant.user_id,
      String(entrant.nickname ?? ''),
      index + 1,
      kind,
      kind === 'winner' ? 'selected' : 'reserve',
      kind === 'winner' ? deadline : null,
    );
  });
  // 부분 당첨자 상태로 굳지 않게 한 batch로 넣는다. 실패하면 아래 개수
  // 검사에서 동결 상태로 되돌린다.
  if (typeof env.DB.batch === 'function') {
    await env.DB.batch(inserts).catch(() => null);
  } else {
    for (const statement of inserts) await statement.run().catch(() => null);
  }
  const inserted = await env.DB.prepare(
    'SELECT COUNT(*) AS total FROM campaign_winners WHERE draw_id = ?',
  ).bind(draw.id).first();
  if (Number(inserted?.total ?? 0) !== selected.length) {
    await env.DB.prepare('DELETE FROM campaign_winners WHERE draw_id = ?').bind(draw.id).run().catch(() => null);
    const reEncrypted = await encryptSeed(env, seed);
    await env.DB.prepare(
      "UPDATE campaign_draws SET status = 'frozen', seed = ?, drawn_at = NULL WHERE id = ?",
    ).bind(reEncrypted ?? draw.seed, draw.id).run().catch(() => null);
    return { error: '추첨 실행을 마치지 못했습니다. 다시 실행하세요.', status: 503 };
  }
  const winners = await env.DB.prepare(
    'SELECT * FROM campaign_winners WHERE draw_id = ? ORDER BY rank ASC',
  ).bind(draw.id).all();
  return { winners: winners.results ?? [] };
}

// 당첨자가 포기·기한 만료되면 예비 1순위부터 승격한다.
export async function promoteReserve(env: PortalEnv, campaignId: number, drawId: number): Promise<any | null> {
  // 동시 포기·만료가 같은 예비를 집으면 진 쪽이 다음 예비를 승격한다.
  for (let attempt = 0; attempt < 10; attempt += 1) {
  const reserve = await env.DB.prepare(
    `SELECT * FROM campaign_winners
     WHERE campaign_id = ? AND draw_id = ? AND kind = 'reserve' AND status = 'reserve'
     ORDER BY rank ASC LIMIT 1`,
  ).bind(campaignId, drawId).first();
  if (!reserve) return null;
  const deadline = new Date(Date.now() + WINNER_INFO_DEADLINE_DAYS * 86400000).toISOString();
  const result = await env.DB.prepare(
    `UPDATE campaign_winners
     SET kind = 'winner', status = 'selected', info_deadline_at = ?, updated_at = datetime('now')
     WHERE id = ? AND status = 'reserve'`,
  ).bind(deadline, reserve.id).run();
  if (result?.meta?.changes) {
    return { ...reserve, kind: 'winner', status: 'selected', info_deadline_at: deadline };
  }
  }
  return null;
}

export function publicDraw(draw: any, winners: any[]) {
  if (!draw) return null;
  const drawn = draw.status === 'drawn';
  return {
    status: draw.status,
    attempt_no: Number(draw.attempt_no),
    entrant_count: Number(draw.entrant_count),
    entrant_hash: draw.entrant_hash,
    seed_hash: draw.seed_hash,
    // 시드는 실행 뒤에만 공개한다. 동결 단계에서 공개하면 결과를 미리 알 수 있다.
    seed: drawn || draw.status === 'superseded' ? (String(draw.seed).startsWith('enc:') ? null : draw.seed) : null,
    entrant_tokens: (() => { try { return JSON.parse(draw.entrant_tokens || '[]'); } catch { return []; } })(),
    redraw_reason: draw.redraw_reason ?? null,
    winner_count: Number(draw.winner_count),
    reserve_count: Number(draw.reserve_count ?? 0),
    frozen_at: draw.frozen_at,
    drawn_at: draw.drawn_at ?? null,
    winners: drawn
      ? winners.filter((w) => w.kind === 'winner' && w.status !== 'forfeited' && w.status !== 'expired')
        .map((w) => ({ rank: Number(w.rank), nickname: maskNickname(w.nickname) }))
      : [],
  };
}
