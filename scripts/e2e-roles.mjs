// End-to-end role/flow test against the running Cred Manager API.
// Usage (backend must be running): node scripts/e2e-roles.mjs <unique-suffix>
// SETUP_ONLY=1 stops after creating users, customers and loans.
const BASE = process.env.API || 'http://localhost:4000/api';
const SUFFIX = process.argv[2] || 'qa';
const PASSWORD = 'Test@12345';
const today = (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; })();

const results = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(token, method, path, body, query) {
  const url = new URL(BASE + path);
  if (query) Object.entries(query).forEach(([k, v]) => v !== undefined && url.searchParams.set(k, String(v)));
  for (let attempt = 0; attempt < 5; attempt++) {
    await sleep(550); // stay under 120 req/min
    const res = await fetch(url, {
      method,
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined
    });
    if (res.status === 429) { await sleep(20000); continue; }
    const text = await res.text();
    let data; try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    return { status: res.status, data };
  }
  throw new Error('rate limited');
}

const msg = (r) => (typeof r.data === 'object' && r.data ? (Array.isArray(r.data.message) ? r.data.message.join('; ') : r.data.message) : r.data) || '';

async function step(role, name, fn) {
  try {
    const detail = await fn();
    results.push({ role, name, ok: true, detail: detail || '' });
    console.log(`PASS [${role}] ${name}${detail ? ' — ' + detail : ''}`);
  } catch (e) {
    results.push({ role, name, ok: false, detail: e.message });
    console.log(`FAIL [${role}] ${name} — ${e.message}`);
  }
}
const expectOk = (r, what) => { if (r.status >= 300) throw new Error(`${what}: HTTP ${r.status} ${msg(r)}`); return r.data; };
const expectFail = (r, what, codes = [400, 403, 409, 422]) => { if (!codes.includes(r.status)) throw new Error(`${what}: expected rejection, got HTTP ${r.status} ${msg(r)}`); return `rejected (${r.status}: ${String(msg(r)).slice(0, 90)})`; };
const login = async (email, password = PASSWORD) => expectOk(await call(null, 'POST', '/auth/login', { email, password, role: 'X' }), `login ${email}`);

const S = {}; // shared state
const email = (r) => `${SUFFIX}.${r}@credmanager.test`;

// ---------------- BOOTSTRAP ----------------
await step('SETUP', 'Seed owner login (only used to create the new owner)', async () => {
  S.seed = (await login('owner@marketfinance.local', 'Finance@1234')).accessToken;
  const roles = expectOk(await call(S.seed, 'GET', '/roles-permissions/roles'), 'roles');
  S.roles = Object.fromEntries(roles.map((r) => [r.name, r.id]));
  return `roles ${JSON.stringify(S.roles)}`;
});

// ---------------- OWNER ----------------
await step('OWNER', 'Create new owner account', async () => {
  const u = expectOk(await call(S.seed, 'POST', '/users', { email: email('owner'), password: PASSWORD, fullName: 'QA Owner', phone: '9000000001', roleId: S.roles.SUPER_ADMIN }), 'create owner');
  return `user #${u.id}`;
});
await step('OWNER', 'New owner signs in', async () => {
  const r = await login(email('owner'));
  S.owner = r.accessToken; S.ownerUser = r.user;
  if (r.user.role !== 'SUPER_ADMIN') throw new Error('role is ' + r.user.role);
  return `role ${r.user.role}`;
});
await step('OWNER', 'View users, roles, permissions', async () => {
  const users = expectOk(await call(S.owner, 'GET', '/users'), 'users');
  const perms = expectOk(await call(S.owner, 'GET', '/roles-permissions/permissions'), 'permissions');
  return `${users.length} users, ${perms.length} permissions`;
});
await step('OWNER', 'Create admin', async () => {
  const u = expectOk(await call(S.owner, 'POST', '/users', { email: email('admin'), password: PASSWORD, fullName: 'QA Admin', phone: '9000000002', roleId: S.roles.ADMIN }), 'create admin');
  S.adminUserId = u.id; return `user #${u.id}`;
});
await step('OWNER', 'Owner is blocked from creating branches (admin-only)', async () =>
  expectFail(await call(S.owner, 'POST', '/branches', { name: 'X', code: 'X' }), 'owner create branch'));
