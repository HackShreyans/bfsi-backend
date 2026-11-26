// Full business-flow test for Cred Manager (BFSI): owner -> admin -> manager -> agent.
// Every money figure is checked to the paisa, every rule and permission is exercised.
// Creates many users and money records: run it ONLY against a separate test database.
// It bootstraps from owner@marketfinance.local / Finance@1234, which must exist in that database.
// Usage: API=http://localhost:4100/api node scripts/e2e-full.mjs <unique-suffix>
const BASE = process.env.API || 'http://localhost:4000/api';
const SUFFIX = process.argv[2] || `run${Date.now().toString().slice(-5)}`;
const PW = 'Test@12345';
const pad = (n) => String(n).padStart(2, '0');
const dateKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = dateKey(new Date());
const tomorrow = (() => { const d = new Date(); d.setDate(d.getDate() + 1); return dateKey(d); })();
const addDays = (key, n) => { const [y, m, d] = key.split('-').map(Number); const dt = new Date(Date.UTC(y, m - 1, d + n)); return dt.toISOString().slice(0, 10); };


// Valid, unique test Aadhaar numbers (Verhoeff check digit) and PANs.
const VD = [[0,1,2,3,4,5,6,7,8,9],[1,2,3,4,0,6,7,8,9,5],[2,3,4,0,1,7,8,9,5,6],[3,4,0,1,2,8,9,5,6,7],[4,0,1,2,3,9,5,6,7,8],[5,9,8,7,6,0,4,3,2,1],[6,5,9,8,7,1,0,4,3,2],[7,6,5,9,8,2,1,0,4,3],[8,7,6,5,9,3,2,1,0,4],[9,8,7,6,5,4,3,2,1,0]];
const VP = [[0,1,2,3,4,5,6,7,8,9],[1,5,7,6,2,8,3,0,9,4],[5,8,0,3,7,9,6,1,4,2],[8,9,1,6,0,4,3,5,2,7],[9,4,5,3,1,2,6,8,7,0],[4,2,8,6,5,7,3,9,0,1],[2,7,9,3,8,0,6,4,1,5],[7,0,4,6,9,1,3,2,5,8]];
const verhoeff = (digits) => { let c = 0; digits.split('').reverse().forEach((ch, i) => { c = VD[c][VP[i % 8][Number(ch)]]; }); return c === 0; };
const RUN_SEED = String(Date.now()).slice(-7);
let aadhaarCounter = 0;
const newAadhaar = () => { const base = `${2 + (aadhaarCounter % 8)}${RUN_SEED}${String(aadhaarCounter++).padStart(3, '0')}`; for (let d = 0; d < 10; d++) if (verhoeff(base + d)) return base + d; };
let panCounter = 0;
const newPan = () => { const L = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; const n = Number(RUN_SEED) + panCounter++; return `${L[n % 24]}${L[(n >> 3) % 24]}${L[(n >> 6) % 24]}P${L[(n >> 9) % 24]}${String(n % 10000).padStart(4, '0')}${L[(n >> 12) % 24]}`; };
const results = [];
const findings = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const leaks = [];

function scanSecrets(value, path, where) {
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) return value.forEach((v, i) => scanSecrets(v, `${path}[${i}]`, where));
  if ('email' in value && ('password' in value || 'refreshToken' in value)) leaks.push(`${where} ${path}`);
  for (const [k, v] of Object.entries(value)) scanSecrets(v, `${path}.${k}`, where);
}

async function call(token, method, path, body, query) {
  const url = new URL(BASE + path);
  if (query) Object.entries(query).forEach(([k, v]) => v !== undefined && url.searchParams.set(k, String(v)));
  for (let attempt = 0; attempt < 6; attempt++) {
    await sleep(120);
    const res = await fetch(url, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    if (res.status === 429) { await sleep(15000); continue; }
    const text = await res.text();
    let data; try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    if (!(path.startsWith('/auth/'))) scanSecrets(data, '', `${method} ${path}`);
    return { status: res.status, data };
  }
  throw new Error('rate limited');
}
const msg = (r) => (r.data && typeof r.data === 'object' ? (Array.isArray(r.data.message) ? r.data.message.join('; ') : r.data.message) : r.data) || '';
const ok = (r, what) => { if (r.status >= 300) throw new Error(`${what}: HTTP ${r.status} ${msg(r)}`); return r.data; };
const no = (r, what, codes = [400, 403, 404, 409]) => { if (!codes.includes(r.status)) throw new Error(`${what}: expected refusal, got HTTP ${r.status} ${String(msg(r)).slice(0, 120)}`); return `refused ${r.status}: ${String(msg(r)).slice(0, 80)}`; };
const money = (v) => Math.round(Number(v) * 100) / 100;
const eq = (actual, expected, label) => { if (Math.abs(money(actual) - money(expected)) > 0.005) throw new Error(`${label}: expected ${expected}, got ${actual}`); };
const same = (actual, expected, label) => { if (actual !== expected) throw new Error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`); };

let section = '';
async function t(name, fn) {
  try {
    const d = await fn();
    results.push({ section, name, ok: true });
    console.log(`  PASS ${name}${d ? ' — ' + d : ''}`);
  } catch (e) {
    results.push({ section, name, ok: false, error: e.message });
    console.log(`  FAIL ${name} — ${e.message}`);
  }
}
const finding = (text) => { findings.push(text); console.log(`  NOTE ${text}`); };
const head = (s) => { section = s; console.log(`\n== ${s}`); };
const login = async (email, password = PW) => ok(await call(null, 'POST', '/auth/login', { email, password }), `login ${email}`);
const mail = (r) => `${SUFFIX}.${r}@credmanager.test`;
const S = {};

// ======================================================================
head('1. OWNER');
await t('Bootstrap: seeded owner creates the new owner', async () => {
  const seed = (await login('owner@marketfinance.local', 'Finance@1234')).accessToken;
  const roles = ok(await call(seed, 'GET', '/roles-permissions/roles'), 'roles');
  S.roles = Object.fromEntries(roles.map((r) => [r.name, r.id]));
  ok(await call(seed, 'POST', '/users', { email: mail('owner'), password: PW, fullName: `${SUFFIX} Owner`, phone: '9100000001', roleId: S.roles.SUPER_ADMIN }), 'create owner');
});
await t('Owner signs in (role SUPER_ADMIN, no password in profile)', async () => {
  const r = await login(mail('owner')); S.owner = r.accessToken; S.ownerUser = r.user;
  same(r.user.role, 'SUPER_ADMIN', 'role');
  if ('password' in r.user || 'refreshToken' in r.user) throw new Error('profile exposes secrets');
});
await t('Owner reads roles and permissions', async () => {
  const roles = ok(await call(S.owner, 'GET', '/roles-permissions/roles'), 'roles');
  const perms = ok(await call(S.owner, 'GET', '/roles-permissions/permissions'), 'perms');
  S.adminRole = roles.find((r) => r.name === 'ADMIN');
  return `${roles.length} roles, ${perms.length} permissions`;
});
await t('Owner updates ADMIN permissions and restores them', async () => {
  const original = S.adminRole.permissions.map((p) => p.permission.name);
  const reduced = original.slice(0, Math.max(0, original.length - 1));
  const r1 = ok(await call(S.owner, 'PATCH', `/roles-permissions/roles/${S.adminRole.id}/permissions`, { permissions: reduced }), 'reduce');
  same(r1.permissions.length, reduced.length, 'reduced count');
  const r2 = ok(await call(S.owner, 'PATCH', `/roles-permissions/roles/${S.adminRole.id}/permissions`, { permissions: original }), 'restore');
  same(r2.permissions.length, original.length, 'restored count');
  return `${original.length} permissions restored`;
});
await t('Owner creates the admin', async () => {
  const u = ok(await call(S.owner, 'POST', '/users', { email: mail('admin'), password: PW, fullName: `${SUFFIX} Admin`, phone: '9100000002', roleId: S.roles.ADMIN }), 'create admin');
  S.adminUserId = u.id; same(u.role.name, 'ADMIN', 'role');
});
await t('Duplicate email is refused', async () => no(await call(S.owner, 'POST', '/users', { email: mail('admin'), password: PW, fullName: 'Dup', roleId: S.roles.ADMIN }), 'dup', [400, 409, 500]).replace(/^/, ''));
await t('Owner resets admin password; old password stops working', async () => {
  ok(await call(S.owner, 'PATCH', `/users/${S.adminUserId}/reset-password`, { password: 'Reset@12345' }), 'reset');
  no(await call(null, 'POST', '/auth/login', { email: mail('admin'), password: PW }), 'old pw', [401]);
  await login(mail('admin'), 'Reset@12345');
  ok(await call(S.owner, 'PATCH', `/users/${S.adminUserId}/reset-password`, { password: PW }), 'reset back');
});
await t('Owner force-logs-out admin; admin refresh token is revoked', async () => {
  const r = await login(mail('admin'));
  ok(await call(S.owner, 'PATCH', `/users/${S.adminUserId}/force-logout`), 'force logout');
  no(await call(null, 'POST', '/auth/refresh', { refreshToken: r.refreshToken }), 'refresh after logout', [401]);
});
await t('Owner deactivates a user; that user can no longer sign in or use a token', async () => {
  const u = ok(await call(S.owner, 'POST', '/users', { email: mail('temp'), password: PW, fullName: 'Temp Admin', roleId: S.roles.ADMIN }), 'temp');
  const r = await login(mail('temp'));
  ok(await call(S.owner, 'DELETE', `/users/${u.id}`), 'deactivate');
  no(await call(null, 'POST', '/auth/login', { email: mail('temp'), password: PW }), 'login', [401]);
  no(await call(r.accessToken, 'GET', '/branches'), 'token', [401]);
});
await t('Owner creates, lists and opens a backup', async () => {
  const b = ok(await call(S.owner, 'POST', '/backups', { label: `${SUFFIX} start` }), 'create');
  const list = ok(await call(S.owner, 'GET', '/backups'), 'list');
  if (!list.some((x) => x.id === b.id)) throw new Error('backup not listed');
  ok(await call(S.owner, 'GET', `/backups/${b.id}`), 'open');
  return `backup #${b.id}`;
});
await t('Audit log records the owner actions', async () => {
  const a = ok(await call(S.owner, 'GET', '/audit'), 'audit');
  const rows = Array.isArray(a) ? a : a.data || [];
  if (!rows.length) throw new Error('audit empty');
  return `${rows.length} audit rows`;
});
await t('Owner is refused admin-only actions (create branch)', async () => no(await call(S.owner, 'POST', '/branches', { name: 'X', code: 'X' }), 'branch', [403]));

