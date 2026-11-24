import { Prisma } from '@prisma/client';

/**
 * Reserves the next number of a named sequence inside the caller's transaction.
 * MySQL's INSERT … ON DUPLICATE KEY UPDATE takes a row lock, so two simultaneous
 * requests can never receive the same number, and numbers are never reused.
 * `initial` is the last number already issued when the sequence does not exist yet.
 */
export async function nextSequence(tx: Prisma.TransactionClient, name: string, initial: () => Promise<number>) {
  const exists = await tx.$queryRaw<Array<{ value: number }>>`SELECT value FROM NumberSequence WHERE name = ${name}`;
  const start = exists.length ? 0 : await initial();
  await tx.$executeRaw`
    INSERT INTO NumberSequence (name, value, updatedAt) VALUES (${name}, ${start + 1}, NOW(3))
    ON DUPLICATE KEY UPDATE value = value + 1, updatedAt = NOW(3)`;
  const rows = await tx.$queryRaw<Array<{ value: number }>>`SELECT value FROM NumberSequence WHERE name = ${name}`;
  return Number(rows[0].value);
}
