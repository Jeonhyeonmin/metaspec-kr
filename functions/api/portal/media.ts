// 갤러리 이미지 업로드. R2 바인딩(MEDIA)이 연결되기 전에는 열지 않는다.
// 확장자·Content-Type을 믿지 않고 파일 머리말(매직 바이트)로 형식을 판정한다.
import {
  clientIp, consumeRateLimit, json, requireMember, requireSameOrigin,
} from '../auth/_lib';
import { ensurePortalSchema, memberHeaders, portalOpen, portalUnavailable, type PortalEnv } from './_lib';

const MAX_BYTES = 5 * 1024 * 1024;
const MAX_DIMENSION = 8000;

export function mediaReady(env: PortalEnv): boolean {
  return Boolean(env.MEDIA && typeof env.MEDIA.put === 'function' && typeof env.MEDIA.get === 'function');
}

export function sniffImage(bytes: Uint8Array): { type: string; ext: string; width: number | null; height: number | null } | null {
  const u16be = (o: number) => (bytes[o] << 8) | bytes[o + 1];
  const u32be = (o: number) => ((bytes[o] << 24) | (bytes[o + 1] << 16) | (bytes[o + 2] << 8) | bytes[o + 3]) >>> 0;
  // PNG
  if (bytes.length > 24 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return { type: 'image/png', ext: 'png', width: u32be(16), height: u32be(20) };
  }
  // JPEG: SOF 마커에서 크기를 읽는다.
  if (bytes.length > 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2;
    while (offset + 9 < bytes.length) {
      if (bytes[offset] !== 0xff) break;
      const marker = bytes[offset + 1];
      const length = u16be(offset + 2);
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { type: 'image/jpeg', ext: 'jpg', width: u16be(offset + 7), height: u16be(offset + 5) };
      }
      if (length < 2) break;
      offset += 2 + length;
    }
    return null; // 크기 마커가 없는 JPEG는 받지 않는다(디코딩 폭탄 방지)
  }
  // GIF
  if (bytes.length > 10 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) {
    return { type: 'image/gif', ext: 'gif', width: bytes[6] | (bytes[7] << 8), height: bytes[8] | (bytes[9] << 8) };
  }
  // WebP (VP8X만 크기 판정, 나머지는 형식만 확인)
  if (bytes.length > 21
    && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
    && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) {
    if (bytes[12] === 0x56 && bytes[13] === 0x50 && bytes[14] === 0x38 && bytes[15] === 0x58 && bytes.length > 30) {
      const width = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16));
      const height = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16));
      return { type: 'image/webp', ext: 'webp', width, height };
    }
    if (bytes[12] === 0x56 && bytes[13] === 0x50 && bytes[14] === 0x38 && bytes[15] === 0x20 && bytes.length > 30) {
      const width = (bytes[26] | (bytes[27] << 8)) & 0x3fff;
      const height = (bytes[28] | (bytes[29] << 8)) & 0x3fff;
      return { type: 'image/webp', ext: 'webp', width, height };
    }
    if (bytes[12] === 0x56 && bytes[13] === 0x50 && bytes[14] === 0x38 && bytes[15] === 0x4c && bytes.length > 25) {
      const bits = bytes[21] | (bytes[22] << 8) | (bytes[23] << 16) | (bytes[24] << 24);
      return { type: 'image/webp', ext: 'webp', width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
    }
    return null;
  }
  return null;
}

