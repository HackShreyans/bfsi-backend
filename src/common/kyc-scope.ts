import { ConflictException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../shared/prisma.service';

/**
 * One customer per Aadhaar / PAN *within the same admin* (all branches that admin owns).
 * A different admin may register the same person. If a branch has no admin, the branch
 * itself is the scope.
 */
export async function assertKycUniqueInAdminScope(
  prisma: PrismaService,
  dto: { aadhaarNo?: string | null; panNo?: string | null },
  marketId: number,
  exceptCustomerId?: number,
) {
  if (!dto.aadhaarNo && !dto.panNo) return;
  const market = await prisma.market.findUnique({ where: { id: marketId }, select: { branch: { select: { id: true, adminId: true } } } });
  if (!market) throw new NotFoundException('Market not found.');
  const scope = market.branch.adminId ? { adminId: market.branch.adminId } : { id: market.branch.id };
  for (const [field, label] of [['aadhaarNo', 'Aadhaar'], ['panNo', 'PAN']] as const) {
    const value = dto[field];
    if (!value) continue;
    const existing = await prisma.shopOwner.findFirst({
      where: {
        [field]: value,
        ...(exceptCustomerId ? { id: { not: exceptCustomerId } } : {}),
        market: { branch: scope },
      },
      select: { customerCode: true, fullName: true, market: { select: { name: true } } },
    });
    if (existing) {
      throw new ConflictException(
        `This ${label} is already registered to customer ${existing.customerCode} (${existing.fullName}, ${existing.market?.name || 'market'}). One person can have only one customer record under the same admin.`,
      );
    }
  }
}