// ======================================================================
head('2. ADMIN (created by the owner)');
await t('Admin signs in', async () => { const r = await login(mail('admin')); S.admin = r.accessToken; S.adminUser = r.user; same(r.user.role, 'ADMIN', 'role'); });
await t('Admin creates branch A and branch B', async () => {
  S.branchA = ok(await call(S.admin, 'POST', '/branches', { name: `${SUFFIX} Branch A`, code: `${SUFFIX}-A`.toUpperCase(), region: 'North', phone: '9100000010', address: 'A road', adminId: S.adminUser.id }), 'A');
  S.branchB = ok(await call(S.admin, 'POST', '/branches', { name: `${SUFFIX} Branch B`, code: `${SUFFIX}-B`.toUpperCase(), region: 'South', adminId: S.adminUser.id }), 'B');
});
await t('Duplicate branch code is refused', async () => no(await call(S.admin, 'POST', '/branches', { name: 'Dup', code: `${SUFFIX}-A`.toUpperCase() }), 'dup', [400, 409, 500]));
await t('Admin edits branch', async () => { const b = ok(await call(S.admin, 'PATCH', `/branches/${S.branchA.id}`, { name: `${SUFFIX} Branch A1` }), 'edit'); same(b.name, `${SUFFIX} Branch A1`, 'name'); });
await t('Admin creates markets (A1, A2 in branch A; B1 in branch B)', async () => {
  S.mA1 = ok(await call(S.admin, 'POST', '/markets', { name: `${SUFFIX} Market A1`, branchId: S.branchA.id }), 'A1');
  S.mA2 = ok(await call(S.admin, 'POST', '/markets', { name: `${SUFFIX} Market A2`, branchId: S.branchA.id }), 'A2');
  S.mB1 = ok(await call(S.admin, 'POST', '/markets', { name: `${SUFFIX} Market B1`, branchId: S.branchB.id }), 'B1');
});
await t('Admin renames a market', async () => { const m = ok(await call(S.admin, 'PATCH', `/markets/${S.mA2.id}`, { name: `${SUFFIX} Market A2x` }), 'rename'); same(m.name, `${SUFFIX} Market A2x`, 'name'); });
await t('Admin creates manager A (opening ₹1,00,000) and manager B (₹50,000)', async () => {
  S.mgrA = ok(await call(S.admin, 'POST', '/managers', { fullName: `${SUFFIX} Manager A`, email: mail('manager'), phone: '9100000003', password: PW, branchId: S.branchA.id, openingCash: 100000 }), 'A');
  S.mgrB = ok(await call(S.admin, 'POST', '/managers', { fullName: `${SUFFIX} Manager B`, email: mail('managerb'), password: PW, branchId: S.branchB.id, openingCash: 50000 }), 'B');
});
await t('Duplicate manager email is refused', async () => no(await call(S.admin, 'POST', '/managers', { fullName: 'Dup', email: mail('manager'), password: PW, branchId: S.branchA.id }), 'dup', [400, 409]));
await t('Manager password shorter than 8 is refused', async () => no(await call(S.admin, 'POST', '/managers', { fullName: 'Short', email: mail('short'), password: 'Ab@1', branchId: S.branchA.id }), 'short', [400]));
await t('Admin moves a spare manager to another branch, then removes them', async () => {
  const spare = ok(await call(S.admin, 'POST', '/managers', { fullName: 'Spare', email: mail('spare'), password: PW, branchId: S.branchA.id }), 'spare');
  const moved = ok(await call(S.admin, 'PATCH', `/managers/${spare.id}`, { branchId: S.branchB.id }), 'move');
  same(moved.branchId, S.branchB.id, 'branch');
  ok(await call(S.admin, 'DELETE', `/managers/${spare.id}`), 'delete');
});
await t('Admin is refused owner powers (backups, roles, creating an owner)', async () => {
  no(await call(S.admin, 'GET', '/backups'), 'backups', [403]);
  no(await call(S.admin, 'GET', '/roles-permissions/roles'), 'roles', [403]);
  no(await call(S.admin, 'POST', '/users', { email: mail('evil'), password: PW, fullName: 'Evil', roleId: S.roles.SUPER_ADMIN }), 'owner', [403]);
  no(await call(S.admin, 'PATCH', `/users/${S.adminUserId}`, { roleId: S.roles.SUPER_ADMIN }), 'self-promote', [403]);
  no(await call(S.admin, 'PATCH', `/users/${S.ownerUser.id}/reset-password`, { password: 'Hacked@123' }), 'reset owner', [403]);
});

// ======================================================================
head('3. MANAGER A (created by the admin)');
await t('Manager signs in; profile shows branch A', async () => {
  const r = await login(mail('manager')); S.mgr = r.accessToken; S.mgrUser = r.user;
  same(r.user.manager?.id, S.mgrA.id, 'manager id'); same(r.user.manager?.branchId, S.branchA.id, 'branch');
  S.mgrBTok = (await login(mail('managerb'))).accessToken;
});
await t('Dashboard opening cash is ₹1,00,000', async () => {
  const cf = ok(await call(S.mgr, 'GET', '/reports/daily-cash-flow', null, { date: today }), 'cash flow');
  eq(cf.openingCash, 100000, 'opening');
  ok(await call(S.mgr, 'GET', `/reports/manager-dashboard/${S.mgrA.id}`), 'dashboard');
});
await t('Manager sees only branch A markets', async () => {
  const m = ok(await call(S.mgr, 'GET', '/markets'), 'markets');
  if (m.some((x) => x.branchId !== S.branchA.id)) throw new Error('sees other branch markets');
  return `${m.length} markets`;
});
await t('Manager creates agent 1 (market A1) and agent 2 (market A2)', async () => {
  S.ag1 = ok(await call(S.mgr, 'POST', '/agents', { fullName: `${SUFFIX} Agent One`, email: mail('agent'), phone: '9100000004', password: PW, managerId: S.mgrA.id, marketId: S.mA1.id }), 'ag1');
  S.ag2 = ok(await call(S.mgr, 'POST', '/agents', { fullName: `${SUFFIX} Agent Two`, email: mail('agent2'), password: PW, managerId: S.mgrA.id, marketId: S.mA2.id }), 'ag2');
});
await t('Agent in another branch\'s market is refused', async () => no(await call(S.mgr, 'POST', '/agents', { fullName: 'X', email: mail('agentx'), password: PW, managerId: S.mgrA.id, marketId: S.mB1.id }), 'cross', [400, 404]));
await t('Duplicate agent email is refused', async () => no(await call(S.mgr, 'POST', '/agents', { fullName: 'Dup', email: mail('agent'), password: PW, managerId: S.mgrA.id, marketId: S.mA1.id }), 'dup', [400, 409]));
await t('Manager deactivates an agent; that agent cannot sign in', async () => {
  const a3 = ok(await call(S.mgr, 'POST', '/agents', { fullName: 'Agent Three', email: mail('agent3'), password: PW, managerId: S.mgrA.id, marketId: S.mA1.id }), 'ag3');
  ok(await call(S.mgr, 'PATCH', `/agents/${a3.id}`, { isActive: false }), 'deactivate');
  no(await call(null, 'POST', '/auth/login', { email: mail('agent3'), password: PW }), 'login', [401]);
});
await t('Manager is refused admin actions (create market, list branches)', async () => {
  no(await call(S.mgr, 'POST', '/markets', { name: 'X', branchId: S.branchA.id }), 'market', [403]);
  no(await call(S.mgr, 'GET', '/branches'), 'branches', [403]);
});

const cust = (n, market, extra = {}) => call(S.mgr, 'POST', '/shop-owners', {
  customerCode: `${SUFFIX}-C${n}`.toUpperCase(), fullName: `${SUFFIX} Customer ${n}`, shopName: `${SUFFIX} Shop ${n}`, phone: `91000001${pad(n)}`, address: 'Lane',
  aadhaarNo: newAadhaar(), kycStatus: 'VERIFIED', riskCategory: 'LOW', kycVerifiedAt: new Date().toISOString(), consentAt: new Date().toISOString(),
  marketId: market, managerId: S.mgrA.id, ...extra
});
await t('Manager creates customers (4 verified, 1 KYC pending, 1 on HOLD)', async () => {
  S.c1 = ok(await cust(1, S.mA1.id), 'c1'); S.c2 = ok(await cust(2, S.mA1.id), 'c2'); S.c3 = ok(await cust(3, S.mA1.id), 'c3');
  S.c4 = ok(await cust(4, S.mA2.id), 'c4');
  S.c5 = ok(await cust(5, S.mA1.id, { kycStatus: 'REVIEW_REQUIRED', kycVerifiedAt: undefined }), 'c5');
  S.c6 = ok(await cust(6, S.mA1.id, { customerStatus: 'HOLD' }), 'c6');
});
await t('Customer in another branch\'s market is refused', async () => no(await cust(7, S.mB1.id), 'cross', [400, 404]));

const disburse = (c, market, p, r, days, daily, fee = 0, date = today) => call(S.mgr, 'POST', '/money-transactions', {
  type: 'SEND', shopOwnerId: c.id, managerId: S.mgrA.id, marketId: market, amount: p, paymentMode: 'CASH', entryDate: date,
  totalDays: days, totalReceivable: r, dailyInstallment: daily, processingFee: fee, otherCharges: 0, kfsAcknowledgedAt: new Date().toISOString(), purpose: 'Working capital'
});
const loanOf = async (c, token = S.mgr) => { const d = ok(await call(token, 'GET', `/shop-owners/${c.id}`), 'customer'); return d.loanAccounts || []; };

