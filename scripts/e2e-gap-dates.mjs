// Focused test: exact gap dates for existing-loan import (manual + CSV) and customer history access.
// Run ONLY against a separate test database (bootstraps from owner@marketfinance.local / Finance@1234).
// Usage: API=http://localhost:4100/api node scripts/e2e-gap-dates.mjs <unique-suffix>
const BASE = process.env.API || 'http://localhost:4100/api';
const SUFFIX = process.argv[2] || `gap${Date.now().toString().slice(-5)}`;
const PW = 'Test@12345';
const pad = (n) => String(n).padStart(2, '0');
const key = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const daysAgo = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return key(d); };
const plus = (k, n) => { const [y, m, d] = k.split('-').map(Number); return key(new Date(y, m - 1, d + n)); };
const ddmmyyyy = (k) => { const [y, m, d] = k.split('-'); return `${d}-${m}-${y}`; };
const today = key(new Date());
const VD = [[0,1,2,3,4,5,6,7,8,9],[1,2,3,4,0,6,7,8,9,5],[2,3,4,0,1,7,8,9,5,6],[3,4,0,1,2,8,9,5,6,7],[4,0,1,2,3,9,5,6,7,8],[5,9,8,7,6,0,4,3,2,1],[6,5,9,8,7,1,0,4,3,2],[7,6,5,9,8,2,1,0,4,3],[8,7,6,5,9,3,2,1,0,4],[9,8,7,6,5,4,3,2,1,0]];
const VP = [[0,1,2,3,4,5,6,7,8,9],[1,5,7,6,2,8,3,0,9,4],[5,8,0,3,7,9,6,1,4,2],[8,9,1,6,0,4,3,5,2,7],[9,4,5,3,1,2,6,8,7,0],[4,2,8,6,5,7,3,9,0,1],[2,7,9,3,8,0,6,4,1,5],[7,0,4,6,9,1,3,2,5,8]];
const verhoeff = (s) => { let c = 0; s.split('').reverse().forEach((ch, i) => { c = VD[c][VP[i % 8][Number(ch)]]; }); return c === 0; };
const SEED = String(Date.now()).slice(-6); let n = 0;
const aadhaar = () => { const base = `${2 + (n % 8)}${SEED}${String(n++).padStart(4, '0')}`; for (let d = 0; d < 10; d++) if (verhoeff(base + d)) return base + d; };
const results = [];
async function call(token, method, path, body, query) {
  const url = new URL(BASE + path);
  if (query) Object.entries(query).forEach(([k, v]) => v !== undefined && url.searchParams.set(k, String(v)));
  const res = await fetch(url, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text(); let data; try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { status: res.status, data };
}
const msg = (r) => (r.data && typeof r.data === 'object' ? [].concat(r.data.message || '').join('; ') : r.data) || '';
const ok = (r, what) => { if (r.status >= 300) throw new Error(`${what}: HTTP ${r.status} ${msg(r)}`); return r.data; };
const same = (a, b, label) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${label}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); };
async function t(name, fn) { try { const d = await fn(); results.push(true); console.log(`  PASS ${name}${d ? ' — ' + d : ''}`); } catch (e) { results.push(false); console.log(`  FAIL ${name} — ${e.message}`); } }
const login = async (email, password = PW) => ok(await call(null, 'POST', '/auth/login', { email, password }), `login ${email}`);
const mail = (r) => `${SUFFIX}.${r}@credmanager.test`;
const S = {};