// EXIF(GPS·기기 정보)·텍스트 청크를 제거하고 파일 끝 뒤에 붙은 페이로드를 자른다.
// 원본을 그대로 공개하면 촬영 위치가 노출될 수 있다.
export function stripMetadata(bytes: Uint8Array, type: string): Uint8Array {
  if (type === 'image/jpeg') {
    const parts: Uint8Array[] = [bytes.slice(0, 2)];
    let offset = 2;
    while (offset + 4 <= bytes.length) {
      if (bytes[offset] !== 0xff) break;
      const marker = bytes[offset + 1];
      if (marker === 0xda) { // SOS부터는 스캔 데이터 그대로, EOI에서 자른다
        let end = bytes.length;
        for (let i = bytes.length - 2; i > offset; i -= 1) {
          if (bytes[i] === 0xff && bytes[i + 1] === 0xd9) { end = i + 2; break; }
        }
        parts.push(bytes.slice(offset, end));
        offset = end;
        break;
      }
      const length = (bytes[offset + 2] << 8) | bytes[offset + 3];
      if (length < 2 || offset + 2 + length > bytes.length) break;
      // APP1(EXIF/XMP)·APP2(ICC)·COM 주석은 버린다.
      if (marker !== 0xe1 && marker !== 0xe2 && marker !== 0xfe) {
        parts.push(bytes.slice(offset, offset + 2 + length));
      }
      offset += 2 + length;
    }
    const total = parts.reduce((sum, part) => sum + part.length, 0);
    const out = new Uint8Array(total);
    let pos = 0;
    for (const part of parts) { out.set(part, pos); pos += part.length; }
    return out;
  }
  if (type === 'image/png') {
    const keep = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'gAMA', 'sRGB', 'iCCP']);
    const parts: Uint8Array[] = [bytes.slice(0, 8)];
    let offset = 8;
    while (offset + 12 <= bytes.length) {
      const length = ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0;
      const name = String.fromCharCode(bytes[offset + 4], bytes[offset + 5], bytes[offset + 6], bytes[offset + 7]);
      if (offset + 12 + length > bytes.length) break;
      if (keep.has(name)) parts.push(bytes.slice(offset, offset + 12 + length));
      offset += 12 + length;
      if (name === 'IEND') break;
    }
    const total = parts.reduce((sum, part) => sum + part.length, 0);
    const out = new Uint8Array(total);
    let pos = 0;
    for (const part of parts) { out.set(part, pos); pos += part.length; }
    return out;
  }
  if (type === 'image/webp') {
    // EXIF·XMP 청크를 버리고 VP8X의 메타데이터 플래그도 끈다.
    const riffEnd = Math.min(bytes.length,
      8 + (bytes[4] | (bytes[5] << 8) | (bytes[6] << 16) | (bytes[7] << 24)));
    const parts: Uint8Array[] = [bytes.slice(0, 12)];
    let offset = 12;
    while (offset + 8 <= riffEnd) {
      const name = String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]);
      const size = (bytes[offset + 4] | (bytes[offset + 5] << 8)
        | (bytes[offset + 6] << 16) | (bytes[offset + 7] << 24)) >>> 0;
      const chunkEnd = offset + 8 + size + (size % 2);
      if (chunkEnd > riffEnd) break;
      if (name !== 'EXIF' && name !== 'XMP ') {
        const chunk = bytes.slice(offset, chunkEnd);
        if (name === 'VP8X' && chunk.length > 8) chunk[8] &= ~0x0c; // EXIF·XMP 플래그 해제
        parts.push(chunk);
      }
      offset = chunkEnd;
    }
    const total = parts.reduce((sum, part) => sum + part.length, 0);
    const out = new Uint8Array(total);
    let pos = 0;
    for (const part of parts) { out.set(part, pos); pos += part.length; }
    const riffSize = total - 8;
    out[4] = riffSize & 0xff; out[5] = (riffSize >> 8) & 0xff;
    out[6] = (riffSize >> 16) & 0xff; out[7] = (riffSize >> 24) & 0xff;
    return out;
  }
  if (type === 'image/gif') {
    // 블록을 파싱해 주석(0xFE)·일반 텍스트(0x01) 확장을 버리고 트레일러에서 자른다.
    const parts: Uint8Array[] = [];
    const packed = bytes[10] ?? 0;
    let offset = 13 + (packed & 0x80 ? 3 * (2 << (packed & 0x07)) : 0);
    parts.push(bytes.slice(0, offset));
    const subBlocksEnd = (start: number): number => {
      let cursor = start;
      while (cursor < bytes.length) {
        const size = bytes[cursor];
        cursor += 1 + size;
        if (size === 0) break;
      }
      return cursor;
    };
    while (offset < bytes.length) {
      const introducer = bytes[offset];
      if (introducer === 0x3b) { parts.push(bytes.slice(offset, offset + 1)); break; }
      if (introducer === 0x21) { // 확장 블록
        const label = bytes[offset + 1];
        const end = subBlocksEnd(offset + 2);
        if (label !== 0xfe && label !== 0x01) parts.push(bytes.slice(offset, end));
        offset = end;
        continue;
      }
      if (introducer === 0x2c) { // 이미지 기술자
        const imagePacked = bytes[offset + 9] ?? 0;
        let cursor = offset + 10
          + (imagePacked & 0x80 ? 3 * (2 << (imagePacked & 0x07)) : 0) + 1; // + LZW 최소 코드 크기
        cursor = subBlocksEnd(cursor);
        parts.push(bytes.slice(offset, cursor));
        offset = cursor;
        continue;
      }
      break; // 알 수 없는 블록이면 거기서 자른다
    }
    if (parts[parts.length - 1]?.[0] !== 0x3b) parts.push(new Uint8Array([0x3b]));
    const total = parts.reduce((sum, part) => sum + part.length, 0);
    const out = new Uint8Array(total);
    let pos = 0;
    for (const part of parts) { out.set(part, pos); pos += part.length; }
    return out;
  }
  return bytes;
}

