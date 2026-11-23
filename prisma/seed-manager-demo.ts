import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

const money = (value: number) => value.toFixed(2);
const atTime = (date: Date, hour: number, minute: number) => {
  const value = new Date(date);
  value.setHours(hour, minute, 0, 0);
  return value;
};

async function main() {
  const managerEmail = process.env.TARGET_MANAGER_EMAIL?.trim().toLowerCase();

  if (!managerEmail) {
    throw new Error('Set TARGET_MANAGER_EMAIL to the newly created manager login email.');
  }

  const manager = await prisma.manager.findFirst({
    where: { user: { email: managerEmail } },
    include: {
      user: true,
      branch: true,
      agents: {
        where: { isActive: true, marketId: { not: null } },
        include: { user: true, market: true },
        orderBy: { id: 'asc' },
      },
    },
  });

  if (!manager) {
    throw new Error(`No manager was found for ${managerEmail}.`);
  }

  if (!manager.agents.length) {
    throw new Error(`Manager ${manager.user.fullName} has no active agents with assigned markets.`);
  }

  const today = new Date();
  const customerNames = [
    ['Aarav Sharma', 'Aarav Daily Needs'],
    ['Meera Verma', 'Meera Garments'],
    ['Kabir Singh', 'Kabir Mobile Point'],
    ['Nisha Gupta', 'Nisha General Store'],
  ] as const;
  let createdCustomers = 0;
  let createdLoans = 0;
  let createdTransactions = 0;

  for (const [agentIndex, agent] of manager.agents.entries()) {
    if (!agent.marketId || !agent.market) continue;

    for (let customerIndex = 0; customerIndex < 2; customerIndex += 1) {
      const sequence = agentIndex * 2 + customerIndex;
      const [fullName, shopName] = customerNames[sequence % customerNames.length];
      const suffix = `${manager.id}-${agent.id}-${customerIndex + 1}`;
      const principalAmount = 25000 + sequence * 5000;
      const totalReceivable = Math.round(principalAmount * 1.2);
      const dailyInstallment = Math.round(totalReceivable / 60);
      const routeOrder = sequence + 1;

      const customer = await prisma.shopOwner.upsert({
        where: { customerCode: `DEMO-CUST-${suffix}` },
        update: {
          fullName,
          shopName: `${shopName} (${agent.market.name})`,
          phone: `+91 98000 ${String(manager.id).padStart(2, '0')}${String(routeOrder).padStart(3, '0')}`,
          address: `${agent.market.name}, ${manager.branch.name}`,
          marketId: agent.marketId,
          managerId: manager.id,
          routeOrder,
          customerStatus: sequence % 4 === 3 ? 'WATCH' : 'GOOD',
          isActive: true,
        },
        create: {
          customerCode: `DEMO-CUST-${suffix}`,
          fullName,
          shopName: `${shopName} (${agent.market.name})`,
          phone: `+91 98000 ${String(manager.id).padStart(2, '0')}${String(routeOrder).padStart(3, '0')}`,
          address: `${agent.market.name}, ${manager.branch.name}`,
          referenceName: 'Demo reference',
          guarantorName: 'Demo guarantor',
          marketId: agent.marketId,
          managerId: manager.id,
          routeOrder,
          customerStatus: sequence % 4 === 3 ? 'WATCH' : 'GOOD',
          isActive: true,
        },
      });
      createdCustomers += 1;

      const loan = await prisma.loanAccount.upsert({
        where: { accountNo: `DEMO-LOAN-${suffix}` },
        update: {
          shopOwnerId: customer.id,
          principalAmount: money(principalAmount),
          totalReceivable: money(totalReceivable),
          dailyInstallment: money(dailyInstallment),
          totalDays: 60,
          startDate: atTime(today, 9, 0),
          status: 'ACTIVE',
          notes: `Demo loan handled by ${agent.user.fullName}`,
        },
        create: {
          accountNo: `DEMO-LOAN-${suffix}`,
          shopOwnerId: customer.id,
          principalAmount: money(principalAmount),
          totalReceivable: money(totalReceivable),
          dailyInstallment: money(dailyInstallment),
          totalDays: 60,
          startDate: atTime(today, 9, 0),
          status: 'ACTIVE',
          notes: `Demo loan handled by ${agent.user.fullName}`,
        },
      });
      createdLoans += 1;

      await prisma.moneyTransaction.upsert({
        where: { transactionNo: `DEMO-SEND-${suffix}` },
        update: {
          shopOwnerId: customer.id,
          loanAccountId: loan.id,
          managerId: manager.id,
          agentId: null,
          marketId: agent.marketId,
          amount: money(principalAmount),
          entryDate: atTime(today, 9, 30 + customerIndex * 10),
        },
        create: {
          transactionNo: `DEMO-SEND-${suffix}`,
          type: 'SEND',
          shopOwnerId: customer.id,
          loanAccountId: loan.id,
          managerId: manager.id,
          agentId: null,
          marketId: agent.marketId,
          amount: money(principalAmount),
          paymentMode: 'CASH',
          entryDate: atTime(today, 9, 30 + customerIndex * 10),
          collectionDay: 1,
          purpose: 'Demo loan disbursement',
          notes: 'Generated for the newly created manager demo.',
          status: 'COMPLETED',
        },
      });
      createdTransactions += 1;

      await prisma.moneyTransaction.upsert({
        where: { transactionNo: `DEMO-RECEIVE-${suffix}` },
        update: {
          shopOwnerId: customer.id,
          loanAccountId: loan.id,
          managerId: manager.id,
          agentId: agent.id,
          marketId: agent.marketId,
          amount: money(dailyInstallment),
          entryDate: atTime(today, 12 + agentIndex, customerIndex * 10),
        },
        create: {
          transactionNo: `DEMO-RECEIVE-${suffix}`,
          type: 'RECEIVE',
          shopOwnerId: customer.id,
          loanAccountId: loan.id,
          managerId: manager.id,
          agentId: agent.id,
          marketId: agent.marketId,
          amount: money(dailyInstallment),
          paymentMode: customerIndex % 2 ? 'UPI' : 'CASH',
          entryDate: atTime(today, 12 + agentIndex, customerIndex * 10),
          collectionDay: 1,
          purpose: 'Demo daily installment',
          notes: `Collected by ${agent.user.fullName}.`,
          status: 'COMPLETED',
        },
      });
      createdTransactions += 1;
    }
  }

  console.log(
    `Demo data ready for ${manager.user.fullName}: ${createdCustomers} customers, ${createdLoans} loans, and ${createdTransactions} transactions across ${manager.agents.length} agents.`,
  );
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