await step('OWNER', 'Create backup snapshot', async () => {
  const b = expectOk(await call(S.owner, 'POST', '/backups', { label: `${SUFFIX} test backup` }), 'backup');
  return `backup #${b.id}`;
});
await step('OWNER', 'List backups, audit log, active sessions', async () => {
  const b = expectOk(await call(S.owner, 'GET', '/backups'), 'backups');
  const a = expectOk(await call(S.owner, 'GET', '/audit'), 'audit');
  const s = expectOk(await call(S.owner, 'GET', '/users/sessions/active'), 'sessions');
  return `${b.length} backups, ${Array.isArray(a) ? a.length : a?.data?.length ?? '?'} audit rows, ${Array.isArray(s) ? s.length : '?'} sessions`;
});

// ---------------- ADMIN ----------------
await step('ADMIN', 'Admin signs in', async () => {
  const r = await login(email('admin'));
  S.admin = r.accessToken; S.adminUser = r.user;
  return `role ${r.user.role}`;
});
await step('ADMIN', 'Create branch', async () => {
  const b = expectOk(await call(S.admin, 'POST', '/branches', { name: `QA Branch ${SUFFIX}`, code: `QA-${SUFFIX}`.toUpperCase(), region: 'Test', phone: '9000000010', address: 'Test road', adminId: S.adminUser.id }), 'branch');
  S.branchId = b.id; return `branch #${b.id}`;
});
await step('ADMIN', 'Create two markets', async () => {
  const a = expectOk(await call(S.admin, 'POST', '/markets', { name: `QA Market A ${SUFFIX}`, branchId: S.branchId }), 'market A');
  const b = expectOk(await call(S.admin, 'POST', '/markets', { name: `QA Market B ${SUFFIX}`, branchId: S.branchId }), 'market B');
  S.marketA = a.id; S.marketB = b.id; return `markets #${a.id}, #${b.id}`;
});
await step('ADMIN', 'Rename market', async () => {
  expectOk(await call(S.admin, 'PATCH', `/markets/${S.marketB}`, { name: `QA Market B2 ${SUFFIX}` }), 'rename');
});
await step('ADMIN', 'Create manager with opening cash ₹50,000', async () => {
  const m = expectOk(await call(S.admin, 'POST', '/managers', { fullName: 'QA Manager', email: email('manager'), phone: '9000000003', password: PASSWORD, branchId: S.branchId, openingCash: 50000 }), 'manager');
  S.managerId = m.id; return `manager #${m.id}`;
});
await step('ADMIN', 'Reports: admin summary + branch/market summary', async () => {
  expectOk(await call(S.admin, 'GET', '/reports/admin-summary'), 'admin-summary');
  expectOk(await call(S.admin, 'GET', '/reports/branch-market-summary'), 'branch-market-summary');
});
await step('ADMIN', 'Admin is blocked from backups (owner-only)', async () =>
  expectFail(await call(S.admin, 'GET', '/backups'), 'admin backups', [403]));

// ---------------- MANAGER ----------------
await step('MANAGER', 'Manager signs in', async () => {
  const r = await login(email('manager'));
  S.manager = r.accessToken; S.managerUser = r.user;
  if (!r.user.manager?.id) throw new Error('profile has no manager block');
  return `manager #${r.user.manager.id}, branch ${r.user.manager.branchName || r.user.manager.branchId}`;
});
await step('MANAGER', 'Dashboard loads', async () => {
  const d = expectOk(await call(S.manager, 'GET', `/reports/manager-dashboard/${S.managerId}`), 'dashboard');
  return `branch ${d.branch?.name || '?'}`;
});
await step('MANAGER', 'Sees own branch markets', async () => {
  const m = expectOk(await call(S.manager, 'GET', '/markets', null, { branchId: S.branchId }), 'markets');
  if (!m.some((x) => x.id === S.marketA)) throw new Error('market A missing');
  return `${m.length} markets`;
});
await step('MANAGER', 'Create agent assigned to Market A', async () => {
  const a = expectOk(await call(S.manager, 'POST', '/agents', { fullName: 'QA Agent', email: email('agent'), phone: '9000000004', password: PASSWORD, managerId: S.managerId, marketId: S.marketA }), 'agent');
  S.agentId = a.id; return `agent #${a.id}`;
});
await step('MANAGER', 'Manager is blocked from creating markets (admin-only)', async () =>
  expectFail(await call(S.manager, 'POST', '/markets', { name: 'X', branchId: S.branchId }), 'manager create market', [403]));