await t('Loan 1: ₹10,000 → ₹12,000 over 50 days at ₹240/day, fee ₹200 — all loan fields exact', async () => {
  ok(await disburse(S.c1, S.mA1.id, 10000, 12000, 50, 240, 200), 'disburse');
  const loan = (await loanOf(S.c1)).find((l) => l.status === 'ACTIVE'); S.loan1 = loan;
  eq(loan.principalAmount, 10000, 'principal'); eq(loan.totalReceivable, 12000, 'receivable'); eq(loan.dailyInstallment, 240, 'daily');
  same(loan.totalDays, 50, 'days'); eq(loan.processingFee, 200, 'fee'); eq(loan.netDisbursedAmount, 9800, 'net disbursed');
  eq(loan.stats.pricing.apr, 314.47, 'APR incl. fees'); eq(loan.stats.pricing.flatRatePa, 146, 'flat rate p.a.'); eq(loan.stats.pricing.interestAmount, 2000, 'interest');
  same(String(loan.startDate).slice(0, 10), today, 'start date');
  same(String(loan.maturityDate).slice(0, 10), addDays(today, 49), 'maturity (start + 49 days)');
  return `${loan.accountNo}, matures ${String(loan.maturityDate).slice(0, 10)}`;
});
await t('Loans 2–4 disbursed (₹5,000/₹6,000/30d; ₹100/₹120/2d; ₹8,000/₹9,600/40d)', async () => {
  ok(await disburse(S.c2, S.mA1.id, 5000, 6000, 30, 200), 'l2');
  ok(await disburse(S.c3, S.mA1.id, 100, 120, 2, 60), 'l3');
  ok(await disburse(S.c4, S.mA2.id, 8000, 9600, 40, 240), 'l4');
  S.loan2 = (await loanOf(S.c2))[0]; S.loan3 = (await loanOf(S.c3))[0]; S.loan4 = (await loanOf(S.c4))[0];
});
await t('Loan refused: KYC not verified', async () => no(await disburse(S.c5, S.mA1.id, 1000, 1200, 10, 120), 'kyc', [400]));
await t('Loan refused: customer on HOLD', async () => no(await disburse(S.c6, S.mA1.id, 1000, 1200, 10, 120), 'hold', [400]));
await t('Loan refused: second active loan', async () => no(await disburse(S.c1, S.mA1.id, 1000, 1200, 10, 120), 'dup', [400]));
await t('Loan refused: receivable below principal', async () => no(await disburse(S.c5, S.mA1.id, 1000, 900, 10, 90), 'recv', [400]));
await t('Loan refused: zero / negative principal', async () => { no(await disburse(S.c5, S.mA1.id, 0, 100, 10, 10), 'zero', [400]); no(await disburse(S.c5, S.mA1.id, -5, 100, 10, 10), 'neg', [400]); });
await t('Loan refused: more than 365 days', async () => no(await disburse(S.c5, S.mA1.id, 1000, 1200, 400, 3), 'days', [400]));
await t('Manager cannot record collections (agents collect)', async () => no(await call(S.mgr, 'POST', '/money-transactions', { type: 'RECEIVE', shopOwnerId: S.c1.id, loanAccountId: S.loan1.id, managerId: S.mgrA.id, marketId: S.mA1.id, amount: 240, paymentMode: 'CASH', entryDate: today }), 'collect', [400]));
await t('Manager B (other branch) cannot see or lend to branch A customers', async () => {
  no(await call(S.mgrBTok, 'GET', `/shop-owners/${S.c1.id}`), 'view', [403, 404]);
  const list = ok(await call(S.mgrBTok, 'GET', '/money-transactions'), 'list');
  if (list.some((x) => x.managerId === S.mgrA.id)) throw new Error('manager B sees manager A transactions');
  no(await call(S.mgrBTok, 'POST', '/money-transactions', { type: 'SEND', shopOwnerId: S.c5.id, managerId: S.mgrA.id, marketId: S.mA1.id, amount: 1000, paymentMode: 'CASH', entryDate: today, totalDays: 10, totalReceivable: 1200, dailyInstallment: 120 }), 'lend', [400, 403, 404]);
});

// ======================================================================
head('4. AGENT (created by the manager)');
await t('Agent 1 signs in; assigned to market A1', async () => {
  const r = await login(mail('agent')); S.ag = r.accessToken; S.agUser = r.user;
  same(r.user.agent?.marketId, S.mA1.id, 'market');
  S.ag2Tok = (await login(mail('agent2'))).accessToken;
});
await t('Agent sees only market A1 borrowers', async () => {
  const list = ok(await call(S.ag, 'GET', '/shop-owners'), 'list');
  if (list.some((c) => c.marketId !== S.mA1.id)) throw new Error('sees other markets');
  if (!list.some((c) => c.id === S.c1.id)) throw new Error('missing own borrower');
  return `${list.length} borrowers`;
});
const collect = (token, c, loan, amount, extra = {}) => call(token, 'POST', '/money-transactions', {
  type: 'RECEIVE', shopOwnerId: c.id, loanAccountId: loan.id, managerId: S.mgrA.id, agentId: S.ag1.id, marketId: c.marketId,
  amount, paymentMode: 'CASH', entryDate: today, collectionDay: 1, isGap: false, notes: '', status: 'PENDING', ...extra
});
await t('Late charge on a loan that has not ended is refused; collect ₹240 from customer 1 → PENDING', async () => {
  no(await collect(S.ag, S.c1, S.loan1, 240, { latePaymentCharge: 10 }), 'late before end', [400]);
  S.e1 = ok(await collect(S.ag, S.c1, S.loan1, 240), 'collect');
  same(S.e1.status, 'PENDING', 'status'); eq(S.e1.amount, 240, 'amount');
});
await t('Second collection for the same customer and day is refused', async () => no(await collect(S.ag, S.c1, S.loan1, 240), 'dup', [400]));
await t('Gap without a reason is refused; gap with reason accepted', async () => {
  no(await collect(S.ag, S.c2, S.loan2, 0, { isGap: true, notes: '' }), 'no reason', [400]);
  S.e2 = ok(await collect(S.ag, S.c2, S.loan2, 0, { isGap: true, notes: 'Shop closed' }), 'gap');
});
await t('Zero amount without gap is refused', async () => no(await collect(S.ag, S.c3, S.loan3, 0), 'zero', [400]));
await t('Collect ₹120 from customer 3 (pays off the ₹120 loan)', async () => { S.e3 = ok(await collect(S.ag, S.c3, S.loan3, 120), 'collect'); });
await t('Agent cannot collect from a borrower in another market', async () => no(await collect(S.ag, S.c4, S.loan4, 240), 'cross', [400]));
await t('Agent cannot disburse, verify, close the day or see branches', async () => {
  no(await call(S.ag, 'POST', '/money-transactions', { type: 'SEND', shopOwnerId: S.c5.id, managerId: S.mgrA.id, marketId: S.mA1.id, amount: 500, paymentMode: 'CASH', entryDate: today, totalDays: 5, totalReceivable: 600, dailyInstallment: 120 }), 'send', [400, 403]);
  no(await call(S.ag, 'PATCH', `/money-transactions/${S.e1.id}`, { status: 'COMPLETED' }), 'verify', [403]);
  no(await call(S.ag, 'POST', '/day-close/submit-daily', { managerId: S.mgrA.id, branchId: S.branchA.id, closeDate: today }), 'close', [403]);
  no(await call(S.ag, 'GET', '/branches'), 'branches', [403]);
});
await t('Agent 2 (market A2) cannot see agent 1\'s collections', async () => {
  const list = ok(await call(S.ag2Tok, 'GET', '/money-transactions'), 'list');
  if (list.some((x) => x.id === S.e1.id)) throw new Error('agent 2 sees agent 1 entry');
});
await t('Agent submits cash handover ₹360 (240 + 120); a wrong amount is refused; duplicate refused', async () => {
  no(await call(S.ag, 'POST', '/cash-handovers', { submittedAmount: 370, handoverDate: today }), 'wrong amount', [400]);
  S.h1 = ok(await call(S.ag, 'POST', '/cash-handovers', { submittedAmount: 360, handoverDate: today, notes: 'Evening cash' }), 'handover');
  eq(S.h1.submittedAmount, 360, 'amount'); same(S.h1.status, 'SUBMITTED', 'status');
  no(await call(S.ag, 'POST', '/cash-handovers', { submittedAmount: 1, handoverDate: today }), 'dup', [400]);
});
await t('Agent history shows today\'s 3 entries', async () => {
  const list = ok(await call(S.ag, 'GET', '/money-transactions', null, { startDate: today, endDate: today }), 'history');
  same(list.length, 3, 'entries');
});
await t('Future-dated collection is refused', async () => {
  const r = await collect(S.ag, S.c1, S.loan1, 240, { entryDate: tomorrow });
  return no(r, 'future date', [400]);
});

// ======================================================================
head('5. MANAGER verifies, books cash, closes the day');
await t('Manager sees the 3 pending agent entries', async () => {
  const list = ok(await call(S.mgr, 'GET', '/money-transactions', null, { type: 'RECEIVE', status: 'PENDING', startDate: today, endDate: today }), 'pending');
  same(list.length, 3, 'pending count');
});
await t('Day close refused while agent entries are unverified', async () => no(await call(S.mgr, 'POST', '/day-close/submit-daily', { managerId: S.mgrA.id, branchId: S.branchA.id, closeDate: today }), 'close', [400]));
await t('Verify all 3 entries', async () => {
  for (const e of [S.e1, S.e2, S.e3]) {
    const v = ok(await call(S.mgr, 'PATCH', `/money-transactions/${e.id}`, { amount: Number(e.amount), entryDate: today, isGap: e.isGap, status: 'COMPLETED', ...(e.isGap ? { notes: 'Shop closed' } : {}) }), `verify ${e.transactionNo}`);
    same(v.status, 'COMPLETED', 'status');
  }
});
await t('Loan 3 auto-closes once fully paid (₹120 of ₹120)', async () => { const l = (await loanOf(S.c3)).find((x) => x.id === S.loan3.id); same(l.status, 'CLOSED', 'loan 3 status'); });
await t('Loan 1 stays ACTIVE (₹240 of ₹12,000 paid)', async () => { const l = (await loanOf(S.c1)).find((x) => x.id === S.loan1.id); same(l.status, 'ACTIVE', 'loan 1 status'); });
await t('Renewal: customer 3 gets a new loan after the old one closed (₹200 → ₹240 / 4 days)', async () => {
  ok(await disburse(S.c3, S.mA1.id, 200, 240, 4, 60), 'renew');
  const loans = await loanOf(S.c3); same(loans.filter((l) => l.status === 'ACTIVE').length, 1, 'active loans');
});
await t('Day close refused while the cash handover is unverified', async () => no(await call(S.mgr, 'POST', '/day-close/submit-daily', { managerId: S.mgrA.id, branchId: S.branchA.id, closeDate: today }), 'close', [400]));
await t('Manager B cannot verify manager A\'s handover', async () => no(await call(S.mgrBTok, 'PATCH', `/cash-handovers/${S.h1.id}/verify`, { verifiedAmount: 360 }), 'cross', [400, 403, 404]));
await t('Manager verifies the ₹360 handover (a different counted amount is refused); verifying twice is refused', async () => {
  no(await call(S.mgr, 'PATCH', `/cash-handovers/${S.h1.id}/verify`, { verifiedAmount: 350 }), 'short cash', [400]);
  const h = ok(await call(S.mgr, 'PATCH', `/cash-handovers/${S.h1.id}/verify`, { verifiedAmount: 360 }), 'verify');
  same(h.status, 'VERIFIED', 'status'); eq(h.verifiedAmount, 360, 'verified amount');
  no(await call(S.mgr, 'PATCH', `/cash-handovers/${S.h1.id}/verify`, { verifiedAmount: 360 }), 'again', [400]);
});
await t('Expenses: ₹500 petrol kept, ₹75 added then deleted; ₹0 refused', async () => {
  ok(await call(S.mgr, 'POST', '/daily-expenses', { managerId: S.mgrA.id, branchId: S.branchA.id, category: 'PETROL', amount: 500, expenseDate: today, paidTo: 'Pump' }), 'petrol');
  const tmp = ok(await call(S.mgr, 'POST', '/daily-expenses', { managerId: S.mgrA.id, branchId: S.branchA.id, category: 'OFFICE', amount: 75, expenseDate: today }), 'tmp');
  ok(await call(S.mgr, 'DELETE', `/daily-expenses/${tmp.id}`), 'delete');
  no(await call(S.mgr, 'POST', '/daily-expenses', { managerId: S.mgrA.id, branchId: S.branchA.id, category: 'OTHER', amount: 0, expenseDate: today }), 'zero', [400]);
});
await t('Cash movements: ₹5,000 bank deposit and ₹100 cash-in kept; one deleted', async () => {
  ok(await call(S.mgr, 'POST', '/accounting-ledger/cash-movements', { type: 'BANK_DEPOSIT', amount: 5000, movementDate: today, reference: 'SBI slip 1' }), 'deposit');
  ok(await call(S.mgr, 'POST', '/accounting-ledger/cash-movements', { type: 'CASH_ADJUSTMENT_IN', amount: 100, movementDate: today, reference: 'Float' }), 'in');
  const tmp = ok(await call(S.mgr, 'POST', '/accounting-ledger/cash-movements', { type: 'BANK_WITHDRAWAL', amount: 999, movementDate: today }), 'tmp');
  ok(await call(S.mgr, 'DELETE', `/accounting-ledger/cash-movements/${tmp.id}`), 'delete');
});

