import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

const privacy = read('functions/api/portal/privacy.ts');
const portalLib = read('functions/api/portal/_lib.ts');
const authLib = read('functions/api/auth/_lib.ts');
const authAction = read('functions/api/auth/[action].ts');
const adminPortal = read('functions/api/admin/portal.ts');
const settings = read('src/pages/settings.astro');
const adminCommunity = read('src/pages/admin/community.astro');
const headers = read('public/_headers');
const migration = read('migrations/0014_privacy_requests.sql');
const backup = read('docs/security/backup-restore.md');

// 권리 요구: 본인만 접수·조회, 종류·상태 제한, 중복·개방 건수 제한, 기한 표시.
assert.match(portalLib, /CREATE TABLE IF NOT EXISTS privacy_requests/);
assert.match(portalLib, /member_privacy_controls/);
assert.match(migration, /privacy_requests/);
assert.match(privacy, /requireMember\(env, request, \{ allowRestricted: true \}\)/);
assert.match(privacy, /WHERE user_id = \? ORDER BY id DESC/);
assert.match(privacy, /status IN \('received','in_progress'\)/);
assert.match(privacy, /datetime\('now', '\+10 days'\)/);
assert.match(privacy, /privacy-create-user/);
assert.match(privacy, /같은 종류의 요구가 이미 처리 중/);
assert.match(settings, /set-privacy-form/);
assert.match(settings, /내 데이터 내려받기/);

// 내려받기: 이메일 인증, 하루 제한, 타인 정보·암호문·내부 키 제외.
assert.match(privacy, /emailVerified: true, allowRestricted: true/);
assert.match(privacy, /privacy-export-user', value: required\.member\.user\.id, limit: 3/);
assert.match(privacy, /content-disposition.*metaspec-my-data\.json/);
assert.doesNotMatch(privacy, /SELECT[^`]*ciphertext/, 'winner ciphertext must not be exported');
assert.doesNotMatch(privacy, /r2_key/, 'R2 internal key must not be exported');
assert.doesNotMatch(privacy, /public_token/, 'media public token must not be exported');
assert.match(privacy, /info_submitted_at/);

// 처리정지: 일반 회원 행동은 막고 탈퇴·동의 철회·비밀번호 변경은 허용.
assert.match(authLib, /processingRestricted/);
assert.match(authLib, /code: 'processing_restricted'/);
assert.equal((authAction.match(/allowRestricted: true/g) ?? []).length, 3);
assert.match(authAction, /DELETE FROM privacy_requests WHERE user_id = \?/);
assert.match(authAction, /DELETE FROM member_privacy_controls WHERE user_id = \?/);

// 관리자 처리: 완료·반려 사유 필수, 상태 전이 조건, 처리정지 반영, 감사 이력.
assert.match(adminPortal, /privacy_handle/);
assert.match(adminPortal, /privacy_note_required/);
assert.match(adminPortal, /WHERE id = \? AND status = \?/);
assert.match(adminPortal, /member_privacy_controls/);
assert.match(adminPortal, /privacy_\$\{status\}/);
assert.match(adminCommunity, /개인정보 요구/);
assert.match(adminCommunity, /data-privacy-status/);

// 감사 기록 조회: 검색·커서·인증 감사 기록.
assert.match(adminPortal, /auditQuery/);
assert.match(adminPortal, /nextAuditBefore/);
assert.match(adminPortal, /\/rest\/v1\/audit_logs/);
assert.match(adminCommunity, /audit-more/);
assert.match(adminCommunity, /auth-audit-list/);

// 보안 헤더: HSTS와 깨짐 위험이 낮은 CSP 지시자만 강제한다.
assert.match(headers, /Strict-Transport-Security: max-age=31536000\n/);
assert.match(headers, /Content-Security-Policy: frame-ancestors 'self'; base-uri 'self'; object-src 'none'; form-action 'self'/);

// 백업·복구 절차 문서.
assert.match(backup, /AUTH_ENABLED/);
assert.match(backup, /RLS 타인 조회 불가/);
assert.match(backup, /분기 1회/);


const winner = read('functions/api/portal/_winner.ts');
const middleware = read('functions/_middleware.ts');
assert.match(authLib, /fail-closed/, 'restriction check must fail closed');
assert.match(authAction, /처리정지 중에는 광고 수신에 다시 동의할 수 없습니다/);
assert.match(portalLib, /idx_privacy_requests_open_unique/);
assert.match(privacy, /현재 비밀번호를 다시 확인/);
assert.match(privacy, /truncatedCategories/);
assert.match(adminPortal, /env\.DB\.batch\(statements\)/, 'admin handling must be atomic');
assert.match(adminPortal, /삭제된 회원/, 'deletion completion must anonymize activity');
assert.match(adminPortal, /actionRows\[49\]/, 'audit cursor must not skip a row');
assert.doesNotMatch(adminPortal, /audit_logs\?select=action,user_id/);
assert.match(winner, /processing_restricted, 0\) = 0/, 'restricted members excluded from draws');
assert.match(middleware, /frame-ancestors 'none'/);
assert.match(settings, /set-privacy-password/);
assert.match(adminCommunity, /data-privacy-note/);
assert.match(backup, /다시 적용한다/);

console.log('test_privacy_rights_export_audit: ok');