const newCustomer = async (n, market) => expectOk(await call(S.manager, 'POST', '/shop-owners', {
  customerCode: `QA-${SUFFIX}-${n}`.toUpperCase(), fullName: `QA Customer ${n}`, shopName: `QA Shop ${n}`, phone: `90000001${n}0`, address: 'Market lane',
  aadhaarNo: `1234567890${n}${n}`, kycStatus: 'VERIFIED', riskCategory: 'LOW', kycVerifiedAt: new Date().toISOString(), consentAt: new Date().toISOString(),
  marketId: market, managerId: S.managerId
}), `customer ${n}`);

await step('MANAGER', 'Create 3 customers (KYC verified)', async () => {
  S.c1 = await newCustomer(1, S.marketA); S.c2 = await newCustomer(2, S.marketA); S.c3 = await newCustomer(3, S.marketB);
  return `#${S.c1.id}, #${S.c2.id}, #${S.c3.id}`;
});
const disburse = async (c, market, amount) => call(S.manager, 'POST', '/money-transactions', {
  type: 'SEND', shopOwnerId: c.id, managerId: S.managerId, marketId: market, amount, paymentMode: 'CASH', entryDate: today,
  totalDays: 50, totalReceivable: amount * 1.2, dailyInstallment: (amount * 1.2) / 50, processingFee: 200, otherCharges: 0,
  kfsAcknowledgedAt: new Date().toISOString(), purpose: 'Working capital', notes: 'QA test loan'
});
await step('MANAGER', 'Disburse loans (₹10,000 / ₹5,000 / ₹8,000)', async () => {
  expectOk(await disburse(S.c1, S.marketA, 10000), 'loan 1');
  expectOk(await disburse(S.c2, S.marketA, 5000), 'loan 2');
  expectOk(await disburse(S.c3, S.marketB, 8000), 'loan 3');
  const c = expectOk(await call(S.manager, 'GET', `/shop-owners/${S.c1.id}`), 'customer 1');
  S.loan1 = c.loanAccounts?.find((l) => l.status === 'ACTIVE');
  if (!S.loan1) throw new Error('no active loan account created');
  const c2 = expectOk(await call(S.manager, 'GET', `/shop-owners/${S.c2.id}`), 'customer 2');
  S.loan2 = c2.loanAccounts?.find((l) => l.status === 'ACTIVE');
  const c3 = expectOk(await call(S.manager, 'GET', `/shop-owners/${S.c3.id}`), 'customer 3');
  S.loan3 = c3.loanAccounts?.find((l) => l.status === 'ACTIVE');
  return `loan ${S.loan1.accountNo}: receivable ₹${S.loan1.totalReceivable}, ₹${S.loan1.dailyInstallment}/day × ${S.loan1.totalDays}`;
});
if (process.env.SETUP_ONLY) {
  console.log(`\n${results.filter((r) => r.ok).length}/${results.length} setup steps passed (stopped before collections)`);
  process.exit(0);
}
await step('MANAGER', 'Second loan for a customer with an active loan is blocked', async () =>
  expectFail(await disburse(S.c1, S.marketA, 1000), 'duplicate loan'));
await step('MANAGER', 'Invalid amounts are rejected (negative principal)', async () =>
  expectFail(await call(S.manager, 'POST', '/money-transactions', { type: 'SEND', shopOwnerId: S.c3.id, managerId: S.managerId, marketId: S.marketB, amount: -50, paymentMode: 'CASH', entryDate: today }), 'negative'));