await t('Setup: owner → admin → branch → 2 markets → manager → 2 agents', async () => {
  const seed = (await login('owner@marketfinance.local', 'Finance@1234')).accessToken;
  const roles = Object.fromEntries(ok(await call(seed, 'GET', '/roles-permissions/roles'), 'roles').map((r) => [r.name, r.id]));
  ok(await call(seed, 'POST', '/users', { email: mail('admin'), password: PW, fullName: 'Gap Admin', roleId: roles.ADMIN }), 'admin');
  const a = await login(mail('admin')); S.admin = a.accessToken;
  S.b = ok(await call(S.admin, 'POST', '/branches', { name: `${SUFFIX} B`, code: `${SUFFIX}-B`.toUpperCase(), adminId: a.user.id }), 'branch');
  S.m1 = ok(await call(S.admin, 'POST', '/markets', { name: `${SUFFIX} M1`, branchId: S.b.id }), 'm1');
  S.m2 = ok(await call(S.admin, 'POST', '/markets', { name: `${SUFFIX} M2`, branchId: S.b.id }), 'm2');
  S.mgr = ok(await call(S.admin, 'POST', '/managers', { fullName: 'Gap Manager', email: mail('mgr'), password: PW, branchId: S.b.id }), 'manager');
  S.mgrTok = (await login(mail('mgr'))).accessToken;
  ok(await call(S.mgrTok, 'POST', '/agents', { fullName: 'Agent M1', email: mail('ag1'), password: PW, managerId: S.mgr.id, marketIds: [S.m1.id] }), 'agent 1');
  ok(await call(S.mgrTok, 'POST', '/agents', { fullName: 'Agent M2', email: mail('ag2'), password: PW, managerId: S.mgr.id, marketIds: [S.m2.id] }), 'agent 2');
  S.ag1 = (await login(mail('ag1'))).accessToken; S.ag2 = (await login(mail('ag2'))).accessToken;
});

const start = daysAgo(10);
const body = (extra = {}) => ({ marketId: S.m1.id, fullName: 'Gap Person', shopName: 'Gap Shop', aadhaarNo: aadhaar(), startDate: start, principal: 1600, totalReceivable: 2000, totalDays: 20, dailyInstallment: 100, collectedAmount: 550, gapDays: 0, ...extra });

await t('Preview with exact gap dates: gaps exactly there, paid days fill the other dates', async () => {
  const gaps = [plus(start, 1), plus(start, 3)];
  const p = ok(await call(S.mgrTok, 'POST', '/loan-import/preview', body({ gapDates: [gaps[1], gaps[0]] })), 'preview');
  same(p.errors, [], 'errors');
  same(p.gapEntries.map((g) => [g.date, g.day]), [[gaps[0], 2], [gaps[1], 4]], 'gap dates and day numbers');
  same(p.paidEntries.map((e) => e.date), [start, plus(start, 2), plus(start, 4), plus(start, 5), plus(start, 6), plus(start, 7)], 'paid dates skip the gaps');
  same(p.paidEntries.map((e) => e.amount), [100, 100, 100, 100, 100, 50], 'amounts incl. partial ₹50');
  same(p.notRecordedDays, 2, 'not recorded (10 days passed − 8 recorded)');
});

await t('Gap date errors: before start, today, repeated, count mismatch, too many days', async () => {
  const check = async (extra, re, label) => {
    const p = ok(await call(S.mgrTok, 'POST', '/loan-import/preview', body(extra)), label);
    if (!p.errors.some((e) => re.test(e))) throw new Error(`${label}: ${JSON.stringify(p.errors)}`);
  };
  await check({ gapDates: [plus(start, -1)] }, /between the start date/, 'before start');
  await check({ gapDates: [today] }, /between the start date/, 'today');
  await check({ gapDates: [plus(start, 1), plus(start, 1)] }, /repeated/, 'repeated');
  await check({ gapDates: [plus(start, 1)], gapDays: 3 }, /does not match/, 'count mismatch');
  await check({ collectedAmount: 900, gapDates: [plus(start, 1), plus(start, 2)] }, /only 10 days have passed/, 'too many days');
  const r = await call(S.mgrTok, 'POST', '/loan-import', body({ gapDates: [today] }));
  if (r.status !== 400) throw new Error('import should refuse, got ' + r.status);
});

