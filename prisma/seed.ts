import { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcrypt';

const prisma = new PrismaClient();
const demoPassword = 'Finance@1234';

const money = (value: number) => value.toFixed(2);
const dt = (date: string, time = '00:00:00') => new Date(`${date}T${time}Z`);

async function upsertRole(name: 'SUPER_ADMIN' | 'ADMIN' | 'MANAGER' | 'AGENT', description: string) {
  return prisma.role.upsert({
    where: { name },
    update: { description },
    create: { name, description },
  });
}

async function upsertUser(data: {
  email: string;
  fullName: string;
  phone: string;
  roleId: number;
  password: string;
}) {
  return prisma.user.upsert({
    where: { email: data.email },
    update: {
      password: data.password,
      fullName: data.fullName,
      phone: data.phone,
      roleId: data.roleId,
      isActive: true,
    },
    create: {
      email: data.email,
      password: data.password,
      fullName: data.fullName,
      phone: data.phone,
      roleId: data.roleId,
      isActive: true,
    },
  });
}

async function upsertManager(data: {
  email: string;
  fullName: string;
  phone: string;
  branchId: number;
  openingCash: number;
  roleId: number;
  password: string;
}) {
  const user = await upsertUser(data);
  const manager = await prisma.manager.upsert({
    where: { userId: user.id },
    update: { branchId: data.branchId, openingCash: money(data.openingCash) },
    create: { userId: user.id, branchId: data.branchId, openingCash: money(data.openingCash) },
  });

  return { user, manager };
}

async function upsertAgent(data: {
  email: string;
  fullName: string;
  phone: string;
  managerId: number;
  marketId?: number;
  roleId: number;
  password: string;
}) {
  const user = await upsertUser(data);
  const agent = await prisma.agent.upsert({
    where: { userId: user.id },
    update: { managerId: data.managerId, marketId: data.marketId, isActive: true },
    create: { userId: user.id, managerId: data.managerId, marketId: data.marketId, isActive: true },
  });

  return { user, agent };
}

async function upsertLoan(data: {
  accountNo: string;
  shopOwnerId: number;
  principalAmount: number;
  totalReceivable: number;
  dailyInstallment: number;
  totalDays: number;
  startDate: string;
  status?: 'ACTIVE' | 'CLOSED' | 'DEFAULTED' | 'CANCELLED';
  notes: string;
}) {
  return prisma.loanAccount.upsert({
    where: { accountNo: data.accountNo },
    update: {
      shopOwnerId: data.shopOwnerId,
      principalAmount: money(data.principalAmount),
      totalReceivable: money(data.totalReceivable),
      dailyInstallment: money(data.dailyInstallment),
      totalDays: data.totalDays,
      startDate: dt(data.startDate),
      status: data.status || 'ACTIVE',
      notes: data.notes,
    },
    create: {
      accountNo: data.accountNo,
      shopOwnerId: data.shopOwnerId,
      principalAmount: money(data.principalAmount),
      totalReceivable: money(data.totalReceivable),
      dailyInstallment: money(data.dailyInstallment),
      totalDays: data.totalDays,
      startDate: dt(data.startDate),
      status: data.status || 'ACTIVE',
      notes: data.notes,
    },
  });
}

async function upsertTransaction(data: {
  transactionNo: string;
  type: 'SEND' | 'RECEIVE';
  shopOwnerId: number;
  loanAccountId?: number;
  managerId: number;
  agentId?: number | null;
  marketId: number;
  amount: number;
  paymentMode: 'CASH' | 'UPI' | 'BANK_TRANSFER' | 'CHEQUE';
  entryDate: string;
  entryTime: string;
  collectionDay?: number;
  isGap?: boolean;
  purpose: string;
  notes: string;
  status?: 'PENDING' | 'COMPLETED' | 'CANCELLED';
}) {
  return prisma.moneyTransaction.upsert({
    where: { transactionNo: data.transactionNo },
    update: {
      type: data.type,
      shopOwnerId: data.shopOwnerId,
      loanAccountId: data.loanAccountId,
      managerId: data.managerId,
      agentId: data.agentId,
      marketId: data.marketId,
      amount: money(data.amount),
      paymentMode: data.paymentMode,
      entryDate: dt(data.entryDate, data.entryTime),
      collectionDay: data.collectionDay,
      isGap: data.isGap || false,
      purpose: data.purpose,
      notes: data.notes,
      status: data.status || 'COMPLETED',
    },
    create: {
      transactionNo: data.transactionNo,
      type: data.type,
      shopOwnerId: data.shopOwnerId,
      loanAccountId: data.loanAccountId,
      managerId: data.managerId,
      agentId: data.agentId,
      marketId: data.marketId,
      amount: money(data.amount),
      paymentMode: data.paymentMode,
      entryDate: dt(data.entryDate, data.entryTime),
      collectionDay: data.collectionDay,
      isGap: data.isGap || false,
      purpose: data.purpose,
      notes: data.notes,
      status: data.status || 'COMPLETED',
    },
  });
}

async function upsertDayClose(data: {
  managerId: number;
  branchId: number;
  marketId: number;
  closeDate: string;
  openingCash: number;
  status: 'DRAFT' | 'SUBMITTED' | 'APPROVED';
  notes: string;
}) {
  const start = dt(data.closeDate);
  const end = dt(data.closeDate, '23:59:59');
  const [sent, received] = await Promise.all([
    prisma.moneyTransaction.aggregate({
      where: { managerId: data.managerId, marketId: data.marketId, type: 'SEND', entryDate: { gte: start, lte: end } },
      _sum: { amount: true },
    }),
    prisma.moneyTransaction.aggregate({
      where: { managerId: data.managerId, marketId: data.marketId, type: 'RECEIVE', isGap: false, entryDate: { gte: start, lte: end } },
      _sum: { amount: true },
    }),
  ]);

  const sentAmount = Number(sent._sum.amount || 0);
  const receivedAmount = Number(received._sum.amount || 0);
  const handoverAmount = data.openingCash - sentAmount + receivedAmount;

  return prisma.dayClose.upsert({
    where: { managerId_closeDate_marketId: { managerId: data.managerId, closeDate: start, marketId: data.marketId } },
    update: {
      branchId: data.branchId,
      openingCash: money(data.openingCash),
      sentAmount: money(sentAmount),
      receivedAmount: money(receivedAmount),
      handoverAmount: money(handoverAmount),
      notes: data.notes,
      status: data.status,
    },
    create: {
      managerId: data.managerId,
      branchId: data.branchId,
      marketId: data.marketId,
      closeDate: start,
      openingCash: money(data.openingCash),
      sentAmount: money(sentAmount),
      receivedAmount: money(receivedAmount),
      handoverAmount: money(handoverAmount),
      notes: data.notes,
      status: data.status,
    },
  });
}

async function main() {
  const permissions = [
    'superAdmin.manage',
    'users.manage',
    'branches.manage',
    'markets.manage',
    'managers.manage',
    'shopOwners.manage',
    'money.send',
    'money.receive',
    'dayClose.manage',
    'reports.view',
    'audit.view',
    'backups.manage',
    'permissions.manage',
  ];

  for (const name of permissions) {
    await prisma.permission.upsert({
      where: { name },
      update: { description: name.split('.').join(' ') },
      create: { name, description: name.split('.').join(' ') },
    });
  }

  const superAdminRole = await upsertRole('SUPER_ADMIN', 'Company owner with full control');
  const adminRole = await upsertRole('ADMIN', 'Branch administrator');
  const managerRole = await upsertRole('MANAGER', 'Market collection manager');
  const agentRole = await upsertRole('AGENT', 'Collection agent');
  const allPermissions = await prisma.permission.findMany();

  const rolePermissions = [
    { roleId: superAdminRole.id, names: allPermissions.map((item) => item.name) },
    { roleId: adminRole.id, names: allPermissions.map((item) => item.name) },
    { roleId: managerRole.id, names: ['shopOwners.manage', 'money.send', 'money.receive', 'dayClose.manage', 'reports.view'] },
    { roleId: agentRole.id, names: ['money.receive', 'reports.view'] },
  ];

  for (const rolePermission of rolePermissions) {
    for (const permission of allPermissions.filter((item) => rolePermission.names.includes(item.name))) {
      await prisma.rolePermission.upsert({
        where: { roleId_permissionId: { roleId: rolePermission.roleId, permissionId: permission.id } },
        update: {},
        create: { roleId: rolePermission.roleId, permissionId: permission.id },
      });
    }
  }

  const password = await bcrypt.hash(demoPassword, 12);
  const owner = await upsertUser({
    email: 'owner@marketfinance.local',
    password,
    fullName: 'Company Owner',
    phone: '+91 90000 00000',
    roleId: superAdminRole.id,
  });
  const headAdmin = await upsertUser({
    email: 'admin@marketfinance.local',
    password,
    fullName: 'Aditi Branch Admin',
    phone: '+91 90000 00001',
    roleId: adminRole.id,
  });
  const northAdmin = await upsertUser({
    email: 'north-admin@marketfinance.local',
    password,
    fullName: 'Nikhil North Admin',
    phone: '+91 90000 00011',
    roleId: adminRole.id,
  });

  const branches = await Promise.all([
    prisma.branch.upsert({
      where: { code: 'MAIN-001' },
      update: {
        name: 'Main Branch',
        region: 'Head Office',
        address: 'Main Road, Karol Bagh',
        phone: '+91 90000 00010',
        adminId: headAdmin.id,
        isActive: true,
      },
      create: {
        name: 'Main Branch',
        code: 'MAIN-001',
        region: 'Head Office',
        address: 'Main Road, Karol Bagh',
        phone: '+91 90000 00010',
        adminId: headAdmin.id,
      },
    }),
    prisma.branch.upsert({
      where: { code: 'DEL-002' },
      update: {
        name: 'North Delhi Branch',
        region: 'North Delhi',
        address: 'Rohini Sector 15',
        phone: '+91 90000 00020',
        adminId: northAdmin.id,
        isActive: true,
      },
      create: {
        name: 'North Delhi Branch',
        code: 'DEL-002',
        region: 'North Delhi',
        address: 'Rohini Sector 15',
        phone: '+91 90000 00020',
        adminId: northAdmin.id,
      },
    }),
    prisma.branch.upsert({
      where: { code: 'GZB-003' },
      update: {
        name: 'Ghaziabad Branch',
        region: 'UP West',
        address: 'Raj Nagar District Center',
        phone: '+91 90000 00030',
        adminId: headAdmin.id,
        isActive: true,
      },
      create: {
        name: 'Ghaziabad Branch',
        code: 'GZB-003',
        region: 'UP West',
        address: 'Raj Nagar District Center',
        phone: '+91 90000 00030',
        adminId: headAdmin.id,
      },
    }),
  ]);

  const marketSeeds = [
    ['Central Market', branches[0].id],
    ['Station Market', branches[0].id],
    ['Rohini Market', branches[1].id],
    ['Sadar Bazaar', branches[1].id],
    ['Raj Nagar Market', branches[2].id],
    ['Vaishali Market', branches[2].id],
  ] as const;

  const markets = [];
  for (const [name, branchId] of marketSeeds) {
    markets.push(await prisma.market.upsert({
      where: { branchId_name: { branchId, name } },
      update: { isActive: true },
      create: { name, branchId },
    }));
  }

  const priya = await upsertManager({
    email: 'manager@marketfinance.local',
    fullName: 'Priya Mehta',
    phone: '+91 90000 00002',
    branchId: branches[0].id,
    openingCash: 150000,
    roleId: managerRole.id,
    password,
  });
  const ravi = await upsertManager({
    email: 'north-manager@marketfinance.local',
    fullName: 'Ravi Khanna',
    phone: '+91 90000 00021',
    branchId: branches[1].id,
    openingCash: 125000,
    roleId: managerRole.id,
    password,
  });
  const ananya = await upsertManager({
    email: 'ghaziabad-manager@marketfinance.local',
    fullName: 'Ananya Rao',
    phone: '+91 90000 00031',
    branchId: branches[2].id,
    openingCash: 90000,
    roleId: managerRole.id,
    password,
  });

  const agents = await Promise.all([
    upsertAgent({ email: 'agent@marketfinance.local', fullName: 'Imran Qureshi', phone: '+91 90000 00003', managerId: priya.manager.id, marketId: markets[0].id, roleId: agentRole.id, password }),
    upsertAgent({ email: 'agent-2@marketfinance.local', fullName: 'Kavita Saini', phone: '+91 90000 00004', managerId: priya.manager.id, marketId: markets[1].id, roleId: agentRole.id, password }),
    upsertAgent({ email: 'north-agent@marketfinance.local', fullName: 'Suresh Pal', phone: '+91 90000 00022', managerId: ravi.manager.id, marketId: markets[2].id, roleId: agentRole.id, password }),
    upsertAgent({ email: 'north-agent-2@marketfinance.local', fullName: 'Farah Khan', phone: '+91 90000 00023', managerId: ravi.manager.id, marketId: markets[3].id, roleId: agentRole.id, password }),
    upsertAgent({ email: 'ghaziabad-agent@marketfinance.local', fullName: 'Manoj Tyagi', phone: '+91 90000 00032', managerId: ananya.manager.id, marketId: markets[4].id, roleId: agentRole.id, password }),
  ]);

  const shopSeeds = [
    ['SHOP-001', 'Ravi Kumar', 'Ravi General Store', '+91 90000 00100', 'Central Market Street 1', markets[0].id, priya.manager.id],
    ['SHOP-002', 'Mahesh Gupta', 'Mahesh Bakery', '+91 90000 00101', 'Central Market Street 5', markets[0].id, priya.manager.id],
    ['SHOP-003', 'Ritu Arora', 'Ritu Cosmetics', '+91 90000 00102', 'Station Road 12', markets[1].id, priya.manager.id],
    ['SHOP-004', 'Naveen Bansal', 'Naveen Snacks', '+91 90000 00103', 'Station Road 19', markets[1].id, priya.manager.id],
    ['SHOP-005', 'Seema Sharma', 'Seema Traders', '+91 90000 00104', 'Rohini Market Lane 2', markets[2].id, ravi.manager.id],
    ['SHOP-006', 'Arjun Verma', 'Arjun Mobile Care', '+91 90000 00105', 'Rohini Electronics Row', markets[2].id, ravi.manager.id],
    ['SHOP-007', 'Pooja Jain', 'Pooja Garments', '+91 90000 00106', 'Sadar Bazaar Gate 3', markets[3].id, ravi.manager.id],
    ['SHOP-008', 'Sahil Khan', 'Sahil Footwear', '+91 90000 00107', 'Sadar Bazaar Lane 6', markets[3].id, ravi.manager.id],
    ['SHOP-009', 'Deepak Yadav', 'Deepak Dairy', '+91 90000 00108', 'Raj Nagar Block C', markets[4].id, ananya.manager.id],
    ['SHOP-010', 'Neha Singh', 'Neha Stationers', '+91 90000 00109', 'Vaishali Sector 4', markets[5].id, ananya.manager.id],
  ] as const;

  const shopOwners = [];
  for (const seed of shopSeeds) {
    const [customerCode, fullName, shopName, phone, address, marketId, managerId] = seed;
    shopOwners.push(await prisma.shopOwner.upsert({
      where: { customerCode },
      update: { fullName, shopName, phone, address, marketId, managerId, isActive: true },
      create: { customerCode, fullName, shopName, phone, address, marketId, managerId, isActive: true },
    }));
  }

  const loanSeeds = [
    ['LN-1001', 0, 50000, 62500, 1250, 50, '2026-06-01', 'ACTIVE', 'Primary demo loan for daily grocery collection'],
    ['LN-1002', 1, 36000, 43200, 720, 60, '2026-06-10', 'ACTIVE', 'Bakery working capital loan'],
    ['LN-1003', 2, 30000, 36000, 600, 60, '2026-06-15', 'ACTIVE', 'Cosmetics inventory top-up'],
    ['LN-1004', 3, 45000, 54000, 900, 60, '2026-06-18', 'ACTIVE', 'Snacks counter expansion'],
    ['LN-1005', 4, 40000, 46000, 1000, 46, '2026-06-03', 'ACTIVE', 'Rohini trader demo account'],
    ['LN-1006', 5, 55000, 66000, 1100, 60, '2026-06-20', 'ACTIVE', 'Mobile repair stock purchase'],
    ['LN-1007', 6, 25000, 30000, 500, 60, '2026-06-22', 'ACTIVE', 'Garments seasonal stock'],
    ['LN-1008', 7, 28000, 33600, 560, 60, '2026-06-24', 'ACTIVE', 'Footwear monsoon inventory'],
    ['LN-1009', 8, 32000, 38400, 640, 60, '2026-06-25', 'ACTIVE', 'Dairy refrigerator service'],
    ['LN-1010', 9, 22000, 26400, 440, 60, '2026-06-26', 'ACTIVE', 'Stationery wholesale purchase'],
    ['LN-1011', 0, 18000, 21600, 360, 60, '2026-05-01', 'CLOSED', 'Older closed loan for history screens'],
  ] as const;

  const loans = [];
  for (const seed of loanSeeds) {
    const [accountNo, ownerIndex, principalAmount, totalReceivable, dailyInstallment, totalDays, startDate, status, notes] = seed;
    loans.push(await upsertLoan({
      accountNo,
      shopOwnerId: shopOwners[ownerIndex].id,
      principalAmount,
      totalReceivable,
      dailyInstallment,
      totalDays,
      startDate,
      status,
      notes,
    }));
  }

  const transactionSeeds = [
    ['TXN-1001', 'SEND', 0, 0, priya.manager.id, null, 0, 50000, 'BANK_TRANSFER', '2026-07-01', '09:15:00', 1, false, 'Loan disbursement', 'Fresh principal released to Ravi General Store'],
    ['TXN-1002', 'RECEIVE', 0, 0, priya.manager.id, agents[0].agent.id, 0, 1250, 'CASH', '2026-07-01', '11:20:00', 31, false, 'Daily installment', 'Collected on morning route'],
    ['TXN-1003', 'RECEIVE', 1, 1, priya.manager.id, agents[1].agent.id, 0, 720, 'UPI', '2026-07-01', '12:05:00', 21, false, 'Daily installment', 'UPI reference captured'],
    ['TXN-1004', 'RECEIVE', 2, 2, priya.manager.id, agents[0].agent.id, 1, 0, 'CASH', '2026-07-01', '16:10:00', 16, true, 'Gap day', 'Shop closed for local market holiday'],
    ['TXN-1005', 'SEND', 3, 3, priya.manager.id, null, 1, 45000, 'CASH', '2026-07-02', '10:00:00', 1, false, 'Loan disbursement', 'Cash disbursement after admin approval'],
    ['TXN-1006', 'RECEIVE', 0, 0, priya.manager.id, agents[0].agent.id, 0, 1250, 'CASH', '2026-07-02', '11:10:00', 32, false, 'Daily installment', 'Regular collection'],
    ['TXN-1007', 'RECEIVE', 1, 1, priya.manager.id, agents[1].agent.id, 0, 720, 'UPI', '2026-07-02', '13:25:00', 22, false, 'Daily installment', 'UPI received'],
    ['TXN-1008', 'RECEIVE', 2, 2, priya.manager.id, agents[0].agent.id, 1, 600, 'CASH', '2026-07-02', '15:35:00', 17, false, 'Daily installment', 'Station route complete'],
    ['TXN-1009', 'RECEIVE', 3, 3, priya.manager.id, agents[1].agent.id, 1, 900, 'CASH', '2026-07-03', '10:45:00', 2, false, 'Daily installment', 'Second day collection'],
    ['TXN-1010', 'RECEIVE', 0, 0, priya.manager.id, agents[0].agent.id, 0, 1250, 'UPI', '2026-07-03', '12:15:00', 33, false, 'Daily installment', 'Paid by UPI'],
    ['TXN-1011', 'RECEIVE', 1, 1, priya.manager.id, agents[1].agent.id, 0, 0, 'CASH', '2026-07-03', '16:00:00', 23, true, 'Gap day', 'Owner requested one-day gap'],
    ['TXN-1012', 'RECEIVE', 0, 0, priya.manager.id, agents[0].agent.id, 0, 1250, 'CASH', '2026-07-04', '11:00:00', 34, false, 'Daily installment', 'Collected before noon'],
    ['TXN-1013', 'RECEIVE', 2, 2, priya.manager.id, agents[0].agent.id, 1, 600, 'CASH', '2026-07-04', '14:20:00', 18, false, 'Daily installment', 'Station market collection'],
    ['TXN-1014', 'SEND', 2, 2, priya.manager.id, null, 1, 8000, 'BANK_TRANSFER', '2026-07-05', '09:40:00', 19, false, 'Top-up disbursement', 'Extra festival inventory support'],
    ['TXN-1015', 'RECEIVE', 0, 0, priya.manager.id, agents[0].agent.id, 0, 1250, 'CASH', '2026-07-05', '11:30:00', 35, false, 'Daily installment', 'Today collection for dashboard auto-date'],
    ['TXN-1016', 'RECEIVE', 3, 3, priya.manager.id, agents[1].agent.id, 1, 900, 'UPI', '2026-07-05', '13:10:00', 3, false, 'Daily installment', 'Today station market payment'],
    ['TXN-1017', 'SEND', 4, 4, ravi.manager.id, null, 2, 40000, 'BANK_TRANSFER', '2026-07-01', '09:35:00', 1, false, 'Loan disbursement', 'Rohini trader loan release'],
    ['TXN-1018', 'RECEIVE', 4, 4, ravi.manager.id, agents[2].agent.id, 2, 1000, 'UPI', '2026-07-01', '12:00:00', 29, false, 'Daily installment', 'Collected from Seema Traders'],
    ['TXN-1019', 'SEND', 5, 5, ravi.manager.id, null, 2, 55000, 'BANK_TRANSFER', '2026-07-02', '10:30:00', 1, false, 'Loan disbursement', 'Mobile repair shop fresh loan'],
    ['TXN-1020', 'RECEIVE', 4, 4, ravi.manager.id, agents[2].agent.id, 2, 1000, 'CASH', '2026-07-02', '12:15:00', 30, false, 'Daily installment', 'Cash collection'],
    ['TXN-1021', 'RECEIVE', 6, 6, ravi.manager.id, agents[3].agent.id, 3, 500, 'CASH', '2026-07-03', '13:45:00', 12, false, 'Daily installment', 'Sadar Bazaar collection'],
    ['TXN-1022', 'RECEIVE', 7, 7, ravi.manager.id, agents[3].agent.id, 3, 0, 'CASH', '2026-07-03', '16:20:00', 10, true, 'Gap day', 'Customer out of station'],
    ['TXN-1023', 'RECEIVE', 4, 4, ravi.manager.id, agents[2].agent.id, 2, 1000, 'UPI', '2026-07-04', '11:05:00', 31, false, 'Daily installment', 'UPI collection'],
    ['TXN-1024', 'RECEIVE', 5, 5, ravi.manager.id, agents[2].agent.id, 2, 1100, 'CASH', '2026-07-05', '10:55:00', 4, false, 'Daily installment', 'Today Rohini collection'],
    ['TXN-1025', 'RECEIVE', 6, 6, ravi.manager.id, agents[3].agent.id, 3, 500, 'CASH', '2026-07-05', '15:00:00', 14, false, 'Daily installment', 'Today Sadar collection'],
    ['TXN-1026', 'SEND', 8, 8, ananya.manager.id, null, 4, 32000, 'CHEQUE', '2026-07-02', '09:55:00', 1, false, 'Loan disbursement', 'Cheque disbursement to dairy owner'],
    ['TXN-1027', 'RECEIVE', 8, 8, ananya.manager.id, agents[4].agent.id, 4, 640, 'CASH', '2026-07-03', '12:10:00', 8, false, 'Daily installment', 'Raj Nagar route'],
    ['TXN-1028', 'RECEIVE', 9, 9, ananya.manager.id, agents[4].agent.id, 5, 440, 'UPI', '2026-07-04', '11:45:00', 7, false, 'Daily installment', 'Vaishali UPI payment'],
    ['TXN-1029', 'RECEIVE', 8, 8, ananya.manager.id, agents[4].agent.id, 4, 640, 'CASH', '2026-07-05', '12:25:00', 9, false, 'Daily installment', 'Today Raj Nagar payment'],
    ['TXN-1030', 'RECEIVE', 9, 9, ananya.manager.id, agents[4].agent.id, 5, 0, 'CASH', '2026-07-05', '14:30:00', 8, true, 'Gap day', 'Sunday half-day closure'],
  ] as const;

  const transactions = [];
  for (const seed of transactionSeeds) {
    const [transactionNo, type, ownerIndex, loanIndex, managerId, agentId, marketIndex, amount, paymentMode, entryDate, entryTime, collectionDay, isGap, purpose, notes] = seed;
    transactions.push(await upsertTransaction({
      transactionNo,
      type,
      shopOwnerId: shopOwners[ownerIndex].id,
      loanAccountId: loans[loanIndex].id,
      managerId,
      agentId,
      marketId: markets[marketIndex].id,
      amount,
      paymentMode,
      entryDate,
      entryTime,
      collectionDay,
      isGap,
      purpose,
      notes,
    }));
  }

  await Promise.all([
    upsertDayClose({ managerId: priya.manager.id, branchId: branches[0].id, marketId: markets[0].id, closeDate: '2026-07-01', openingCash: 150000, status: 'APPROVED', notes: 'Central Market approved close' }),
    upsertDayClose({ managerId: priya.manager.id, branchId: branches[0].id, marketId: markets[1].id, closeDate: '2026-07-01', openingCash: 100000, status: 'APPROVED', notes: 'Station Market approved close' }),
    upsertDayClose({ managerId: priya.manager.id, branchId: branches[0].id, marketId: markets[0].id, closeDate: '2026-07-02', openingCash: 101970, status: 'SUBMITTED', notes: 'Awaiting admin review' }),
    upsertDayClose({ managerId: priya.manager.id, branchId: branches[0].id, marketId: markets[1].id, closeDate: '2026-07-02', openingCash: 100000, status: 'SUBMITTED', notes: 'Station Market submitted close' }),
    upsertDayClose({ managerId: priya.manager.id, branchId: branches[0].id, marketId: markets[0].id, closeDate: '2026-07-03', openingCash: 103940, status: 'SUBMITTED', notes: 'One gap marked for bakery route' }),
    upsertDayClose({ managerId: priya.manager.id, branchId: branches[0].id, marketId: markets[1].id, closeDate: '2026-07-04', openingCash: 55600, status: 'DRAFT', notes: 'Draft close kept editable for demo' }),
    upsertDayClose({ managerId: ravi.manager.id, branchId: branches[1].id, marketId: markets[2].id, closeDate: '2026-07-01', openingCash: 125000, status: 'APPROVED', notes: 'Rohini approved close' }),
    upsertDayClose({ managerId: ravi.manager.id, branchId: branches[1].id, marketId: markets[2].id, closeDate: '2026-07-02', openingCash: 86000, status: 'SUBMITTED', notes: 'Large disbursement submitted' }),
    upsertDayClose({ managerId: ravi.manager.id, branchId: branches[1].id, marketId: markets[3].id, closeDate: '2026-07-03', openingCash: 75000, status: 'SUBMITTED', notes: 'Includes one gap day' }),
    upsertDayClose({ managerId: ananya.manager.id, branchId: branches[2].id, marketId: markets[4].id, closeDate: '2026-07-02', openingCash: 90000, status: 'APPROVED', notes: 'Raj Nagar cheque disbursement close' }),
    upsertDayClose({ managerId: ananya.manager.id, branchId: branches[2].id, marketId: markets[5].id, closeDate: '2026-07-04', openingCash: 58000, status: 'SUBMITTED', notes: 'Vaishali submitted close' }),
  ]);

  await prisma.entryEditRequest.deleteMany({ where: { reason: { startsWith: '[DEMO]' } } });
  await prisma.entryEditRequest.createMany({
    data: [
      {
        transactionId: transactions[8].id,
        requesterId: priya.user.id,
        reviewerId: headAdmin.id,
        reason: '[DEMO] Manager requested correction from CASH to UPI.',
        requestedData: { paymentMode: 'UPI', notes: 'Customer later shared UPI reference.' },
        status: 'PENDING',
      },
      {
        transactionId: transactions[20].id,
        requesterId: ravi.user.id,
        reviewerId: northAdmin.id,
        reason: '[DEMO] Collection amount verified by admin.',
        requestedData: { amount: 500, notes: 'Approved after checking agent report.' },
        status: 'APPROVED',
        reviewNote: 'Looks correct for demo route.',
        reviewedAt: dt('2026-07-04', '18:00:00'),
      },
    ],
  });

  await prisma.notification.deleteMany({ where: { title: { startsWith: '[Demo]' } } });
  await prisma.notification.createMany({
    data: [
      { userId: owner.id, title: '[Demo] Owner overview ready', message: 'All branches, admins, managers, markets, collections, day closes, and backups are populated.', read: false, meta: { scope: 'owner' } },
      { userId: headAdmin.id, title: '[Demo] Day close waiting', message: 'Priya Mehta submitted multiple branch day closes for review.', read: false, meta: { managerId: priya.manager.id } },
      { userId: northAdmin.id, title: '[Demo] North branch active', message: 'Ravi Khanna has live collections and a pending edit workflow.', read: false, meta: { managerId: ravi.manager.id } },
      { userId: priya.user.id, title: '[Demo] Today route started', message: 'Today collections and top-up disbursement are visible on your manager dashboard.', read: false, meta: { date: '2026-07-05' } },
      { userId: ravi.user.id, title: '[Demo] Agent report updated', message: 'Rohini and Sadar Bazaar collections are synced for today.', read: true, meta: { date: '2026-07-05' } },
      { userId: agents[0].user.id, title: '[Demo] Collection assigned', message: 'Central Market customers are ready for collection follow-up.', read: false, meta: { marketId: markets[0].id } },
    ],
  });

  await prisma.backupSnapshot.deleteMany({ where: { label: { startsWith: '[DEMO]' } } });
  await prisma.backupSnapshot.createMany({
    data: [
      {
        type: 'DAY_CLOSE',
        label: '[DEMO] Before approving Priya 2026-07-03 close',
        payload: { manager: 'Priya Mehta', branch: 'Main Branch', date: '2026-07-03', entries: 3 },
        createdById: headAdmin.id,
      },
      {
        type: 'FULL_EXPORT',
        label: '[DEMO] Owner presentation backup',
        payload: { branches: branches.length, markets: markets.length, customers: shopOwners.length, transactions: transactionSeeds.length },
        createdById: owner.id,
      },
    ],
  });

  await prisma.auditLog.deleteMany({ where: { action: { startsWith: 'DEMO_' } } });
  await prisma.auditLog.createMany({
    data: [
      { userId: owner.id, action: 'DEMO_SEED_OWNER_REVIEW', resource: 'Seed Data', detail: 'Owner reviewed cross-branch demo dashboard.', ipAddress: '127.0.0.1', userAgent: 'Demo Seed Script' },
      { userId: headAdmin.id, action: 'DEMO_BRANCH_ADMIN_ASSIGNED', resource: 'Branch', detail: 'Admin assigned to Main and Ghaziabad branches.', ipAddress: '127.0.0.1', userAgent: 'Demo Seed Script' },
      { userId: priya.user.id, action: 'DEMO_MANAGER_COLLECTIONS_SYNCED', resource: 'MoneyTransaction', detail: 'Manager collections, gaps, agents, and day closes synced.', ipAddress: '127.0.0.1', userAgent: 'Demo Seed Script' },
      { userId: ravi.user.id, action: 'DEMO_MANAGER_AGENT_REPORT_SYNCED', resource: 'Agent', detail: 'North branch agent collections synced.', ipAddress: '127.0.0.1', userAgent: 'Demo Seed Script' },
    ],
  });
}

main()
  .then(async () => {
    await prisma.$disconnect();
  })
  .catch(async (error) => {
    console.error(error);
    await prisma.$disconnect();
    process.exit(1);
  });
