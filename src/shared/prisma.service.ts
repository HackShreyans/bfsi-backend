import { Injectable, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

/**
 * Spread into a MoneyTransaction `where` to INCLUDE opening-balance (imported) entries,
 * e.g. `where: { loanAccountId, ...INCLUDE_IMPORTED }`. Only loan-repayment maths should.
 */
export const INCLUDE_IMPORTED = { isImported: undefined } as { isImported?: boolean };

const READ_ACTIONS = new Set(['findMany', 'findFirst', 'findFirstOrThrow', 'count', 'aggregate', 'groupBy']);

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit {
  constructor() {
    super();
    /**
     * Opening-balance (imported) money entries describe loans that existed before the
     * app. They must never reach cash books, day closes, handovers, vouchers or ledger
     * lists, so every MoneyTransaction read excludes them by default. Code that needs
     * them (loan repayment maths) opts in by putting `isImported` in its where clause.
     * Relation includes (customer → loan → transactions) are not filtered, so the
     * customer's day-by-day history still shows them.
     */
    this.$use(async (params, next) => {
      if (params.model === 'MoneyTransaction' && READ_ACTIONS.has(params.action)) {
        params.args = params.args ?? {};
        const where = params.args.where ?? {};
        if (!Object.prototype.hasOwnProperty.call(where, 'isImported')) {
          params.args.where = { ...where, isImported: false };
        }
      }
      return next(params);
    });
  }

  async onModuleInit() {
    await this.$connect();
  }
}