// 게시글에 붙지 않은 채 하루가 지난 파일은 고아로 정리한다.
async function cleanupOrphans(env: PortalEnv): Promise<void> {
  // 하루 지난 미첨부와, 삭제 표시됐지만 R2 객체가 남은 행(탈퇴 등)을 정리한다.
  const rows = await env.DB.prepare(
    `SELECT id, r2_key, status FROM portal_media
     WHERE (status = 'uploaded' AND created_at <= datetime('now', '-1 day'))
        OR (status = 'deleted' AND r2_key NOT LIKE 'deleted/%')
     LIMIT 20`,
  ).all().catch(() => null);
  for (const row of rows?.results ?? []) {
    // 첨부와 겹치지 않게 상태 조건으로 먼저 선점하고, R2 삭제가 성공한 뒤에만 확정한다.
    const claimed = await env.DB.prepare(
      "UPDATE portal_media SET status = 'deleted' WHERE id = ? AND status = ?",
    ).bind(row.id, row.status).run().catch(() => null);
    if (!claimed?.meta?.changes) continue;
    const deleted = await env.MEDIA.delete(row.r2_key).then(() => true).catch(() => false);
    if (deleted) {
      await env.DB.prepare(
        "UPDATE portal_media SET r2_key = ? WHERE id = ? AND status = 'deleted'",
      ).bind(`deleted/${row.id}`, row.id).run().catch(() => null);
    } else if (row.status === 'uploaded') {
      await env.DB.prepare(
        "UPDATE portal_media SET status = 'uploaded' WHERE id = ? AND status = 'deleted'",
      ).bind(row.id).run().catch(() => null);
    }
    // 이미 deleted였던 행은 키를 남겨 다음 정리에서 재시도한다.
  }
}

async function upload(env: PortalEnv, request: Request): Promise<Response> {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  const required = await requireMember(env, request, { emailVerified: true });
  if ('response' in required) return required.response;
  if (!mediaReady(env)) {
    return json({ error: '갤러리 이미지 업로드는 저장소가 연결된 뒤 열립니다.', code: 'gallery_upload_unavailable' }, 503);
  }
  if (!(await ensurePortalSchema(env))) return portalUnavailable();
  const length = Number(request.headers.get('content-length') ?? 0);
  if (!length) return json({ error: '업로드 형식을 확인하세요.' }, 411);
  if (length > MAX_BYTES + 65536) return json({ error: '이미지는 장당 5MB까지 올릴 수 있습니다.' }, 413);
  const rate = await consumeRateLimit(env, [
    { scope: 'media-user', value: required.member.user.id, limit: 60, windowSeconds: 3600 },
    { scope: 'media-ip', value: clientIp(request), limit: 120, windowSeconds: 3600 },
  ]);
  if (!rate.ok) return json({ error: '업로드가 너무 많습니다. 잠시 뒤 다시 시도하세요.' }, 429);
  try {
    const form = await request.formData();
    const file = form.get('file');
    if (!file || typeof file === 'string') return json({ error: '이미지 파일을 선택하세요.' }, 400);
    if (file.size < 1 || file.size > MAX_BYTES) return json({ error: '이미지는 장당 5MB까지 올릴 수 있습니다.' }, 413);
    const bytes = new Uint8Array(await file.arrayBuffer());
    const sniffed = sniffImage(bytes);
    if (!sniffed) return json({ error: 'JPEG·PNG·WebP·GIF 이미지만 올릴 수 있습니다.' }, 400);
    if (!sniffed.width || !sniffed.height || sniffed.width > MAX_DIMENSION || sniffed.height > MAX_DIMENSION) {
      return json({ error: '이미지 크기가 너무 큽니다.' }, 400);
    }
    const usage = await env.DB.prepare(
      "SELECT COALESCE(SUM(size), 0) AS total FROM portal_media WHERE owner_id = ? AND status != 'deleted'",
    ).bind(required.member.user.id).first();
    if (Number(usage?.total ?? 0) + bytes.length > 200 * 1024 * 1024) {
      return json({ error: '업로드 용량 한도를 넘었습니다.' }, 413);
    }
    await cleanupOrphans(env);
    const now = new Date();
    const token = crypto.randomUUID();
    const key = `media/${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, '0')}/${token}.${sniffed.ext}`;
    const cleaned = stripMetadata(bytes, sniffed.type);
    await env.MEDIA.put(key, cleaned, { httpMetadata: { contentType: sniffed.type } });
    const row = await env.DB.prepare(
      `INSERT INTO portal_media (owner_id, public_token, r2_key, content_type, size, width, height)
       VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id`,
    ).bind(required.member.user.id, token, key, sniffed.type, cleaned.length, sniffed.width, sniffed.height).first()
      .catch(async () => {
        await env.MEDIA.delete(key).catch(() => null);
        return null;
      });
    if (!row) return portalUnavailable();
    return json({
      id: Number(row.id),
      url: `/api/portal/media/${token}`,
      width: sniffed.width,
      height: sniffed.height,
    }, 201, memberHeaders(required.member));
  } catch {
    return portalUnavailable();
  }
}

export async function onRequest(context: { request: Request; env: PortalEnv }): Promise<Response> {
  if (context.request.method === 'GET') {
    if (!portalOpen(context.env)) return json({ available: false, state: 'preparing' });
    return json({ available: mediaReady(context.env) });
  }
  if (context.request.method === 'POST') return upload(context.env, context.request);
  return json({ error: '허용되지 않은 요청입니다.' }, 405);
}
