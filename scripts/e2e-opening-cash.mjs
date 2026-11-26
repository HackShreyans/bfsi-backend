// Focused test: opening cash at go-live, loans from before the app in reports, KYC-optional import.
// Run ONLY against a separate test database (bootstraps from owner@marketfinance.local / Finance@1234).
// Usage: API=http://localhost:4100/api node scripts/e2e-opening-cash.mjs <unique-suffix>
const BASE = process.env.API || 'http://localhost:4100/api';
const SUFFIX = process.argv[2] || `oc${Date.now().toString().slice(-5)}`;
const PW = 'Test@12345';
const pad = (n) => String(n).padStart(2, '0');
const key = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const daysAgo = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return key(d); };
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
const no = (r, what, codes) => { if (!codes.includes(r.status)) throw new Error(`${what}: expected ${codes}, got ${r.status} ${msg(r)}`); return msg(r); };
const eq = (a, b, label) => { if (Math.abs(Number(a) - Number(b)) > 0.005) throw new Error(`${label}: expected ${b}, got ${a}`); };
const same = (a, b, label) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${label}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); };
async function t(name, fn) { try { const d = await fn(); results.push(true); console.log(`  PASS ${name}${d ? ' — ' + d : ''}`); } catch (e) { results.push(false); console.log(`  FAIL ${name} — ${e.message}`); } }
const login = async (email, password = PW) => ok(await call(null, 'POST', '/auth/login', { email, password }), `login ${email}`);
const mail = (r) => `${SUFFIX}.${r}@credmanager.test`;
const S = {};

await t('Setup: owner → admin → branch → market → manager (opening ₹0) → agent', async () => {
  const seed = (await login('owner@marketfinance.local', 'Finance@1234')).accessToken;
  const roles = Object.fromEntries(ok(await call(seed, 'GET', '/roles-permissions/roles'), 'roles').map((r) => [r.name, r.id]));
  ok(await call(seed, 'POST', '/users', { email: mail('admin'), password: PW, fullName: 'OC Admin', roleId: roles.ADMIN }), 'admin');
  const a = await login(mail('admin')); S.admin = a.accessToken;
  S.b = ok(await call(S.admin, 'POST', '/branches', { name: `${SUFFIX} B`, code: `${SUFFIX}-B`.toUpperCase(), adminId: a.user.id }), 'branch');
  S.m = ok(await call(S.admin, 'POST', '/markets', { name: `${SUFFIX} M`, branchId: S.b.id }), 'market');
  S.mgr = ok(await call(S.admin, 'POST', '/managers', { fullName: 'OC Manager', email: mail('mgr'), password: PW, branchId: S.b.id }), 'manager');
  S.mgrTok = (await login(mail('mgr'))).accessToken;
  S.ag = ok(await call(S.mgrTok, 'POST', '/agents', { fullName: 'OC Agent', email: mail('ag'), password: PW, managerId: S.mgr.id, marketIds: [S.m.id] }), 'agent');
  S.agTok = (await login(mail('ag'))).accessToken;
});

await t('Admin sets opening cash ₹75,000 at go-live; it becomes the manager\'s opening cash; change is audited', async () => {
  ok(await call(S.admin, 'PATCH', `/managers/${S.mgr.id}`, { branchId: S.b.id, openingCash: 75000, openingCashNote: 'Counted at go-live' }), 'set');
  const cf = ok(await call(S.mgrTok, 'GET', '/reports/daily-cash-flow', null, { date: today }), 'cash flow');
  eq(cf.openingCash, 75000, 'opening cash');
  const audit = ok(await call(S.admin, 'GET', '/audit'), 'audit');
  const rows = Array.isArray(audit) ? audit : audit.data || [];
  if (!rows.some((r) => r.action === 'MANAGER_OPENING_CASH_SET' && /75000\.00 \(Counted at go-live\)/.test(r.detail))) throw new Error('audit entry missing');
  no(await call(S.mgrTok, 'PATCH', `/managers/${S.mgr.id}`, { openingCash: 1 }), 'manager cannot change it', [403]);
});

const imp = (extra) => ({ marketId: S.m.id, startDate: daysAgo(20), principal: 10000, totalReceivable: 12000, totalDays: 50, dailyInstallment: 240, collectedAmount: 2400, gapDays: 2, ...extra });
await t('Old loan without KYC: added, customer marked "review required", no new loan until verified', async () => {
  const r = ok(await call(S.mgrTok, 'POST', '/loan-import', imp({ fullName: 'No KYC Person', shopName: 'No KYC Shop' })), 'import without KYC');
  S.noKyc = r.customer.id;
  const d = ok(await call(S.mgrTok, 'GET', `/shop-owners/${S.noKyc}`), 'detail');
  same(d.kycStatus, 'REVIEW_REQUIRED', 'kyc status');
  no(await call(S.mgrTok, 'POST', '/money-transactions', { type: 'SEND', shopOwnerId: S.noKyc, managerId: S.mgr.id, marketId: S.m.id, amount: 500, paymentMode: 'CASH', entryDate: today, totalDays: 5, totalReceivable: 600, dailyInstallment: 120 }), 'new loan without KYC', [400]);
});