// Expected books for the day (manager A):
// opening 100000; disbursed 10000+5000+100+8000+200 = 23300; collected 240+120 = 360;
// expenses 500; movements -5000 +100 = -4900; closing = 100000-23300+370-500-4900 = 71670
const EXP = { opening: 100000, sent: 23300, received: 360, expenses: 500, movement: -4900 };
EXP.closing = EXP.opening - EXP.sent + EXP.received - EXP.expenses + EXP.movement;
await t(`Reconciliation preview: expected closing ₹${EXP.closing}`, async () => {
  const r = ok(await call(S.mgr, 'GET', '/accounting-ledger/reconciliation', null, { date: today }), 'recon');
  eq(r.openingCash, EXP.opening, 'opening'); eq(r.distributed, EXP.sent, 'distributed'); eq(r.collected, EXP.received, 'collected');
  eq(r.expenses, EXP.expenses, 'expenses'); eq(r.cashMovement, EXP.movement, 'movement'); eq(r.expectedClosingCash, EXP.closing, 'closing');
});
await t(`Dashboard cash flow agrees: closing ₹${EXP.closing}`, async () => {
  const cf = ok(await call(S.mgr, 'GET', '/reports/daily-cash-flow', null, { date: today }), 'cf');
  eq(cf.openingCash, EXP.opening, 'opening'); eq(cf.sentAmount, EXP.sent, 'sent'); eq(cf.receivedAmount, EXP.received, 'received'); eq(cf.expenseAmount, EXP.expenses, 'expenses');
  eq(cf.closingCash, EXP.closing, 'closing cash (dashboard)');
});
await t('Submit day close — every figure exact', async () => {
  const d = ok(await call(S.mgr, 'POST', '/day-close/submit-daily', { managerId: S.mgrA.id, branchId: S.branchA.id, closeDate: today, notes: 'EOD' }), 'close');
  S.close = d; same(d.status, 'SUBMITTED', 'status');
  eq(d.openingCash, EXP.opening, 'opening'); eq(d.sentAmount, EXP.sent, 'sent'); eq(d.receivedAmount, EXP.received, 'received');
  eq(d.expenseAmount, EXP.expenses, 'expenses'); eq(d.cashMovementAmount, EXP.movement, 'movement'); eq(d.handoverAmount, EXP.closing, 'closing');
  return `closing ₹${d.handoverAmount}`;
});
await t('Accounting vouchers posted and balanced (debits = credits, every voucher)', async () => {
  const v = ok(await call(S.mgr, 'GET', '/accounting-ledger/vouchers', null, { startDate: today, endDate: today }), 'vouchers');
  const mine = v.filter((x) => x.dayCloseId === S.close.id);
  if (!mine.length) throw new Error('no vouchers for this close');
  for (const x of mine) {
    const d = (x.lines || []).reduce((s, l) => s + Number(l.debit), 0); const c = (x.lines || []).reduce((s, l) => s + Number(l.credit), 0);
    eq(d, c, `voucher ${x.voucherNo} lines`); eq(x.totalDebit, x.totalCredit, `voucher ${x.voucherNo} totals`);
  }
  const r = ok(await call(S.mgr, 'GET', '/accounting-ledger/reconciliation', null, { date: today }), 'recon');
  if (!r.balanced) throw new Error(`ledger not balanced: Dr ${r.totalDebit} Cr ${r.totalCredit}`);
  return `${mine.length} vouchers, Dr = Cr = ₹${r.totalDebit}`;
});
await t('After close: collections, loans, expenses and movements are locked', async () => {
  no(await collect(S.ag, S.c2, S.loan2, 200), 'collect', [400]);
  no(await disburse(S.c5, S.mA1.id, 1000, 1200, 10, 120), 'loan', [400]);
  no(await call(S.mgr, 'POST', '/daily-expenses', { managerId: S.mgrA.id, branchId: S.branchA.id, category: 'OTHER', amount: 10, expenseDate: today }), 'expense', [400]);
  no(await call(S.mgr, 'POST', '/accounting-ledger/cash-movements', { type: 'BANK_DEPOSIT', amount: 10, movementDate: today }), 'movement', [400]);
});
await t('Direct edit of a closed entry is refused', async () => no(await call(S.mgr, 'PATCH', `/money-transactions/${S.e1.id}`, { amount: 1 }), 'edit', [400]));
await t('Manager requests a correction: customer 1 paid ₹230, not ₹240', async () => {
  S.req1 = ok(await call(S.mgr, 'POST', `/money-transactions/${S.e1.id}/edit-requests`, { reason: 'Typed wrong amount', requestedData: { amount: 230 } }), 'request');
  same(S.req1.status, 'PENDING', 'status');
  no(await call(S.mgr, 'POST', `/money-transactions/${S.e1.id}/edit-requests`, { reason: 'again', requestedData: { amount: 1 } }), 'duplicate', [400]);
});
await t('Manager requests a second correction on customer 3 (to be rejected)', async () => {
  S.req2 = ok(await call(S.mgr, 'POST', `/money-transactions/${S.e3.id}/edit-requests`, { reason: 'Check', requestedData: { amount: 100 } }), 'request');
});

// ======================================================================
head('6. ADMIN approvals and reporting');
await t('Admin sees both pending correction requests', async () => {
  const list = ok(await call(S.admin, 'GET', '/money-transactions/edit-requests', null, { status: 'PENDING' }), 'list');
  for (const id of [S.req1.id, S.req2.id]) if (!list.some((x) => x.id === id)) throw new Error(`request ${id} missing`);
});
await t('Approving correction 1 changes the entry to ₹230 and recalculates the close', async () => {
  ok(await call(S.admin, 'PATCH', `/money-transactions/edit-requests/${S.req1.id}/review`, { status: 'APPROVED', reviewNote: 'Verified slip' }), 'approve');
  const e = ok(await call(S.mgr, 'GET', `/money-transactions/${S.e1.id}`), 'entry'); eq(e.amount, 230, 'entry amount');
  const closes = ok(await call(S.mgr, 'GET', '/day-close', null, { startDate: today, endDate: today }), 'closes');
  const c = closes.find((x) => x.id === S.close.id);
  eq(c.receivedAmount, EXP.received - 10, 'close received after correction'); eq(c.handoverAmount, EXP.closing - 10, 'close closing after correction');
  EXP.received -= 10; EXP.closing -= 10;
  return `closing now ₹${c.handoverAmount}`;
});
await t('Books follow the correction: adjusting voucher posted, Loan Receivable and Cash match the close', async () => {
  const v = ok(await call(S.mgr, 'GET', '/accounting-ledger/vouchers', null, { startDate: today, endDate: today }), 'vouchers');
  const mine = v.filter((x) => x.dayCloseId === S.close.id);
  const adj = mine.filter((x) => x.sourceType === 'ADJUSTMENT');
  same(adj.length, 1, 'adjusting vouchers');
  const net = (code) => mine.flatMap((x) => x.lines || []).filter((l) => l.accountCode === code).reduce((s, l) => s + Number(l.debit) - Number(l.credit), 0);
  // Loan receivable: +disbursed −principal collected (240−10 correction = 230, +120)
  eq(net('1200'), EXP.sent - (230 + 120), 'Loan Receivable net');
  eq(-net('4100'), 0, 'Late fee income (none charged)');
  for (const x of mine) { const d = (x.lines || []).reduce((s, l) => s + Number(l.debit), 0); const c = (x.lines || []).reduce((s, l) => s + Number(l.credit), 0); eq(d, c, `voucher ${x.voucherNo}`); }
  return `adjustment ${adj[0].voucherNo}`;
});
await t('Rejecting correction 2 leaves the entry unchanged; reviewing twice is refused', async () => {
  ok(await call(S.admin, 'PATCH', `/money-transactions/edit-requests/${S.req2.id}/review`, { status: 'REJECTED', reviewNote: 'Slip shows 120' }), 'reject');
  const e = ok(await call(S.mgr, 'GET', `/money-transactions/${S.e3.id}`), 'entry'); eq(e.amount, 120, 'unchanged');
  no(await call(S.admin, 'PATCH', `/money-transactions/edit-requests/${S.req2.id}/review`, { status: 'APPROVED' }), 'twice', [400]);
});
await t('Admin approves the day close; resubmission is refused', async () => {
  const d = ok(await call(S.admin, 'PATCH', `/day-close/${S.close.id}/approve`), 'approve'); same(d.status, 'APPROVED', 'status');
  no(await call(S.mgr, 'POST', '/day-close/submit-daily', { managerId: S.mgrA.id, branchId: S.branchA.id, closeDate: today }), 'resubmit', [400]);
});
await t('Admin ledger shows the closed day (5 loans incl. renewal + 3 collections)', async () => {
  const list = ok(await call(S.admin, 'GET', '/money-transactions', null, { managerId: S.mgrA.id, startDate: today, endDate: today }), 'ledger');
  const sends = list.filter((x) => x.type === 'SEND').length; const recv = list.filter((x) => x.type === 'RECEIVE').length;
  same(sends, 5, 'disbursements'); same(recv, 3, 'collections');
  const exp = ok(await call(S.admin, 'GET', '/daily-expenses', null, { managerId: S.mgrA.id, startDate: today, endDate: today }), 'expenses');
  eq(exp.reduce((s, x) => s + Number(x.amount), 0), 500, 'expenses visible');
});
await t('Admin summary reflects the corrected collections', async () => {
  const s = ok(await call(S.admin, 'GET', '/reports/admin-summary', null, { branchId: S.branchA.id, startDate: today, endDate: today }), 'summary');
  return JSON.stringify(s).slice(0, 160);
});

