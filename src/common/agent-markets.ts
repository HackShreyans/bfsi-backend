import { PrismaService } from '../shared/prisma.service';

/**
 * Every market an agent may collect in: the AgentMarket assignments plus the
 * primary Agent.marketId. All agent scoping must go through this helper.
 */
export async function agentMarketIds(prisma: PrismaService, agent: { id: number; marketId?: number | null }) {
  const rows = await prisma.agentMarket.findMany({ where: { agentId: agent.id }, select: { marketId: true } });
  const ids = new Set(rows.map((row) => row.marketId));
  if (agent.marketId) ids.add(agent.marketId);
  return [...ids];
}