await t('Second old loan with KYC; "Money in the market" counts both, including before-app collections', async () => {
  ok(await call(S.mgrTok, 'POST', '/loan-import', imp({ fullName: 'KYC Person', aadhaarNo: aadhaar(), principal: 5000, totalReceivable: 6000, totalDays: 30, dailyInstallment: 200, collectedAmount: 1000, gapDays: 0, startDate: daysAgo(6) })), 'import with KYC');
  for (const tok of [S.mgrTok, S.admin]) {
    const p = ok(await call(tok, 'GET', '/reports/portfolio', null, { branchId: S.b.id }), 'portfolio');
    same([p.totals.runningLoans, p.totals.beforeAppLoans], [2, 2], 'loans');
    eq(p.totals.given, 15000, 'given'); eq(p.totals.repayable, 18000, 'repayable');
    eq(p.totals.collected, 3400, 'collected so far'); eq(p.totals.collectedBeforeApp, 3400, 'before app');
    eq(p.totals.outstanding, 14600, 'still to collect = 18000 − 3400');
    same(p.markets.length, 1, 'one market row'); eq(p.markets[0].outstandingBeforeAppLoans, 14600, 'outstanding of before-app loans');
  }
});

await t('Admin summary "pending" includes before-app collections (no longer overstated)', async () => {
  const s = ok(await call(S.admin, 'GET', '/reports/admin-summary', null, { branchId: S.b.id }), 'summary');
  eq(s.totalPending, 14600, 'pending'); eq(s.totalReceivable, 18000, 'receivable');
});

await t('Market summary: customer pending and remaining days include history; today\'s cash excludes it', async () => {
  const rows = ok(await call(S.admin, 'GET', '/reports/branch-market-summary', null, { branchId: S.b.id, startDate: today, endDate: today }), 'summary');
  const market = rows[0].markets.find((m) => m.id === S.m.id) || rows[0].markets[0];
  const c = market.customers.find((x) => x.id === S.noKyc) || market.customers.find((x) => /No KYC/.test(x.fullName || x.name || ''));
  eq(c.pendingAmount, 9600, 'pending = 12000 − 2400');
  same(c.remainingDays, 38, 'remaining days = 50 − (10 paid + 2 gap)');
  eq(c.collected ?? 0, 0, 'collected today (no cash yet)');
});

await t('From go-live day: today\'s collection counts as cash; day close = opening + collected, old loans not counted as given', async () => {
  const loan = ok(await call(S.mgrTok, 'GET', `/shop-owners/${S.noKyc}`), 'detail').loanAccounts[0];
  const e = ok(await call(S.agTok, 'POST', '/money-transactions', { type: 'RECEIVE', shopOwnerId: S.noKyc, loanAccountId: loan.id, managerId: S.mgr.id, marketId: S.m.id, amount: 240, paymentMode: 'CASH', entryDate: today, status: 'PENDING' }), 'collect');
  ok(await call(S.mgrTok, 'PATCH', `/money-transactions/${e.id}`, { status: 'COMPLETED' }), 'verify');
  const h = ok(await call(S.agTok, 'POST', '/cash-handovers', { submittedAmount: 240, handoverDate: today }), 'handover');
  ok(await call(S.mgrTok, 'PATCH', `/cash-handovers/${h.id}/verify`, {}), 'verify handover');
  const close = ok(await call(S.mgrTok, 'POST', '/day-close/submit-daily', { managerId: S.mgr.id, branchId: S.b.id, closeDate: today }), 'close');
  eq(close.openingCash, 75000, 'opening'); eq(close.sentAmount, 0, 'given today (old loans not counted)'); eq(close.receivedAmount, 240, 'collected'); eq(close.handoverAmount, 75240, 'closing');
  const p = ok(await call(S.mgrTok, 'GET', '/reports/portfolio'), 'portfolio');
  eq(p.totals.outstanding, 14360, 'still to collect after today');
});

await t('Opening cash is locked after the first day close', async () => {
  const m = no(await call(S.admin, 'PATCH', `/managers/${S.mgr.id}`, { openingCash: 80000 }), 'change after close', [400]);
  if (!m.includes(today)) throw new Error('message should name the first close date: ' + m);
  const cf = ok(await call(S.mgrTok, 'GET', '/reports/daily-cash-flow', null, { date: today }), 'cash flow');
  eq(cf.openingCash, 75000, 'unchanged');
});

const failed = results.filter((x) => !x).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