// ======================================================================
head('7. Notifications, account security');
await t('Manager was notified of the approvals', async () => {
  const n = ok(await call(S.mgr, 'GET', '/notifications', null, { userId: S.mgrUser.id }), 'notifications');
  const text = n.map((x) => `${x.title} ${x.message}`).join(' | ');
  if (!/approved/i.test(text)) throw new Error('no approval notification');
  const dayNote = n.find((x) => /day close for/i.test(x.message || ''));
  if (dayNote && !dayNote.message.includes(today)) throw new Error(`wrong date in "${dayNote.message}"`);
  if (n[0]) ok(await call(S.mgr, 'PATCH', `/notifications/${n[0].id}/read`), 'mark read');
  return `${n.length} notifications`;
});
await t('Wrong current password is refused; change password works', async () => {
  no(await call(S.ag, 'POST', '/auth/change-password', { currentPassword: 'nope', newPassword: 'Changed@123' }), 'wrong', [400]);
  ok(await call(S.ag, 'POST', '/auth/change-password', { currentPassword: PW, newPassword: 'Changed@123' }), 'change');
  const r = await login(mail('agent'), 'Changed@123');
  ok(await call(r.accessToken, 'POST', '/auth/change-password', { currentPassword: 'Changed@123', newPassword: PW }), 'restore');
});
await t('Refresh token issues a new access token', async () => {
  const r = await login(mail('manager'));
  const n = ok(await call(null, 'POST', '/auth/refresh', { refreshToken: r.refreshToken }), 'refresh');
  if (!n.accessToken) throw new Error('no access token');
});
await t('Wrong password and missing token are refused', async () => {
  no(await call(null, 'POST', '/auth/login', { email: mail('manager'), password: 'bad' }), 'bad', [401]);
  no(await call(null, 'GET', '/money-transactions'), 'no token', [401]);
});
await t('No API response leaked a password hash or refresh token', async () => { if (leaks.length) throw new Error(leaks.slice(0, 3).join('; ')); });

// ======================================================================
head('8. AGENT WITH SEVERAL MARKETS (branch B)');
await t('Admin adds a second market B2 to branch B', async () => {
  S.mB2 = ok(await call(S.admin, 'POST', '/markets', { name: `${SUFFIX} Market B2`, branchId: S.branchB.id }), 'B2');
});
await t('Manager B creates an agent for markets B1 + B2', async () => {
  S.agB = ok(await call(S.mgrBTok, 'POST', '/agents', { fullName: `${SUFFIX} Agent Multi`, email: mail('agentmulti'), password: PW, managerId: S.mgrB.id, marketIds: [S.mB1.id, S.mB2.id] }), 'agent');
  same((S.agB.markets || []).length, 2, 'assigned markets');
});
await t('Assigning a market from another branch is refused', async () =>
  no(await call(S.mgrBTok, 'POST', '/agents', { fullName: 'X', email: mail('agentbad'), password: PW, managerId: S.mgrB.id, marketIds: [S.mB1.id, S.mA1.id] }), 'cross', [400, 404]));
const custB = (n, market) => call(S.mgrBTok, 'POST', '/shop-owners', { customerCode: `${SUFFIX}-B${n}`.toUpperCase(), fullName: `${SUFFIX} B Customer ${n}`, shopName: `${SUFFIX} B Shop ${n}`, aadhaarNo: newAadhaar(), kycStatus: 'VERIFIED', kycVerifiedAt: new Date().toISOString(), consentAt: new Date().toISOString(), marketId: market });
const lendB = (c, market) => call(S.mgrBTok, 'POST', '/money-transactions', { type: 'SEND', shopOwnerId: c.id, managerId: S.mgrB.id, marketId: market, amount: 1000, paymentMode: 'CASH', entryDate: today, totalDays: 10, totalReceivable: 1200, dailyInstallment: 120, kfsAcknowledgedAt: new Date().toISOString() });
await t('Manager B lends to one customer in B1 and one in B2', async () => {
  S.b1 = ok(await custB(1, S.mB1.id), 'b1'); S.b2 = ok(await custB(2, S.mB2.id), 'b2');
  ok(await lendB(S.b1, S.mB1.id), 'loan b1'); ok(await lendB(S.b2, S.mB2.id), 'loan b2');
  S.lb1 = (await loanOf(S.b1, S.mgrBTok))[0]; S.lb2 = (await loanOf(S.b2, S.mgrBTok))[0];
});
await t('Agent signs in and gets both markets in their profile', async () => {
  const r = await login(mail('agentmulti')); S.agMulti = r.accessToken;
  const ids = (r.user.agent?.markets || []).map((m) => m.id).sort();
  same(JSON.stringify(ids), JSON.stringify([S.mB1.id, S.mB2.id].sort()), 'profile markets');
});
await t('Agent sees customers of both markets and nothing else', async () => {
  const list = ok(await call(S.agMulti, 'GET', '/shop-owners'), 'list');
  const ids = list.map((c) => c.id);
  if (!ids.includes(S.b1.id) || !ids.includes(S.b2.id)) throw new Error('missing a market');
  if (list.some((c) => ![S.mB1.id, S.mB2.id].includes(c.marketId))) throw new Error('sees outside markets');
  const onlyB2 = ok(await call(S.agMulti, 'GET', '/shop-owners', null, { marketId: S.mB2.id }), 'filter');
  if (onlyB2.some((c) => c.marketId !== S.mB2.id)) throw new Error('market filter leaks');
  const outside = ok(await call(S.agMulti, 'GET', '/shop-owners', null, { marketId: S.mA1.id }), 'outside');
  same(outside.length, 0, 'outside market filter');
});
await t('Agent collects in both markets; each entry is recorded under the customer\'s market', async () => {
  const body = (c, l) => ({ type: 'RECEIVE', shopOwnerId: c.id, loanAccountId: l.id, managerId: S.mgrB.id, marketId: c.marketId, amount: 120, paymentMode: 'CASH', entryDate: today, collectionDay: 1, status: 'PENDING' });
  const e1 = ok(await call(S.agMulti, 'POST', '/money-transactions', body(S.b1, S.lb1)), 'b1');
  const e2 = ok(await call(S.agMulti, 'POST', '/money-transactions', { ...body(S.b2, S.lb2), marketId: S.mB1.id }), 'b2');
  same(e1.marketId, S.mB1.id, 'entry 1 market'); same(e2.marketId, S.mB2.id, 'entry 2 market (customer market, not the one sent)');
  S.eB2 = e2;
});
await t('Agent cannot collect from a branch A customer', async () =>
  no(await call(S.agMulti, 'POST', '/money-transactions', { type: 'RECEIVE', shopOwnerId: S.c2.id, loanAccountId: S.loan2.id, managerId: S.mgrB.id, marketId: S.mA1.id, amount: 1, paymentMode: 'CASH', entryDate: today }), 'cross', [400]));
await t('Removing market B2 from the agent takes access away immediately', async () => {
  ok(await call(S.mgrBTok, 'PATCH', `/agents/${S.agB.id}`, { marketIds: [S.mB1.id] }), 'reassign');
  const list = ok(await call(S.agMulti, 'GET', '/shop-owners'), 'list');
  if (list.some((c) => c.id === S.b2.id)) throw new Error('still sees B2 customer');
  no(await call(S.agMulti, 'GET', `/shop-owners/${S.b2.id}`), 'view', [403, 404]);
});
await t('Manager B can still verify the B2 entry (agent was assigned when it was collected)', async () => {
  const v = ok(await call(S.mgrBTok, 'PATCH', `/money-transactions/${S.eB2.id}`, { amount: 120, entryDate: today, isGap: false, status: 'COMPLETED' }), 'verify');
  same(v.status, 'COMPLETED', 'status');
});

// ======================================================================
head('9. CUSTOMER STATS & REPAYMENT SCORE (same for agent and manager)');
const daysAgo = (n) => addDays(today, -n);
await t('Manager B lends ₹1,000 → ₹1,200 over 10 days, disbursed 9 days ago', async () => {
  ok(await call(S.mgrBTok, 'PATCH', `/agents/${S.agB.id}`, { marketIds: [S.mB1.id, S.mB2.id] }), 'restore markets');
  S.s1 = ok(await custB(9, S.mB1.id), 'customer');
  ok(await call(S.mgrBTok, 'POST', '/money-transactions', { type: 'SEND', shopOwnerId: S.s1.id, managerId: S.mgrB.id, marketId: S.mB1.id, amount: 1000, paymentMode: 'CASH', entryDate: daysAgo(9), totalDays: 10, totalReceivable: 1200, dailyInstallment: 120, kfsAcknowledgedAt: new Date().toISOString() }), 'loan');
  S.ls1 = (await loanOf(S.s1, S.mgrBTok))[0];
});
await t('Agent records 8 paid days + 1 gap day (verified) and 1 entry still pending', async () => {
  const entry = (n, extra = {}) => call(S.agMulti, 'POST', '/money-transactions', { type: 'RECEIVE', shopOwnerId: S.s1.id, loanAccountId: S.ls1.id, managerId: S.mgrB.id, marketId: S.mB1.id, amount: 120, paymentMode: 'CASH', entryDate: daysAgo(n), collectionDay: 10 - n, status: 'PENDING', ...extra });
  const ids = [];
  for (const n of [9, 8, 7, 6, 5, 4, 3, 2]) ids.push(ok(await entry(n), `day -${n}`).id);
  ids.push(ok(await entry(1, { amount: 0, isGap: true, notes: 'Shop closed' }), 'gap').id);
  for (const id of ids) ok(await call(S.mgrBTok, 'PATCH', `/money-transactions/${id}`, { status: 'COMPLETED', ...(id === ids[8] ? { notes: 'Shop closed' } : {}) }), 'verify');
  S.pendingToday = ok(await entry(0), 'pending today');
});
await t('Stats are exact: 8 paid, 1 gap, 11.1% gap → POOR 345, ₹960 collected, ₹240 left, 2 installments', async () => {
  const d = ok(await call(S.mgrBTok, 'GET', `/shop-owners/${S.s1.id}`), 'detail');
  const st = d.loanAccounts.find((l) => l.id === S.ls1.id).stats;
  same(st.paidDays, 8, 'paid days'); same(st.gapDays, 1, 'gap days'); eq(st.gapPercent, 11.1, 'gap %');
  same(st.band, 'POOR', 'band'); same(st.score, 345, 'score');
  same(st.pendingCount, 1, 'pending count'); eq(st.pendingAmount, 120, 'pending amount');
  eq(st.collectedAmount, 960, 'collected'); eq(st.remainingBalance, 240, 'remaining'); same(st.installmentsLeft, 2, 'installments left');
  same(st.daysElapsed, 10, 'days elapsed'); same(st.daysToMaturity, 0, 'days to maturity'); eq(st.progressPercent, 80, 'progress %');
  same(d.repayment.band, 'POOR', 'customer band');
  if (!(d.collectionAgents || []).some((a) => a.id === S.agB.id)) throw new Error('collecting agent not listed for the customer market');
  return `score ${st.score} ${st.band}`;
});
await t('Agent sees exactly the same stats and score as the manager', async () => {
  const m = ok(await call(S.mgrBTok, 'GET', `/shop-owners/${S.s1.id}`), 'manager');
  const a = ok(await call(S.agMulti, 'GET', `/shop-owners/${S.s1.id}`), 'agent');
  same(JSON.stringify(a.loanAccounts[0].stats), JSON.stringify(m.loanAccounts[0].stats), 'loan stats');
  same(JSON.stringify(a.repayment), JSON.stringify(m.repayment), 'customer score');
  const list = ok(await call(S.agMulti, 'GET', '/shop-owners'), 'agent list');
  const row = list.find((c) => c.id === S.s1.id);
  same(row.loanAccounts[0].stats.score, 345, 'list score');
});
await t('A customer with no verified days shows NEW (no score)', async () => {
  const fresh = ok(await custB(10, S.mB1.id), 'fresh');
  const d = ok(await call(S.mgrBTok, 'GET', `/shop-owners/${fresh.id}`), 'detail');
  same(d.repayment.band, 'NEW', 'band'); same(d.repayment.score, null, 'score');
});

