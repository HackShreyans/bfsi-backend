// Focused test: bulk upload of existing loans from CSV. Run ONLY against a separate test database.
// Bootstraps from owner@marketfinance.local / Finance@1234 in that database.
// Usage: API=http://localhost:4100/api node scripts/e2e-bulk-import.mjs <unique-suffix>
const BASE = process.env.API || 'http://localhost:4100/api';
const SUFFIX = process.argv[2] || `bulk${Date.now().toString().slice(-5)}`;
const PW = 'Test@12345';
const pad = (n) => String(n).padStart(2, '0');
const key = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const daysAgo = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return key(d); };
const ddmmyyyy = (k) => { const [y, m, d] = k.split('-'); return `${d}-${m}-${y}`; };
const today = key(new Date());

const VD = [[0,1,2,3,4,5,6,7,8,9],[1,2,3,4,0,6,7,8,9,5],[2,3,4,0,1,7,8,9,5,6],[3,4,0,1,2,8,9,5,6,7],[4,0,1,2,3,9,5,6,7,8],[5,9,8,7,6,0,4,3,2,1],[6,5,9,8,7,1,0,4,3,2],[7,6,5,9,8,2,1,0,4,3],[8,7,6,5,9,3,2,1,0,4],[9,8,7,6,5,4,3,2,1,0]];
const VP = [[0,1,2,3,4,5,6,7,8,9],[1,5,7,6,2,8,3,0,9,4],[5,8,0,3,7,9,6,1,4,2],[8,9,1,6,0,4,3,5,2,7],[9,4,5,3,1,2,6,8,7,0],[4,2,8,6,5,7,3,9,0,1],[2,7,9,3,8,0,6,4,1,5],[7,0,4,6,9,1,3,2,5,8]];
const verhoeff = (s) => { let c = 0; s.split('').reverse().forEach((ch, i) => { c = VD[c][VP[i % 8][Number(ch)]]; }); return c === 0; };
const SEED = String(Date.now()).slice(-6);
let n = 0;
const aadhaar = () => { const base = `${2 + (n % 8)}${SEED}${String(n++).padStart(4, '0')}`; for (let d = 0; d < 10; d++) if (verhoeff(base + d)) return base + d; };

