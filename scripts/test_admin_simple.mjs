import assert from 'node:assert';import fs from 'node:fs';
const layout=fs.readFileSync('src/layouts/AdminLayout.astro','utf8');
assert.ok(layout.includes('variant="dark"'),'dark logo');
for(const x of ['label: "SNS"','label: "에이전트"','label: "전체 제어"']) assert.ok(!layout.includes(x),x);
for(const x of ['기사 후보','검수 대기열','수집']) assert.ok(layout.includes(x),x);
const ops=fs.readFileSync('src/pages/admin/operations.astro','utf8');
assert.ok(!ops.includes('에이전트별 비용'));assert.ok(ops.includes('지금 수집'));
console.log('admin simple ok');