// ---------------- AGENT ----------------
await step('AGENT', 'Agent signs in with market assigned', async () => {
  const r = await login(email('agent'));
  S.agent = r.accessToken; S.agentUser = r.user;
  if (r.user.agent?.marketId !== S.marketA) throw new Error(`agent.marketId=${r.user.agent?.marketId}, expected ${S.marketA}`);
  return `agent #${r.user.agent.id}, market ${r.user.agent.marketName}`;
});
await step('AGENT', 'Sees customers of own market', async () => {
  const list = expectOk(await call(S.agent, 'GET', '/shop-owners', null, { marketId: S.marketA }), 'customers');
  const ids = list.map((c) => c.id);
  if (!ids.includes(S.c1.id) || !ids.includes(S.c2.id)) throw new Error('missing own-market customers');
  return `${list.length} customers`;
});
await step('AGENT', 'Cannot see other market customers', async () => {
  const r = await call(S.agent, 'GET', '/shop-owners', null, { marketId: S.marketB });
  if (r.status >= 300) return `rejected (${r.status})`;
  if (r.data.some((c) => c.id === S.c3.id)) throw new Error('agent can see Market B customer #' + S.c3.id);
  return 'Market B customers hidden';
});
const agentCollect = (c, loan, amount, isGap = false) => call(S.agent, 'POST', '/money-transactions', {
  type: 'RECEIVE', shopOwnerId: c.id, loanAccountId: loan.id, managerId: S.managerId, agentId: S.agentId, marketId: S.marketA,
  amount, paymentMode: 'CASH', entryDate: today, collectionDay: 1, isGap, purpose: isGap ? 'Agent marked gap' : 'Agent daily collection',
  notes: isGap ? 'Shop closed' : '', status: 'PENDING'
});
await step('AGENT', 'Submit collection for customer 1 (₹240)', async () => {
  const t = expectOk(await agentCollect(S.c1, S.loan1, 240), 'collect');
  S.entry1 = t; return `entry ${t.transactionNo} status ${t.status}`;
});
await step('AGENT', 'Duplicate collection same day is blocked', async () => expectFail(await agentCollect(S.c1, S.loan1, 240), 'duplicate'));
await step('AGENT', 'Mark gap for customer 2', async () => {
  const t = expectOk(await agentCollect(S.c2, S.loan2, 0, true), 'gap'); S.entry2 = t; return `entry ${t.transactionNo}`;
});
await step('AGENT', 'Collecting from another market customer is blocked', async () =>
  expectFail(await call(S.agent, 'POST', '/money-transactions', { type: 'RECEIVE', shopOwnerId: S.c3.id, loanAccountId: S.loan3.id, managerId: S.managerId, agentId: S.agentId, marketId: S.marketB, amount: 100, paymentMode: 'CASH', entryDate: today, status: 'PENDING' }), 'cross-market'));
await step('AGENT', 'Agent cannot disburse loans', async () =>
  expectFail(await call(S.agent, 'POST', '/money-transactions', { type: 'SEND', shopOwnerId: S.c1.id, managerId: S.managerId, marketId: S.marketA, amount: 1000, paymentMode: 'CASH', entryDate: today, totalDays: 10, totalReceivable: 1200, dailyInstallment: 120 }), 'agent send'));
await step('AGENT', 'Submit cash handover ₹240', async () => {
  const h = expectOk(await call(S.agent, 'POST', '/cash-handovers', { submittedAmount: 240, handoverDate: today, notes: 'QA handover' }), 'handover');
  S.handover = h; return `handover #${h.id} ${h.status}`;
});
await step('AGENT', 'Duplicate handover same day is blocked', async () =>
  expectFail(await call(S.agent, 'POST', '/cash-handovers', { submittedAmount: 1, handoverDate: today }), 'dup handover'));
await step('AGENT', 'Agent is blocked from branches & day close', async () => {
  const a = expectFail(await call(S.agent, 'GET', '/branches'), 'branches', [403]);
  expectFail(await call(S.agent, 'POST', '/day-close/submit-daily', { managerId: S.managerId, branchId: S.branchId, closeDate: today }), 'day close', [403]);
  return a;
});
await step('AGENT', 'History: own entries visible', async () => {
  const list = expectOk(await call(S.agent, 'GET', '/money-transactions', null, { agentId: S.agentId, startDate: today, endDate: today }), 'history');
  return `${list.length} entries today`;
});