const results = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function call(token, method, path, body, query) {
  const url = new URL(BASE + path);
  if (query) Object.entries(query).forEach(([k, v]) => v !== undefined && url.searchParams.set(k, String(v)));
  for (let attempt = 0; attempt < 5; attempt++) {
    const res = await fetch(url, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    if (res.status === 429) { await sleep(15000); continue; }
    const text = await res.text();
    let data; try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    return { status: res.status, data };
  }
  throw new Error('rate limited');
}
const msg = (r) => (r.data && typeof r.data === 'object' ? [].concat(r.data.message || '').join('; ') : r.data) || '';
const ok = (r, what) => { if (r.status >= 300) throw new Error(`${what}: HTTP ${r.status} ${msg(r)}`); return r.data; };
const no = (r, what, codes) => { if (!codes.includes(r.status)) throw new Error(`${what}: expected ${codes}, got ${r.status} ${msg(r)}`); return `refused ${r.status}: ${String(msg(r)).slice(0, 90)}`; };
const eq = (a, b, label) => { if (Math.abs(Number(a) - Number(b)) > 0.005) throw new Error(`${label}: expected ${b}, got ${a}`); };
const same = (a, b, label) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${label}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); };
async function t(name, fn) {
  try { const d = await fn(); results.push(true); console.log(`  PASS ${name}${d ? ' — ' + d : ''}`); }
  catch (e) { results.push(false); console.log(`  FAIL ${name} — ${e.message}`); }
}
const login = async (email, password = PW) => ok(await call(null, 'POST', '/auth/login', { email, password }), `login ${email}`);
const mail = (r) => `${SUFFIX}.${r}@credmanager.test`;
const S = {};
const csvLine = (cells) => cells.map((c) => (/[",\n]/.test(String(c)) ? `"${String(c).replace(/"/g, '""')}"` : String(c))).join(',');
const HEADER = ['market', 'manager_email', 'existing_customer_code', 'customer_name', 'shop_name', 'phone', 'address', 'aadhaar', 'pan', 'ckyc', 'risk', 'start_date', 'loan_amount', 'total_repayable', 'days', 'daily_installment', 'processing_fee', 'collected', 'gap_days', 'gap_dates', 'notes'];
const row = (o) => HEADER.map((h) => o[h] ?? '');

console.log('\n== Setup (owner → admin → branches → markets → managers)');
await t('Setup', async () => {
  const seed = (await login('owner@marketfinance.local', 'Finance@1234')).accessToken;
  const roles = Object.fromEntries(ok(await call(seed, 'GET', '/roles-permissions/roles'), 'roles').map((r) => [r.name, r.id]));
  ok(await call(seed, 'POST', '/users', { email: mail('admin'), password: PW, fullName: 'Bulk Admin', roleId: roles.ADMIN }), 'admin');
  const a = await login(mail('admin')); S.admin = a.accessToken;
  S.bA = ok(await call(S.admin, 'POST', '/branches', { name: `${SUFFIX} A`, code: `${SUFFIX}-A`.toUpperCase(), adminId: a.user.id }), 'branch A');
  S.bB = ok(await call(S.admin, 'POST', '/branches', { name: `${SUFFIX} B`, code: `${SUFFIX}-B`.toUpperCase(), adminId: a.user.id }), 'branch B');
  S.mA = ok(await call(S.admin, 'POST', '/markets', { name: `${SUFFIX} Main`, branchId: S.bA.id }), 'market A');
  S.mB = ok(await call(S.admin, 'POST', '/markets', { name: `${SUFFIX} Main`, branchId: S.bB.id }), 'market B (same name)');
  S.mB2 = ok(await call(S.admin, 'POST', '/markets', { name: `${SUFFIX} Bazaar`, branchId: S.bB.id }), 'market B2');
  S.mgrA = ok(await call(S.admin, 'POST', '/managers', { fullName: 'Bulk Manager A', email: mail('mgra'), password: PW, branchId: S.bA.id, openingCash: 50000 }), 'manager A');
  S.mgrB1 = ok(await call(S.admin, 'POST', '/managers', { fullName: 'Bulk Manager B1', email: mail('mgrb1'), password: PW, branchId: S.bB.id }), 'manager B1');
  S.mgrB2 = ok(await call(S.admin, 'POST', '/managers', { fullName: 'Bulk Manager B2', email: mail('mgrb2'), password: PW, branchId: S.bB.id }), 'manager B2');
  S.mgr = (await login(mail('mgra'))).accessToken;
  const ag = ok(await call(S.mgr, 'POST', '/agents', { fullName: 'Bulk Agent', email: mail('agent'), password: PW, managerId: S.mgrA.id, marketIds: [S.mA.id] }), 'agent');
  S.agent = (await login(mail('agent'))).accessToken;
  // An existing customer (no loan) to attach a loan to by customer code
  S.existing = ok(await call(S.mgr, 'POST', '/shop-owners', { customerCode: `${SUFFIX}-EX1`.toUpperCase(), fullName: 'Existing Person', shopName: 'Existing Shop', aadhaarNo: aadhaar(), kycStatus: 'VERIFIED', kycVerifiedAt: new Date().toISOString(), marketId: S.mA.id }), 'existing customer');
});

console.log('\n== Bulk upload from CSV');
await t('Template lists the columns and is a valid upload format', async () => {
  const tpl = ok(await call(S.mgr, 'GET', '/loan-import/template'), 'template');
  same(tpl.columns, HEADER, 'columns');
  if (!tpl.csv.startsWith(HEADER.join(','))) throw new Error('template header row');
});

const A1 = aadhaar(), A2 = aadhaar();
const market = `${SUFFIX} Main`;
const mixed = '﻿' + [
  HEADER,
  row({ market, customer_name: 'Ramesh Kumar', shop_name: 'Ramesh Store', phone: '9876543210', address: 'Shop 12, Main Road', aadhaar: A1, pan: 'ABCPE1234F', risk: 'low', start_date: ddmmyyyy(daysAgo(15)), loan_amount: '₹10,000', total_repayable: '12,000', days: '50', collected: '2,500', gap_days: '2' }),
  row({ market, customer_name: 'Sita Devi', shop_name: 'Sita Tailors', aadhaar: A2, start_date: daysAgo(20), loan_amount: '5000', total_repayable: '6000', days: '30', daily_installment: '200', collected: '3000', gap_days: '1' }),
  row({ market, customer_name: 'Bad Aadhaar', aadhaar: '5438494394', start_date: daysAgo(5), loan_amount: '1000', total_repayable: '1200', days: '10', collected: '240' }),
  row({ market, customer_name: 'Too Many Gaps', aadhaar: aadhaar(), start_date: daysAgo(5), loan_amount: '1000', total_repayable: '1200', days: '10', collected: '240', gap_days: '9' }),
  row({ market, customer_name: 'Same As Row 2', aadhaar: A1, start_date: daysAgo(5), loan_amount: '1000', total_repayable: '1200', days: '10', collected: '120' }),
  row({ market: 'No Such Market', customer_name: 'Lost', aadhaar: aadhaar(), start_date: daysAgo(5), loan_amount: '1000', total_repayable: '1200', days: '10', collected: '120' }),
  row({ market, customer_name: 'Bad Date', aadhaar: aadhaar(), start_date: '31-02-2026', loan_amount: '1000', total_repayable: '1200', days: '10', collected: '120' }),
  row({ market, existing_customer_code: S.existing.customerCode, start_date: daysAgo(10), loan_amount: '2000', total_repayable: '2400', days: '20', collected: '600', gap_days: '0' }),
].map(csvLine).join('\r\n') + '\r\n';

await t('Check only (dry run): exact status per row, nothing saved', async () => {
  const before = ok(await call(S.mgr, 'GET', '/shop-owners'), 'customers').length;
  const r = ok(await call(S.mgr, 'POST', '/loan-import/bulk', { csv: mixed, dryRun: true }), 'dry run');
  same(r.rows.map((x) => x.status), ['READY', 'READY', 'ERROR', 'ERROR', 'ERROR', 'ERROR', 'ERROR', 'READY'], 'statuses');
  same(r.rows.map((x) => x.row), [2, 3, 4, 5, 6, 7, 8, 9], 'spreadsheet row numbers');
  const err = (line) => r.rows.find((x) => x.row === line).errors.join(' ');
  if (!/Aadhaar/i.test(err(4))) throw new Error('row 4 should explain Aadhaar: ' + err(4));
  if (!/only \d+ days? ha/.test(err(5))) throw new Error('row 5 should explain days: ' + err(5));
  if (!/row 2/.test(err(6))) throw new Error('row 6 should name row 2: ' + err(6));
  if (!/not found/.test(err(7))) throw new Error('row 7: ' + err(7));
  if (!/valid date/.test(err(8))) throw new Error('row 8: ' + err(8));
  const r2 = r.rows[0];
  same([r2.paidDays, r2.gapDays], [11, 2], 'row 2 split'); eq(r2.remaining, 9500, 'row 2 remaining');
  same([r.ready, r.failed, r.imported], [3, 5, 0], 'counts');
  same(ok(await call(S.mgr, 'GET', '/shop-owners'), 'customers').length, before, 'nothing saved');
});

await t('Import: the 3 good rows are saved with exact figures; cash book untouched', async () => {
  const cfBefore = ok(await call(S.mgr, 'GET', '/reports/daily-cash-flow', null, { date: today }), 'cf');
  const r = ok(await call(S.mgr, 'POST', '/loan-import/bulk', { csv: mixed }), 'import');
  same([r.imported, r.failed], [3, 5], 'counts');
  const imported = r.rows.filter((x) => x.status === 'IMPORTED');
  if (!imported.every((x) => x.accountNo && x.customerId)) throw new Error('imported rows need account numbers');
  const ramesh = ok(await call(S.mgr, 'GET', `/shop-owners/${imported[0].customerId}`), 'Ramesh');
  const st = ramesh.loanAccounts[0].stats;
  same([st.paidDays, st.gapDays], [11, 2], 'Ramesh days'); eq(st.collectedAmount, 2500, 'collected'); eq(st.remainingBalance, 9500, 'remaining');
  same(ramesh.panNo, 'ABCPE1234F', 'PAN'); same(ramesh.riskCategory, 'LOW', 'risk normalised'); same(ramesh.address, 'Shop 12, Main Road', 'quoted address with comma');
  const sita = ok(await call(S.mgr, 'GET', `/shop-owners/${imported[1].customerId}`), 'Sita').loanAccounts[0];
  eq(sita.dailyInstallment, 200, 'given daily installment kept'); same(sita.stats.paidDays, 15, 'Sita paid days (3000 ÷ 200)');
  const ex = ok(await call(S.mgr, 'GET', `/shop-owners/${S.existing.id}`), 'existing').loanAccounts[0];
  same(ex.status, 'ACTIVE', 'existing customer got the loan'); eq(ex.stats.remainingBalance, 1800, 'existing remaining');
  const cf = ok(await call(S.mgr, 'GET', '/reports/daily-cash-flow', null, { date: today }), 'cf after');
  eq(cf.openingCash, cfBefore.openingCash, 'opening cash'); eq(cf.closingCash, cfBefore.closingCash, 'closing cash');
  eq(cf.openingCash, 50000, 'opening = manager opening cash');
});

await t('Uploading the same file again creates no duplicates', async () => {
  const before = ok(await call(S.mgr, 'GET', '/shop-owners'), 'customers').length;
  const r = ok(await call(S.mgr, 'POST', '/loan-import/bulk', { csv: mixed }), 're-upload');
  same(r.imported, 0, 'nothing imported again');
  if (!/already registered/.test(r.rows[0].errors.join(' '))) throw new Error('row 2 should say already registered: ' + r.rows[0].errors.join(' '));
  if (!/active loan/.test(r.rows[7].errors.join(' '))) throw new Error('existing-customer row should say active loan: ' + r.rows[7].errors.join(' '));
  same(ok(await call(S.mgr, 'GET', '/shop-owners'), 'customers').length, before, 'customer count unchanged');
});

await t('Admin: manager auto-picked (one manager), by email (two managers), refused when ambiguous', async () => {
  const csv = [HEADER,
    row({ market: String(S.mA.id), customer_name: 'Admin Row A', aadhaar: aadhaar(), start_date: daysAgo(4), loan_amount: '1000', total_repayable: '1200', days: '10', collected: '240' }),
    row({ market: String(S.mB.id), customer_name: 'Admin Row B no email', aadhaar: aadhaar(), start_date: daysAgo(4), loan_amount: '1000', total_repayable: '1200', days: '10', collected: '240' }),
    row({ market: String(S.mB.id), manager_email: mail('mgrb2'), customer_name: 'Admin Row B email', aadhaar: aadhaar(), start_date: daysAgo(4), loan_amount: '1000', total_repayable: '1200', days: '10', collected: '240' }),
    row({ market, customer_name: 'Ambiguous market name', aadhaar: aadhaar(), start_date: daysAgo(4), loan_amount: '1000', total_repayable: '1200', days: '10', collected: '240' }),
  ].map(csvLine).join('\n');
  const r = ok(await call(S.admin, 'POST', '/loan-import/bulk', { csv, dryRun: true }), 'admin dry run');
  same(r.rows.map((x) => x.status), ['READY', 'ERROR', 'READY', 'ERROR'], 'statuses');
  if (!/2 managers; add manager_email/.test(r.rows[1].errors.join(' '))) throw new Error(r.rows[1].errors.join(' '));
  if (!/2 branches; use the market id/.test(r.rows[3].errors.join(' '))) throw new Error(r.rows[3].errors.join(' '));
  const done = ok(await call(S.admin, 'POST', '/loan-import/bulk', { csv }), 'admin import');
  same(done.imported, 2, 'imported');
  const b = ok(await call(S.admin, 'GET', `/shop-owners/${done.rows[2].customerId}`), 'row B email');
  same(b.managerId, S.mgrB2.id, 'loan owned by the manager named in the file');
});

await t('Manager cannot upload into another branch; agent is refused', async () => {
  const csv = [HEADER, row({ market: String(S.mB2.id), customer_name: 'Other branch', aadhaar: aadhaar(), start_date: daysAgo(4), loan_amount: '1000', total_repayable: '1200', days: '10', collected: '240' })].map(csvLine).join('\n');
  const r = ok(await call(S.mgr, 'POST', '/loan-import/bulk', { csv, dryRun: true }), 'manager');
  if (!/not found in your branch/.test(r.rows[0].errors.join(' '))) throw new Error(r.rows[0].errors.join(' '));
  no(await call(S.agent, 'POST', '/loan-import/bulk', { csv, dryRun: true }), 'agent', [403]);
});

await t('Clear errors for a missing column, an empty file and more than 500 rows', async () => {
  const noCol = await call(S.mgr, 'POST', '/loan-import/bulk', { csv: 'market,customer_name\nX,Y\n', dryRun: true });
  no(noCol, 'missing columns', [400]);
  if (!/start_date/.test(msg(noCol))) throw new Error('should list missing columns: ' + msg(noCol));
  no(await call(S.mgr, 'POST', '/loan-import/bulk', { csv: '', dryRun: true }), 'empty', [400]);
  const big = [HEADER, ...Array.from({ length: 501 }, () => row({ market, customer_name: 'x', start_date: daysAgo(4), loan_amount: '1', total_repayable: '2', days: '1', collected: '0' }))].map(csvLine).join('\n');
  no(await call(S.mgr, 'POST', '/loan-import/bulk', { csv: big, dryRun: true }), '501 rows', [400]);
});

await t('A full 500-row file is accepted and checked', async () => {
  const rows = Array.from({ length: 500 }, (_, i) => row({ market, customer_name: `Bulk ${i}`, shop_name: `Bulk Shop ${i}`, address: `Lane ${i}, Market Road`, aadhaar: aadhaar(), start_date: daysAgo(8), loan_amount: '1000', total_repayable: '1200', days: '10', collected: '480', gap_days: '1' }));
  const csv = [HEADER, ...rows].map(csvLine).join('\n');
  const started = Date.now();
  const r = ok(await call(S.mgr, 'POST', '/loan-import/bulk', { csv, dryRun: true }), '500-row dry run');
  same([r.total, r.ready], [500, 500], 'all 500 ready');
  return `${Math.round(csv.length / 1024)} KB checked in ${((Date.now() - started) / 1000).toFixed(1)} s`;
});

const failed = results.filter((x) => !x).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