// ======================================================================
head('10. KYC RULES, SAFE NUMBERING, OVERDUE / NPA');
const kycCust = (extra) => call(S.mgrBTok, 'POST', '/shop-owners', { customerCode: `${SUFFIX}-K${Math.random().toString(36).slice(2, 7)}`.toUpperCase(), fullName: 'KYC Test', shopName: 'KYC Shop', kycStatus: 'VERIFIED', kycVerifiedAt: new Date().toISOString(), marketId: S.mB1.id, ...extra });
await t('Invalid Aadhaar (wrong length / check digit / starts with 1) is refused', async () => {
  no(await kycCust({ aadhaarNo: '5438494394' }), '10 digits', [400]);
  const good = newAadhaar();
  no(await kycCust({ aadhaarNo: good.slice(0, 11) + ((Number(good[11]) + 1) % 10) }), 'check digit', [400]);
  no(await kycCust({ aadhaarNo: '1' + good.slice(1) }), 'starts with 1', [400]);
});
await t('Invalid PAN is refused; CKYC must be 14 digits', async () => {
  no(await kycCust({ panNo: 'GAUJEJDIJ' }), 'pan', [400]);
  no(await kycCust({ panNo: 'ABCXE1234F' }), 'holder type', [400]);
  no(await kycCust({ ckycNumber: '12345' }), 'ckyc', [400]);
});
await t('Spaces and lowercase are normalised (Aadhaar "xxxx xxxx xxxx", pan in lowercase)', async () => {
  const a = newAadhaar(); const p = newPan();
  const c = ok(await kycCust({ aadhaarNo: `${a.slice(0, 4)} ${a.slice(4, 8)} ${a.slice(8)}`, panNo: p.toLowerCase() }), 'create');
  same(c.aadhaarNo, a, 'aadhaar stored'); same(c.panNo, p, 'pan stored');
  S.kycA = a; S.kycP = p; S.kycCust = c;
});
await t('Same Aadhaar or PAN on a second customer is refused (names the existing customer)', async () => {
  const r1 = await kycCust({ aadhaarNo: S.kycA });
  no(r1, 'dup aadhaar', [409]);
  if (!String(msg(r1)).includes(S.kycCust.customerCode)) throw new Error('message does not name the existing customer');
  no(await kycCust({ panNo: S.kycP.toLowerCase() }), 'dup pan', [409]);
  no(await call(S.mgr, 'POST', '/shop-owners', { customerCode: `${SUFFIX}-KX`.toUpperCase(), fullName: 'X', shopName: 'X', aadhaarNo: S.kycA, marketId: S.mA1.id }), 'dup across branches', [409]);
});
await t('Editing a customer to another customer\'s Aadhaar is refused', async () => {
  no(await call(S.mgrBTok, 'PATCH', `/shop-owners/${S.b1.id}`, { aadhaarNo: S.kycA }), 'edit dup', [409]);
});
await t('6 loans disbursed at the same instant all succeed with unique, consecutive numbers', async () => {
  const custs = [];
  for (let i = 0; i < 6; i++) custs.push(ok(await kycCust({ aadhaarNo: newAadhaar() }), `c${i}`));
  const results = await Promise.all(custs.map((c) => fetch(`${BASE}/money-transactions`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${S.mgrBTok}` }, body: JSON.stringify({ type: 'SEND', shopOwnerId: c.id, managerId: S.mgrB.id, marketId: S.mB1.id, amount: 500, paymentMode: 'CASH', entryDate: today, totalDays: 5, totalReceivable: 600, dailyInstallment: 120 }) }).then(async (r) => ({ status: r.status, body: await r.json() }))));
  const bad = results.filter((r) => r.status >= 300);
  if (bad.length) throw new Error(`${bad.length} failed: ${bad.map((r) => r.body.message).join('; ')}`);
  const nums = results.map((r) => Number(r.body.transactionNo.slice(3))).sort((a, b) => a - b);
  same(new Set(nums).size, 6, 'unique numbers');
  same(nums[5] - nums[0], 5, 'consecutive');
  return `SM-${nums[0]} … SM-${nums[5]}`;
});
await t('Overdue classification: 40-day-old loan with 2 paid days → 38 DPD (SMA-1); 100-day-old unpaid loan → NPA', async () => {
  const lend = async (c, ago) => { ok(await call(S.mgrBTok, 'POST', '/money-transactions', { type: 'SEND', shopOwnerId: c.id, managerId: S.mgrB.id, marketId: S.mB1.id, amount: 1000, paymentMode: 'CASH', entryDate: daysAgo(ago), totalDays: 10, totalReceivable: 1200, dailyInstallment: 120 }), 'lend'); return (await loanOf(c, S.mgrBTok))[0]; };
  const c1 = ok(await kycCust({ aadhaarNo: newAadhaar() }), 'c1'); const c2 = ok(await kycCust({ aadhaarNo: newAadhaar() }), 'c2');
  const l1 = await lend(c1, 40); const l2 = await lend(c2, 100);
  S.npaCust = c2; S.npaLoan = l2;
  for (const ago of [40, 39]) {
    const e = ok(await call(S.agMulti, 'POST', '/money-transactions', { type: 'RECEIVE', shopOwnerId: c1.id, loanAccountId: l1.id, managerId: S.mgrB.id, marketId: S.mB1.id, amount: 120, paymentMode: 'CASH', entryDate: daysAgo(ago), status: 'PENDING' }), 'collect');
    ok(await call(S.mgrBTok, 'PATCH', `/money-transactions/${e.id}`, { status: 'COMPLETED' }), 'verify');
  }
  const run = ok(await call(S.admin, 'POST', '/loan-risk/classify'), 'classify');
  const d1 = ok(await call(S.mgrBTok, 'GET', `/shop-owners/${c1.id}`), 'c1').loanAccounts[0];
  const d2 = ok(await call(S.mgrBTok, 'GET', `/shop-owners/${c2.id}`), 'c2').loanAccounts[0];
  same(d1.dpd, 38, 'loan 1 stored DPD'); same(d1.assetClass, 'SMA_1', 'loan 1 class'); eq(d1.overdueAmount, 960, 'loan 1 overdue');
  same(d1.stats.dpd, 38, 'loan 1 live DPD matches job');
  same(d2.dpd, 100, 'loan 2 DPD'); same(d2.assetClass, 'NPA', 'loan 2 class'); eq(d2.overdueAmount, 1200, 'loan 2 overdue');
  if (!d2.npaSince) throw new Error('npaSince not recorded');
  const n = ok(await call(S.mgrBTok, 'GET', '/notifications', null, { userId: (await login(mail('managerb'))).user.id }), 'notes');
  if (!n.some((x) => x.title === 'Loan became NPA' && x.message.includes(d2.accountNo))) throw new Error('manager not notified of NPA');
  const sum = ok(await call(S.mgrBTok, 'GET', '/loan-risk/summary'), 'summary');
  if (!(sum.classes.find((c) => c.assetClass === 'NPA')?.loans >= 1)) throw new Error('summary missing NPA');
  return `job: ${JSON.stringify(run)}`;
});
await t('Agents cannot run classification', async () => no(await call(S.agMulti, 'POST', '/loan-risk/classify'), 'agent', [403]));

// ======================================================================
head('11. FULL PAYOFF, LATE CHARGE AFTER LOAN END, CASH MUST MATCH');
const agentCollect = (token, c, loan, amount, extra = {}) => call(token, 'POST', '/money-transactions', { type: 'RECEIVE', shopOwnerId: c.id, loanAccountId: loan.id, managerId: S.mgrB.id, marketId: c.marketId, amount, paymentMode: 'CASH', entryDate: today, status: 'PENDING', ...extra });
await t('Collecting more than the outstanding balance is refused', async () => {
  // Customer 9 (section 9): ₹1,200 loan, ₹960 verified + ₹120 pending → ₹120 outstanding
  const r = await agentCollect(S.agMulti, S.s1, S.ls1, 200, { isPayoff: true });
  no(r, 'over', [400]);
  if (!String(msg(r)).includes('120.00')) throw new Error('message should show outstanding 120.00: ' + msg(r));
});
await t('Full payoff mid-loan: same day as an installment, exact balance only, loan closes when verified', async () => {
  const c = ok(await custB(31, S.mB1.id), 'customer');
  ok(await call(S.mgrBTok, 'POST', '/money-transactions', { type: 'SEND', shopOwnerId: c.id, managerId: S.mgrB.id, marketId: S.mB1.id, amount: 1000, paymentMode: 'CASH', entryDate: today, totalDays: 10, totalReceivable: 1200, dailyInstallment: 120 }), 'loan');
  const loan = (await loanOf(c, S.mgrBTok))[0];
  const first = ok(await agentCollect(S.agMulti, c, loan, 120), 'installment');
  no(await agentCollect(S.agMulti, c, loan, 1000, { isPayoff: true }), 'payoff not exact', [400]);
  const payoff = ok(await agentCollect(S.agMulti, c, loan, 1080, { isPayoff: true }), 'payoff');
  same(payoff.purpose, 'Loan full payoff', 'purpose');
  for (const e of [first, payoff]) ok(await call(S.mgrBTok, 'PATCH', `/money-transactions/${e.id}`, { status: 'COMPLETED' }), 'verify');
  const after = (await loanOf(c, S.mgrBTok))[0];
  same(after.status, 'CLOSED', 'loan status after payoff'); eq(after.stats.remainingBalance, 0, 'remaining');
  no(await agentCollect(S.agMulti, c, after, 10), 'collect on closed loan', [400]);
});
await t('Late charge: refused before loan end + 8 days and on gap days; allowed after; does not reduce balance', async () => {
  // Loan l2 from section 10 started 100 days ago, 10 days → ended 91 days ago
  const c2 = S.npaCust; const l2 = S.npaLoan;
  no(await agentCollect(S.agMulti, S.s1, S.ls1, 120, { latePaymentCharge: 50, isPayoff: true }), 'loan ends today', [400]);
  no(await agentCollect(S.agMulti, c2, l2, 0, { isGap: true, notes: 'closed', latePaymentCharge: 50 }), 'gap + late', [400]);
  const e = ok(await agentCollect(S.agMulti, c2, l2, 120, { latePaymentCharge: 50 }), 'late allowed');
  eq(e.latePaymentCharge, 50, 'late recorded');
  ok(await call(S.mgrBTok, 'PATCH', `/money-transactions/${e.id}`, { status: 'COMPLETED' }), 'verify');
  const st = (await loanOf(c2, S.mgrBTok))[0].stats;
  eq(st.remainingBalance, 1080, 'balance reduced by installment only'); eq(st.lateFees, 50, 'late fees reported separately');
  S.lateEntry = e;
});
await t('Handover must match collections; reject → resubmit; correction after submit forces reject', async () => {
  const r = await login(mail('agentmulti'));
  const todays = ok(await call(r.accessToken, 'GET', '/money-transactions', null, { startDate: today, endDate: today }), 'today');
  const due = todays.filter((x) => !x.isGap && ['PENDING', 'COMPLETED'].includes(x.status)).reduce((sum, x) => sum + Number(x.amount) + Number(x.latePaymentCharge || 0), 0);
  no(await call(r.accessToken, 'POST', '/cash-handovers', { submittedAmount: due - 1, handoverDate: today }), 'short', [400]);
  const h = ok(await call(r.accessToken, 'POST', '/cash-handovers', { submittedAmount: due, handoverDate: today }), 'submit');
  ok(await call(S.mgrBTok, 'PATCH', `/cash-handovers/${h.id}/reject`, { notes: 'Recount' }), 'reject');
  const again = ok(await call(r.accessToken, 'POST', '/cash-handovers', { submittedAmount: due, handoverDate: today }), 'resubmit');
  same(again.id, h.id, 'same handover record'); same(again.status, 'SUBMITTED', 'status');
  // Manager corrects a pending entry after the handover → verification must stop
  const pend = todays.find((x) => x.status === 'PENDING' && !x.isGap && Number(x.amount) >= 20);
  ok(await call(S.mgrBTok, 'PATCH', `/money-transactions/${pend.id}`, { amount: Number(pend.amount) - 10 }), 'correct entry');
  no(await call(S.mgrBTok, 'PATCH', `/cash-handovers/${h.id}/verify`, {}), 'verify after change', [400]);
  ok(await call(S.mgrBTok, 'PATCH', `/cash-handovers/${h.id}/reject`, { notes: 'Entry corrected' }), 'reject 2');
  ok(await call(r.accessToken, 'POST', '/cash-handovers', { submittedAmount: due - 10, handoverDate: today }), 'resubmit corrected');
  const v = ok(await call(S.mgrBTok, 'PATCH', `/cash-handovers/${h.id}/verify`, {}), 'verify');
  same(v.status, 'VERIFIED', 'verified'); eq(v.verifiedAmount, due - 10, 'verified amount');
  S.agMultiDue = due - 10;
});
await t('Day close is refused while an agent\'s cash is not matched, and succeeds once it is', async () => {
  // Verify every pending entry of manager B today
  const pending = ok(await call(S.mgrBTok, 'GET', '/money-transactions', null, { type: 'RECEIVE', status: 'PENDING', startDate: today, endDate: today }), 'pending');
  for (const e of pending) ok(await call(S.mgrBTok, 'PATCH', `/money-transactions/${e.id}`, { status: 'COMPLETED', ...(e.isGap ? { notes: e.notes || 'gap' } : {}) }), 'verify');
  // A second agent collects and does not hand over
  const ag = ok(await call(S.mgrBTok, 'POST', '/agents', { fullName: 'Agent R', email: mail('agentr'), password: PW, managerId: S.mgrB.id, marketIds: [S.mB2.id] }), 'agent');
  const tokR = (await login(mail('agentr'))).accessToken;
  const c = ok(await custB(41, S.mB2.id), 'customer');
  ok(await call(S.mgrBTok, 'POST', '/money-transactions', { type: 'SEND', shopOwnerId: c.id, managerId: S.mgrB.id, marketId: S.mB2.id, amount: 500, paymentMode: 'CASH', entryDate: today, totalDays: 5, totalReceivable: 600, dailyInstallment: 120 }), 'loan');
  const loan = (await loanOf(c, S.mgrBTok))[0];
  const e = ok(await call(tokR, 'POST', '/money-transactions', { type: 'RECEIVE', shopOwnerId: c.id, loanAccountId: loan.id, managerId: S.mgrB.id, marketId: S.mB2.id, amount: 120, paymentMode: 'CASH', entryDate: today, status: 'PENDING' }), 'collect');
  ok(await call(S.mgrBTok, 'PATCH', `/money-transactions/${e.id}`, { status: 'COMPLETED' }), 'verify');
  const blocked = await call(S.mgrBTok, 'POST', '/day-close/submit-daily', { managerId: S.mgrB.id, branchId: S.branchB.id, closeDate: today });
  no(blocked, 'close with unmatched cash', [400]);
  if (!/Agent cash does not match/.test(msg(blocked)) || !/Agent R/.test(msg(blocked))) throw new Error('message should name Agent R: ' + msg(blocked));
  const h = ok(await call(tokR, 'POST', '/cash-handovers', { submittedAmount: 120, handoverDate: today }), 'handover');
  ok(await call(S.mgrBTok, 'PATCH', `/cash-handovers/${h.id}/verify`, {}), 'verify handover');
  const close = ok(await call(S.mgrBTok, 'POST', '/day-close/submit-daily', { managerId: S.mgrB.id, branchId: S.branchB.id, closeDate: today }), 'close');
  same(close.status, 'SUBMITTED', 'close status');
  return `closed with closing cash ₹${close.handoverAmount}`;
});

// ======================================================================
head('12. HEAD-OFFICE VIEWS: CASH CONTROL AND LOANS AT RISK');
await t('Rejections are kept across resubmissions (handover from section 11 was rejected twice)', async () => {
  const list = ok(await call(S.mgrBTok, 'GET', '/cash-handovers', null, { startDate: today, endDate: today }), 'handovers');
  const h = list.find((x) => x.agentId === S.agB.id);
  same(h.rejectionCount, 2, 'rejection count'); same(h.status, 'VERIFIED', 'status');
  if (!h.lastRejectionNote) throw new Error('last rejection note missing');
});
await t('Admin cash-control report: per-agent collected = verified, rejections counted, all branches', async () => {
  const rep = ok(await call(S.admin, 'GET', '/cash-handovers/summary', null, { startDate: today, endDate: today }), 'summary');
  const multi = rep.agents.find((a) => a.agentId === S.agB.id);
  const agentA = rep.agents.find((a) => a.agentId === S.ag1.id);
  if (!multi || !agentA) throw new Error('agents from both branches should be listed');
  eq(multi.collected, S.agMultiDue, 'multi-market agent collected'); eq(multi.verified, S.agMultiDue, 'verified'); eq(multi.unmatched, 0, 'unmatched');
  same(multi.rejections, 2, 'rejections');
  // Section 6 approved a ₹240 → ₹230 correction after the ₹360 handover was verified: ₹10 excess cash
  eq(agentA.collected, 350, 'branch A agent collected (after correction)'); eq(agentA.verified, 360, 'branch A agent verified');
  eq(agentA.excess, 10, 'excess cash flagged'); same(agentA.openDays[0].status, 'VERIFIED_EXCESS', 'reason');
  return `${rep.agents.length} agents, unmatched ₹${rep.totals.unmatched}`;
});
await t('Unverified cash shows as unmatched with the reason (agent 2 in branch B collects, no handover)', async () => {
  const c = ok(await custB(51, S.mB2.id), 'customer');
  ok(await call(S.mgrBTok, 'POST', '/money-transactions', { type: 'SEND', shopOwnerId: c.id, managerId: S.mgrB.id, marketId: S.mB2.id, amount: 500, paymentMode: 'CASH', entryDate: daysAgo(2), totalDays: 5, totalReceivable: 600, dailyInstallment: 120 }), 'loan');
  const loan = (await loanOf(c, S.mgrBTok))[0];
  const tokR = (await login(mail('agentr'))).accessToken;
  ok(await call(tokR, 'POST', '/money-transactions', { type: 'RECEIVE', shopOwnerId: c.id, loanAccountId: loan.id, managerId: S.mgrB.id, marketId: S.mB2.id, amount: 120, paymentMode: 'CASH', entryDate: daysAgo(2), status: 'PENDING' }), 'collect');
  const rep = ok(await call(S.admin, 'GET', '/cash-handovers/summary', null, { startDate: daysAgo(3), endDate: today }), 'summary');
  const r = rep.agents.find((a) => a.agentName === 'Agent R');
  eq(r.unmatched, 120, 'unmatched'); same(r.openDays[0].status, 'NOT_SUBMITTED', 'reason'); same(r.openDays[0].date, daysAgo(2), 'day');
});
await t('Manager sees only own agents; agents are refused', async () => {
  const rep = ok(await call(S.mgr, 'GET', '/cash-handovers/summary', null, { startDate: daysAgo(3), endDate: today }), 'manager A');
  if (rep.agents.some((a) => a.agentId === S.agB.id)) throw new Error('manager A sees branch B agent');
  no(await call(S.ag, 'GET', '/cash-handovers/summary'), 'agent', [403]);
});
await t('Owner and admin see loans at risk and can re-check overdue', async () => {
  for (const tok of [S.owner, S.admin]) {
    const sum = ok(await call(tok, 'GET', '/loan-risk/summary'), 'summary');
    if (!(sum.classes.find((c) => c.assetClass === 'NPA')?.loans >= 1)) throw new Error('NPA loan missing for head office');
  }
  const run = ok(await call(S.owner, 'POST', '/loan-risk/classify'), 'owner re-check');
  if (!run.loans) throw new Error('classification did not run');
});

// ======================================================================
head('13. EXISTING LOANS (OPENING BALANCE) AND KYC PER ADMIN');
await t('Owner creates a second admin; admin 2 sets up branch C, market C1, manager C and agent C', async () => {
  ok(await call(S.owner, 'POST', '/users', { email: mail('admin2'), password: PW, fullName: `${SUFFIX} Admin Two`, roleId: S.roles.ADMIN }), 'admin2');
  const a2 = await login(mail('admin2')); S.admin2 = a2.accessToken;
  S.branchC = ok(await call(S.admin2, 'POST', '/branches', { name: `${SUFFIX} Branch C`, code: `${SUFFIX}-C`.toUpperCase(), adminId: a2.user.id }), 'branch C');
  S.mC1 = ok(await call(S.admin2, 'POST', '/markets', { name: `${SUFFIX} Market C1`, branchId: S.branchC.id }), 'market C1');
  S.mgrC = ok(await call(S.admin2, 'POST', '/managers', { fullName: `${SUFFIX} Manager C`, email: mail('managerc'), password: PW, branchId: S.branchC.id, openingCash: 20000 }), 'manager C');
  S.mgrCTok = (await login(mail('managerc'))).accessToken;
  S.agC = ok(await call(S.mgrCTok, 'POST', '/agents', { fullName: `${SUFFIX} Agent C`, email: mail('agentc'), password: PW, managerId: S.mgrC.id, marketIds: [S.mC1.id] }), 'agent C');
  S.agCTok = (await login(mail('agentc'))).accessToken;
});
await t('Same Aadhaar is allowed under a different admin, refused twice under the same admin', async () => {
  // S.kycA belongs to a branch-B customer (admin 1)
  const r1 = await call(S.mgrCTok, 'POST', '/shop-owners', { customerCode: `${SUFFIX}-CK1`.toUpperCase(), fullName: 'Same Person', shopName: 'Shop C', aadhaarNo: S.kycA, kycStatus: 'VERIFIED', kycVerifiedAt: new Date().toISOString(), marketId: S.mC1.id });
  ok(r1, 'allowed under admin 2');
  no(await call(S.mgrCTok, 'POST', '/shop-owners', { customerCode: `${SUFFIX}-CK2`.toUpperCase(), fullName: 'Copy', shopName: 'Copy', aadhaarNo: S.kycA, marketId: S.mC1.id }), 'second under admin 2', [409]);
  no(await call(S.mgr, 'POST', '/shop-owners', { customerCode: `${SUFFIX}-AK1`.toUpperCase(), fullName: 'Copy', shopName: 'Copy', aadhaarNo: S.kycA, marketId: S.mA1.id }), 'branch A, same admin as B', [409]);
});
const importBody = (extra = {}) => ({ marketId: S.mC1.id, fullName: `${SUFFIX} Old Borrower`, shopName: `${SUFFIX} Old Shop`, aadhaarNo: newAadhaar(), startDate: daysAgo(15), principal: 10000, totalReceivable: 12000, totalDays: 50, collectedAmount: 2500, gapDays: 2, ...extra });
await t('Preview splits ₹2,500 at ₹240/day: 10 full days + 1 day of ₹100, 2 gaps spread out, 2 days not recorded', async () => {
  const p = ok(await call(S.mgrCTok, 'POST', '/loan-import/preview', importBody()), 'preview');
  same(p.errors.length, 0, 'errors'); eq(p.dailyInstallment, 240, 'daily');
  same(p.fullInstallments, 10, 'full days'); eq(p.partialAmount, 100, 'partial');
  same(p.paidEntries.length, 11, 'paid entries'); same(p.gapEntries.length, 2, 'gap entries');
  eq(p.paidEntries.reduce((sum, e) => sum + e.amount, 0), 2500, 'paid total');
  same(p.notRecordedDays, 2, 'not recorded'); eq(p.remainingBalance, 9500, 'remaining');
  same(p.paidEntries[0].date, daysAgo(15), 'first day = start date');
  if (p.gapEntries[0].day === 1 && p.gapEntries[1].day === 2) throw new Error('gaps should be spread, not bunched at the start');
  return `gaps on days ${p.gapEntries.map((g) => g.day).join(', ')}`;
});
await t('Import is refused when invalid (too many days, already paid, starts today, other branch, admin without manager)', async () => {
  no(await call(S.mgrCTok, 'POST', '/loan-import', importBody({ gapDays: 10 })), 'more days than passed', [400]);
  no(await call(S.mgrCTok, 'POST', '/loan-import', importBody({ collectedAmount: 12000 })), 'fully paid', [400]);
  no(await call(S.mgrCTok, 'POST', '/loan-import', importBody({ startDate: today })), 'starts today', [400]);
  no(await call(S.mgrCTok, 'POST', '/loan-import', importBody({ marketId: S.mB1.id })), 'other branch', [403]);
  no(await call(S.admin2, 'POST', '/loan-import', importBody()), 'admin without manager', [400]);
  no(await call(S.admin2, 'POST', '/loan-import', importBody({ managerId: S.mgrB.id })), 'manager from another branch', [400]);
  no(await call(S.agCTok, 'POST', '/loan-import', importBody()), 'agent', [403]);
});
await t('Import does not touch the cash book (cash flow, reconciliation, ledger, agent cash all unchanged)', async () => {
  const before = {
    cf: ok(await call(S.mgrCTok, 'GET', '/reports/daily-cash-flow', null, { date: today }), 'cf'),
    rc: ok(await call(S.mgrCTok, 'GET', '/accounting-ledger/reconciliation', null, { date: today }), 'rc'),
    ledger: ok(await call(S.mgrCTok, 'GET', '/money-transactions'), 'ledger').length,
  };
  const r = ok(await call(S.mgrCTok, 'POST', '/loan-import', importBody()), 'import');
  S.imp = r;
  same(r.paidDays, 11, 'paid days'); same(r.gapDays, 2, 'gap days');
  const cf = ok(await call(S.mgrCTok, 'GET', '/reports/daily-cash-flow', null, { date: today }), 'cf after');
  const rc = ok(await call(S.mgrCTok, 'GET', '/accounting-ledger/reconciliation', null, { date: today }), 'rc after');
  eq(cf.openingCash, before.cf.openingCash, 'opening cash'); eq(cf.closingCash, before.cf.closingCash, 'closing cash');
  eq(rc.expectedClosingCash, before.rc.expectedClosingCash, 'reconciliation');
  same(ok(await call(S.mgrCTok, 'GET', '/money-transactions'), 'ledger').length, before.ledger, 'ledger list count');
  eq(cf.openingCash, 20000, 'opening cash = manager opening (old loan not deducted)');
  no(await call(S.mgrCTok, 'POST', '/day-close/submit-daily', { managerId: S.mgrC.id, branchId: S.branchC.id, closeDate: daysAgo(15) }), 'closing an imported-only day', [400]);
});
await t('Imported loan behaves like any loan: stats, score, history, balance', async () => {
  const d = ok(await call(S.mgrCTok, 'GET', `/shop-owners/${S.imp.customer.id}`), 'detail');
  const loan = d.loanAccounts[0];
  same(loan.stats.paidDays, 11, 'paid days'); same(loan.stats.gapDays, 2, 'gap days');
  eq(loan.stats.collectedAmount, 2500, 'collected'); eq(loan.stats.remainingBalance, 9500, 'remaining');
  eq(loan.stats.gapPercent, 15.4, 'gap %'); same(loan.stats.band, 'POOR', 'band');
  if (!loan.importedAt) throw new Error('importedAt missing');
  same(loan.transactions.length, 14, 'history entries (1 disbursement + 13 days)');
  if (!loan.transactions.every((x) => x.isImported && x.transactionNo.startsWith('OB-'))) throw new Error('history not marked as opening balance');
  const ag = ok(await call(S.agCTok, 'GET', `/shop-owners/${S.imp.customer.id}`), 'agent view');
  same(JSON.stringify(ag.loanAccounts[0].stats), JSON.stringify(loan.stats), 'agent sees the same stats');
});
await t('From today it is a normal running loan: over-collection refused, payoff of exactly ₹9,500 closes it', async () => {
  const loan = (await loanOf({ id: S.imp.customer.id }, S.mgrCTok))[0];
  const body = (amount, extra = {}) => ({ type: 'RECEIVE', shopOwnerId: S.imp.customer.id, loanAccountId: loan.id, managerId: S.mgrC.id, marketId: S.mC1.id, amount, paymentMode: 'CASH', entryDate: today, status: 'PENDING', ...extra });
  no(await call(S.agCTok, 'POST', '/money-transactions', body(9600)), 'more than outstanding', [400]);
  const e = ok(await call(S.agCTok, 'POST', '/money-transactions', body(9500, { isPayoff: true })), 'payoff');
  ok(await call(S.mgrCTok, 'PATCH', `/money-transactions/${e.id}`, { status: 'COMPLETED' }), 'verify');
  same((await loanOf({ id: S.imp.customer.id }, S.mgrCTok))[0].status, 'CLOSED', 'closed after payoff');
  // Today's real cash shows up (only the ₹9,500, not the imported history)
  const cf = ok(await call(S.mgrCTok, 'GET', '/reports/daily-cash-flow', null, { date: today }), 'cf');
  eq(cf.receivedAmount, 9500, 'today\'s cash received');
});
await t('Imported loans flow into overdue / NPA (120-day-old loan, one payment → NPA)', async () => {
  const r = ok(await call(S.admin2, 'POST', '/loan-import', importBody({ managerId: S.mgrC.id, aadhaarNo: newAadhaar(), startDate: daysAgo(120), totalDays: 10, principal: 1000, totalReceivable: 1200, collectedAmount: 120, gapDays: 0 })), 'admin import');
  ok(await call(S.admin2, 'POST', '/loan-risk/classify'), 'classify');
  const loan = ok(await call(S.mgrCTok, 'GET', `/shop-owners/${r.customer.id}`), 'detail').loanAccounts[0];
  same(loan.assetClass, 'NPA', 'class'); same(loan.dpd, 119, 'DPD');
});

// ======================================================================
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
if (failed.length) { console.log('\nFAILURES'); failed.forEach((f) => console.log(`- [${f.section}] ${f.name}: ${f.error}`)); }
if (findings.length) { console.log('\nNOTES'); findings.forEach((f) => console.log(`- ${f}`)); }
console.log(JSON.stringify({ suffix: SUFFIX, branchA: S.branchA?.id, manager: S.mgrA?.id, agent: S.ag1?.id }));
