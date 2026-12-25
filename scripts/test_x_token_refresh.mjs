import assert from 'node:assert';
import { getXAccessToken } from '../functions/api/admin/publishing/_x-post.ts';

// 가짜 D1: x_oauth_token 한 행만 흉내 낸다.
function fakeDb() {
  const state = { row: null };
  return {
    state,
    prepare(sql) {
      return {
        bind(...args) { this.args = args; return this; },
        async first() { return state.row; },
        async run() {
          if (sql.includes('INSERT INTO x_oauth_token')) {
            state.row = { access_token: this.args[0], refresh_token: this.args[1], expires_at: this.args[2] };
          }
          return {};
        },
        async all() { return { results: [] }; },
      };
    },
  };
}

const calls = [];
globalThis.fetch = async (url, init) => {
  calls.push({ url, init });
  return {
    ok: true,
    status: 200,
    json: async () => ({ access_token: 'new-access', refresh_token: 'rotated-refresh', expires_in: 7200 }),
  };
};

const db = fakeDb();
const env = { X_REFRESH_TOKEN: 'seed-refresh', X_CLIENT_ID: 'cid', X_CLIENT_SECRET: 'csecret' };

// 1) 씨앗 갱신 토큰으로 갱신하고 회전된 토큰 쌍을 D1에 저장한다.
assert.equal(await getXAccessToken(env, db), 'new-access');
assert.equal(calls.length, 1);
assert.equal(calls[0].url, 'https://api.x.com/2/oauth2/token');
assert.ok(String(calls[0].init.body).includes('grant_type=refresh_token'));
assert.ok(String(calls[0].init.body).includes('refresh_token=seed-refresh'));
assert.ok(calls[0].init.headers.authorization.startsWith('Basic '));
assert.equal(db.state.row.refresh_token, 'rotated-refresh');
assert.ok(db.state.row.expires_at > Date.now() + 7000_000);

// 2) 만료 전에는 다시 갱신하지 않고 저장된 토큰을 쓴다.
assert.equal(await getXAccessToken(env, db), 'new-access');
assert.equal(calls.length, 1);

// 3) 강제 갱신(401 재시도)은 D1의 회전 토큰을 쓴다.
await getXAccessToken(env, db, true);
assert.equal(calls.length, 2);
assert.ok(String(calls[1].init.body).includes('refresh_token=rotated-refresh'));

// 4) 갱신 설정이 없으면 config_missing으로 대기한다.
await assert.rejects(getXAccessToken({}, fakeDb()), /config_missing:X_REFRESH_TOKEN,X_CLIENT_ID/);

console.log('test_x_token_refresh ok');