// ---------------- MANAGER: verify & close ----------------
await step('MANAGER', 'Sees 2 pending agent entries', async () => {
  const list = expectOk(await call(S.manager, 'GET', '/money-transactions', null, { managerId: S.managerId, type: 'RECEIVE', status: 'PENDING', startDate: today, endDate: today }), 'pending');
  const mine = list.filter((t) => [S.entry1.id, S.entry2.id].includes(t.id));
  if (mine.length !== 2) throw new Error(`found ${mine.length}`);
  return `${list.length} pending`;
});
await step('MANAGER', 'Verify collection (with corrected amount ₹240)', async () => {
  const t = expectOk(await call(S.manager, 'PATCH', `/money-transactions/${S.entry1.id}`, { amount: 240, entryDate: today, isGap: false, status: 'COMPLETED' }), 'verify');
  if (t.status !== 'COMPLETED') throw new Error('status ' + t.status); return t.status;
});
await step('MANAGER', 'Verify gap entry', async () => {
  expectOk(await call(S.manager, 'PATCH', `/money-transactions/${S.entry2.id}`, { amount: 0, entryDate: today, isGap: true, status: 'COMPLETED' }), 'verify gap');
});
await step('MANAGER', 'Manager cannot add collections directly (agents collect)', async () =>
  expectFail(await call(S.manager, 'POST', '/money-transactions', { type: 'RECEIVE', shopOwnerId: S.c3.id, loanAccountId: S.loan3.id, managerId: S.managerId, marketId: S.marketB, amount: 192, paymentMode: 'CASH', entryDate: today, collectionDay: 1, isGap: false }), 'manager collect'));
await step('MANAGER', 'Verify cash handover', async () => {
  const h = expectOk(await call(S.manager, 'PATCH', `/cash-handovers/${S.handover.id}/verify`, { verifiedAmount: 240 }), 'verify handover');
  return h.status;
});
await step('MANAGER', 'Add expense ₹150', async () => {
  const cats = ['PETROL'];
  let last;
  for (const category of cats) {
    last = await call(S.manager, 'POST', '/daily-expenses', { managerId: S.managerId, branchId: S.branchId, category, amount: 150, expenseDate: today, paidTo: 'Fuel pump', notes: 'QA' });
    if (last.status < 300) { S.expense = last.data; return `category ${category}`; }
  }
  throw new Error(`HTTP ${last.status} ${msg(last)}`);
});
await step('MANAGER', 'Add and delete a cash movement', async () => {
  const types = ['CASH_ADJUSTMENT_IN'];
  let r;
  for (const type of types) {
    r = await call(S.manager, 'POST', '/accounting-ledger/cash-movements', { type, amount: 1000, movementDate: today, reference: 'QA', notes: 'QA' });
    if (r.status < 300) break;
  }
  const m = expectOk(r, 'movement');
  expectOk(await call(S.manager, 'DELETE', `/accounting-ledger/cash-movements/${m.id}`), 'delete movement');
  return `type ${m.type}`;
});
await step('MANAGER', 'Daily cash flow & reconciliation', async () => {
  const cf = expectOk(await call(S.manager, 'GET', '/reports/daily-cash-flow', null, { managerId: S.managerId, date: today }), 'cash flow');
  expectOk(await call(S.manager, 'GET', '/accounting-ledger/reconciliation', null, { managerId: S.managerId, date: today }), 'reconciliation');
  return JSON.stringify(cf).slice(0, 160);
});
await step('MANAGER', 'Submit day close', async () => {
  const d = expectOk(await call(S.manager, 'POST', '/day-close/submit-daily', { managerId: S.managerId, branchId: S.branchId, closeDate: today, notes: 'QA close' }), 'close');
  S.close = d; return `close #${d.id} ${d.status}`;
});
await step('MANAGER', 'New entries after close are locked', async () =>
  expectFail(await call(S.manager, 'POST', '/daily-expenses', { managerId: S.managerId, branchId: S.branchId, category: S.expense?.category || 'OTHER', amount: 10, expenseDate: today }), 'after close'));