await t('Manual import with exact gap dates stores them on those dates', async () => {
  const gaps = [plus(start, 1), plus(start, 3)];
  const r = ok(await call(S.mgrTok, 'POST', '/loan-import', body({ gapDates: gaps })), 'import');
  same([r.paidDays, r.gapDays], [6, 2], 'counts');
  const d = ok(await call(S.mgrTok, 'GET', `/shop-owners/${r.customer.id}`), 'detail');
  const tx = d.loanAccounts[0].transactions.filter((x) => x.type === 'RECEIVE');
  same(tx.filter((x) => x.isGap).map((x) => x.entryDate.slice(0, 10)).sort(), gaps, 'gap entries on exact dates');
  same(d.loanAccounts[0].stats.gapDays, 2, 'stats gap days');
  S.manual = r.customer.id;
});

await t('CSV gap_dates (DD-MM-YYYY; separated) import on exact dates; bad gap date refused', async () => {
  const gaps = [plus(start, 2), plus(start, 5)];
  const head = 'market,customer_name,aadhaar,start_date,loan_amount,total_repayable,days,daily_installment,collected,gap_dates';
  const good = `${S.m1.name},CSV Gap,${aadhaar()},${ddmmyyyy(start)},1600,2000,20,100,300,"${ddmmyyyy(gaps[0])}; ${ddmmyyyy(gaps[1])}"`;
  const bad = `${S.m1.name},CSV Bad Gap,${aadhaar()},${start},1600,2000,20,100,300,31-02-2026`;
  const csv = [head, good, bad].join('\n');
  const dry = ok(await call(S.mgrTok, 'POST', '/loan-import/bulk', { csv, dryRun: true }), 'dry run');
  same(dry.rows.map((x) => x.status), ['READY', 'ERROR'], 'statuses');
  same([dry.rows[0].paidDays, dry.rows[0].gapDays], [3, 2], 'row 2 split');
  if (!/Gap date 31-02-2026 not valid/.test(dry.rows[1].errors.join(' '))) throw new Error(dry.rows[1].errors.join(' '));
  const done = ok(await call(S.mgrTok, 'POST', '/loan-import/bulk', { csv }), 'import');
  same(done.imported, 1, 'imported');
  const d = ok(await call(S.mgrTok, 'GET', `/shop-owners/${done.rows[0].customerId}`), 'detail');
  const tx = d.loanAccounts[0].transactions.filter((x) => x.type === 'RECEIVE');
  same(tx.filter((x) => x.isGap).map((x) => x.entryDate.slice(0, 10)).sort(), gaps, 'gap dates from CSV');
  same(tx.filter((x) => !x.isGap).map((x) => x.entryDate.slice(0, 10)).sort(), [start, plus(start, 1), plus(start, 3)], 'paid dates from CSV');
});

await t('History: admin and manager see every dated entry with who handled it', async () => {
  for (const [tok, who] of [[S.admin, 'admin'], [S.mgrTok, 'manager']]) {
    const d = ok(await call(tok, 'GET', `/shop-owners/${S.manual}`), who);
    const tx = d.loanAccounts[0].transactions;
    same(tx.length, 9, `${who}: 1 loan given + 8 days`);
    if (!tx.every((x) => x.entryDate && x.transactionNo && x.manager?.user?.fullName === 'Gap Manager')) throw new Error(`${who}: entries need date, receipt no. and who handled it`);
  }
});

await t('History: the market\'s agent sees it; an agent of another market is refused', async () => {
  const a1 = ok(await call(S.ag1, 'GET', `/shop-owners/${S.manual}`), 'agent of market 1');
  same(a1.loanAccounts[0].transactions.length, 9, 'agent sees all dated entries');
  const a2 = await call(S.ag2, 'GET', `/shop-owners/${S.manual}`);
  if (![403, 404].includes(a2.status)) throw new Error('agent of market 2 should be refused, got ' + a2.status);
});

const failed = results.filter((x) => !x).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