await step('MANAGER', 'Request edit on closed entry', async () => {
  const r = expectOk(await call(S.manager, 'POST', `/money-transactions/${S.entry1.id}/edit-requests`, { reason: 'Wrong amount typed', requestedData: { amount: 200 } }), 'edit request');
  S.editReq = r; return `request #${r.id} ${r.status}`;
});

// ---------------- ADMIN: approvals ----------------
await step('ADMIN', 'Sees and approves edit request', async () => {
  const list = expectOk(await call(S.admin, 'GET', '/money-transactions/edit-requests', null, { status: 'PENDING' }), 'requests');
  if (!list.some((x) => x.id === S.editReq.id)) throw new Error('request not visible');
  const r = expectOk(await call(S.admin, 'PATCH', `/money-transactions/edit-requests/${S.editReq.id}/review`, { status: 'APPROVED', reviewNote: 'OK' }), 'approve');
  return r.status;
});
await step('ADMIN', 'Approves day close', async () => {
  const d = expectOk(await call(S.admin, 'PATCH', `/day-close/${S.close.id}/approve`), 'approve close');
  const n = expectOk(await call(S.manager, 'GET', '/notifications', null, { userId: S.managerUser.id }), 'notifications');
  const note = n.find((x) => String(x.message || '').includes('was approved'));
  if (note && !String(note.message).includes(today)) throw new Error('approval message has wrong date: ' + note.message);
  return `${d.status}; manager notified: "${note?.message || 'none'}"`;
});
await step('ADMIN', 'Ledger shows the day’s transactions', async () => {
  const list = expectOk(await call(S.admin, 'GET', '/money-transactions', null, { branchId: S.branchId, startDate: today, endDate: today }), 'ledger');
  const v = expectOk(await call(S.admin, 'GET', '/accounting-ledger/vouchers', null, { startDate: today, endDate: today }), 'vouchers');
  if (list.length < 5) throw new Error(`only ${list.length} transactions visible (expected 3 loans + 2 collections)`);
  const exp = expectOk(await call(S.admin, 'GET', '/daily-expenses', null, { branchId: S.branchId, startDate: today, endDate: today }), 'expenses');
  if (!exp.length) throw new Error('closed-day expense not visible to admin');
  return `${list.length} transactions, ${Array.isArray(v) ? v.length : '?'} vouchers`;
});

// ---------------- ACCOUNT ----------------
await step('AGENT', 'Notifications load', async () => {
  const n = expectOk(await call(S.agent, 'GET', '/notifications', null, { userId: S.agentUser.id }), 'notifications');
  return `${n.length} notifications`;
});
await step('MANAGER', 'Notifications load and mark read', async () => {
  const n = expectOk(await call(S.manager, 'GET', '/notifications', null, { userId: S.managerUser.id }), 'notifications');
  if (n[0]) expectOk(await call(S.manager, 'PATCH', `/notifications/${n[0].id}/read`), 'mark read');
  return `${n.length} notifications`;
});
await step('AGENT', 'Change password and sign in with new one, then restore', async () => {
  expectOk(await call(S.agent, 'POST', '/auth/change-password', { currentPassword: PASSWORD, newPassword: 'Changed@123' }), 'change');
  const r = await login(email('agent'), 'Changed@123');
  expectOk(await call(r.accessToken, 'POST', '/auth/change-password', { currentPassword: 'Changed@123', newPassword: PASSWORD }), 'restore');
  S.agent = (await login(email('agent'))).accessToken;
});
await step('ALL', 'Wrong password is rejected', async () =>
  expectFail(await call(null, 'POST', '/auth/login', { email: email('manager'), password: 'wrong-pass' }), 'bad login', [400, 401]));
await step('ALL', 'Requests without a token are rejected', async () =>
  expectFail(await call(null, 'GET', '/money-transactions'), 'no token', [401]));

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
console.log(JSON.stringify({ suffix: SUFFIX, ids: { branch: S.branchId, marketA: S.marketA, marketB: S.marketB, manager: S.managerId, agent: S.agentId } }));
