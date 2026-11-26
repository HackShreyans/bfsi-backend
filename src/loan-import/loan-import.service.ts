import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../shared/prisma.service';
import { normalizeKyc } from '../common/kyc';
import { assertKycUniqueInAdminScope } from '../common/kyc-scope';
import { inputDateKey, todayKey } from '../common/business-date';
import { nextSequence } from '../common/sequence';
import { loadLoanStats } from '../common/loan-stats';
import { planOpeningBalance } from '../common/opening-balance';
import { csvDate, csvNumber, parseCsv } from '../common/csv';
import { ImportLoanDto } from './dto/import-loan.dto';

const money = (value: number) => Number(value || 0).toFixed(2);
const dateOnly = (key: string) => new Date(`${key}T00:00:00.000Z`);

/**
 * Adds loans that were already running before the app (opening balances).
 * The history is stored as verified, opening-balance entries (isImported): they count
 * for the loan's repayment, stats and score, but never for cash, day closes,
 * handovers or vouchers.
 */
@Injectable()
export class LoanImportService {
  constructor(private readonly prisma: PrismaService) {}

  private dailyOf(dto: ImportLoanDto) {
    // Same default as the disbursement form: total repayable ÷ days, 2 decimals.
    return dto.dailyInstallment ?? Number((dto.totalReceivable / dto.totalDays).toFixed(2));
  }

  plan(dto: ImportLoanDto) {
    return planOpeningBalance({
      startDate: inputDateKey(dto.startDate),
      today: todayKey(),
      principal: dto.principal,
      totalReceivable: dto.totalReceivable,
      totalDays: dto.totalDays,
      dailyInstallment: this.dailyOf(dto),
      collectedAmount: dto.collectedAmount,
      gapDays: dto.gapDays,
      gapDates: (dto.gapDates || []).map((date) => inputDateKey(date)),
    });
  }

  preview(dto: ImportLoanDto) {
    const plan = this.plan(dto);
    return { ...plan, dailyInstallment: this.dailyOf(dto) };
  }

  /** Which manager owns the loan, and is the market inside that manager's branch? */
  private async resolveManager(dto: ImportLoanDto, user: any) {
    const role = String(user?.role?.name || user?.role || '');
    const market = await this.prisma.market.findUnique({ where: { id: dto.marketId }, select: { id: true, branchId: true, isActive: true } });
    if (!market || !market.isActive) throw new NotFoundException('Market not found.');
    if (role === 'MANAGER') {
      const manager = await this.prisma.manager.findFirst({ where: { userId: user.id }, select: { id: true, branchId: true } });
      if (!manager) throw new NotFoundException('Manager profile not found.');
      if (manager.branchId !== market.branchId) throw new ForbiddenException('This market is not in your branch.');
      return { managerId: manager.id, market };
    }
    if (!dto.managerId) throw new BadRequestException('Choose the manager who will handle this loan.');
    const manager = await this.prisma.manager.findUnique({ where: { id: dto.managerId }, select: { id: true, branchId: true } });
    if (!manager) throw new NotFoundException('Manager not found.');
    if (manager.branchId !== market.branchId) throw new BadRequestException('The manager must belong to the same branch as the market.');
    return { managerId: manager.id, market };
  }

  /** All checks of an import, without saving anything (used by single import and CSV dry run). */
  async prepare(input: ImportLoanDto, user: any) {
    const dto = normalizeKyc(input);
    const plan = this.plan(dto);
    if (plan.errors.length) throw new BadRequestException(plan.errors.join(' '));
    const { managerId, market } = await this.resolveManager(dto, user);

    // Customer: existing (same branch, no active loan) or new (KYC rules as for disbursement)
    let existing: { id: number; fullName: string; shopName: string } | null = null;
    if (dto.existingCustomerId) {
      const owner = await this.prisma.shopOwner.findUnique({ where: { id: dto.existingCustomerId }, include: { market: true, loanAccounts: { where: { status: 'ACTIVE' }, select: { id: true } } } });
      if (!owner) throw new NotFoundException('Customer not found.');
      if (owner.market.branchId !== market.branchId) throw new BadRequestException('This customer belongs to another branch.');
      if (owner.loanAccounts.length) throw new BadRequestException('This customer already has an active loan.');
      if (owner.kycStatus !== 'VERIFIED') throw new BadRequestException('Verify this customer\'s KYC first.');
      existing = owner;
    } else {
      if (!dto.fullName?.trim()) throw new BadRequestException('Customer name is required.');
      await assertKycUniqueInAdminScope(this.prisma, dto, market.id);
    }
    return { dto, plan, managerId, market, existing };
  }

  static readonly CSV_COLUMNS = [
    'market', 'manager_email', 'existing_customer_code', 'customer_name', 'shop_name', 'phone', 'address',
    'aadhaar', 'pan', 'ckyc', 'risk', 'start_date', 'loan_amount', 'total_repayable', 'days',
    'daily_installment', 'processing_fee', 'collected', 'gap_days', 'gap_dates', 'notes',
  ];
  private static readonly SYNONYMS: Record<string, string> = {
    market_name: 'market', market_id: 'market', manager: 'manager_email', customer_code: 'existing_customer_code',
    name: 'customer_name', full_name: 'customer_name', shop: 'shop_name', mobile: 'phone', aadhar: 'aadhaar',
    aadhaar_no: 'aadhaar', aadhar_no: 'aadhaar', pan_no: 'pan', pancard: 'pan', pan_card: 'pan', ckyc_number: 'ckyc',
    risk_category: 'risk', loan_start_date: 'start_date', disbursement_date: 'start_date', principal: 'loan_amount',
    amount_given: 'loan_amount', total_receivable: 'total_repayable', repayable: 'total_repayable', duration: 'days',
    duration_days: 'days', total_days: 'days', daily: 'daily_installment', installment: 'daily_installment',
    collected_amount: 'collected', total_collected: 'collected', gaps: 'gap_days', gap_date: 'gap_dates', gap_dates_list: 'gap_dates',
  };
  private static readonly MAX_ROWS = 500;

  /** CSV template with the expected columns and two example rows. */
  template() {
    const rows = [
      LoanImportService.CSV_COLUMNS,
      ['Main Market', '', '', 'Ramesh Kumar', 'Ramesh General Store', '9876543210', 'Shop 12, Main Road', '234567890124', 'ABCPE1234F', '', 'MEDIUM', '2026-10-01', '10000', '12000', '50', '', '0', '2400', '2', '', ''],
      ['Main Market', '', 'CUST-001234', '', '', '', '', '', '', '', '', '01/11/2026', '5000', '6000', '30', '200', '0', '1000', '', '03-11-2026; 07-11-2026', 'Existing customer'],
    ];
    return rows.map((row) => row.map((cell) => (/[",\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell)).join(',')).join('\n') + '\n';
  }

  /**
   * Bulk upload of existing loans from CSV. dryRun = check every row and save nothing.
   * Otherwise each valid row is saved in its own all-or-nothing transaction and the
   * result of every row is returned.
   */
  async bulk(body: { csv?: string; dryRun?: boolean }, user: any) {
    const table = parseCsv(String(body?.csv || ''));
    if (table.length < 2) throw new BadRequestException('The file is empty. Add a header row and at least one loan row (download the template).');
    const header = table[0].map((cell) => {
      const key = cell.trim().toLowerCase().replace(/[\s-]+/g, '_');
      return LoanImportService.SYNONYMS[key] || key;
    });
    const missing = ['market', 'start_date', 'loan_amount', 'total_repayable', 'days', 'collected'].filter((col) => !header.includes(col));
    if (!header.includes('customer_name') && !header.includes('existing_customer_code')) missing.push('customer_name');
    if (missing.length) throw new BadRequestException(`Missing column${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}. Download the template for the exact columns.`);
    const dataRows = table.slice(1);
    if (dataRows.length > LoanImportService.MAX_ROWS) throw new BadRequestException(`At most ${LoanImportService.MAX_ROWS} loans per upload (this file has ${dataRows.length}). Split the file.`);

    const role = String(user?.role?.name || user?.role || '');
    const ownManager = role === 'MANAGER' ? await this.prisma.manager.findFirst({ where: { userId: user.id }, select: { id: true, branchId: true } }) : null;
    const markets = await this.prisma.market.findMany({
      where: { isActive: true, ...(ownManager ? { branchId: ownManager.branchId } : {}) },
      select: { id: true, name: true, branchId: true, branch: { select: { name: true } } },
    });
    const seenKyc = new Map<string, number>();
    const results: Array<Record<string, any>> = [];

    for (let index = 0; index < dataRows.length; index++) {
      const line = index + 2; // spreadsheet row number (header is row 1)
      const cells = dataRows[index];
      const get = (col: string) => {
        const at = header.indexOf(col);
        return at >= 0 ? String(cells[at] ?? '').trim() : '';
      };
      const errors: string[] = [];
      // Market (name or id) inside the user's scope
      const marketText = get('market');
      let market = /^\d+$/.test(marketText) ? markets.find((item) => item.id === Number(marketText)) : undefined;
      if (!market && marketText) {
        const matches = markets.filter((item) => item.name.trim().toLowerCase() === marketText.toLowerCase());
        if (matches.length > 1) errors.push(`Market "${marketText}" exists in ${matches.length} branches; use the market id.`);
        market = matches.length === 1 ? matches[0] : undefined;
      }
      if (!market && !errors.length) errors.push(marketText ? `Market "${marketText}" not found${ownManager ? ' in your branch' : ''}.` : 'Market is required.');
      // Manager (admins): by email, or the only manager of that branch
      let managerId: number | undefined;
      if (!ownManager && market) {
        const email = get('manager_email').toLowerCase();
        const candidates = await this.prisma.manager.findMany({ where: { branchId: market.branchId, ...(email ? { user: { email } } : {}) }, select: { id: true } });
        if (candidates.length === 1) managerId = candidates[0].id;
        else errors.push(email ? `Manager ${email} not found in branch ${market.branch.name}.` : `Branch ${market.branch.name} has ${candidates.length} managers; add manager_email.`);
      }
      // Existing customer by code
      let existingCustomerId: number | undefined;
      const code = get('existing_customer_code');
      if (code) {
        const owner = await this.prisma.shopOwner.findFirst({ where: { customerCode: code }, select: { id: true } });
        if (owner) existingCustomerId = owner.id;
        else errors.push(`Customer code ${code} not found.`);
      }
      const num = (col: string, label: string, required = true) => {
        const value = csvNumber(get(col));
        if (value === undefined) { if (required) errors.push(`${label} is required.`); return undefined; }
        if (Number.isNaN(value)) { errors.push(`${label} "${get(col)}" is not a number.`); return undefined; }
        return value;
      };
      const startDate = csvDate(get('start_date'));
      if (!startDate) errors.push(get('start_date') ? `Start date "${get('start_date')}" is not a valid date (use YYYY-MM-DD or DD-MM-YYYY).` : 'Start date is required.');
      const principal = num('loan_amount', 'Loan amount');
      const totalReceivable = num('total_repayable', 'Total repayable');
      const totalDays = num('days', 'Days');
      const dailyInstallment = num('daily_installment', 'Daily installment', false);
      const processingFee = num('processing_fee', 'Processing fee', false);
      const collectedAmount = num('collected', 'Collected');
      // Exact gap dates: "2026-11-03; 2026-11-07" (separated by ; | or spaces, or commas inside quotes)
      const gapDateText = get('gap_dates');
      const gapDateParts = gapDateText ? gapDateText.split(/[;|,\s]+/).filter(Boolean) : [];
      const gapDates = gapDateParts.map((part) => csvDate(part));
      const badGapDates = gapDateParts.filter((_, i) => !gapDates[i]);
      if (badGapDates.length) errors.push(`Gap date${badGapDates.length > 1 ? 's' : ''} ${badGapDates.join(', ')} not valid (use YYYY-MM-DD or DD-MM-YYYY).`);
      const gapDays = num('gap_days', 'Gap days', false) ?? 0;
      const risk = get('risk').toUpperCase();
      if (risk && !['LOW', 'MEDIUM', 'HIGH'].includes(risk)) errors.push('Risk must be LOW, MEDIUM or HIGH.');

      const dto: ImportLoanDto = {
        marketId: market?.id as number,
        managerId,
        existingCustomerId,
        fullName: get('customer_name') || undefined,
        shopName: get('shop_name') || undefined,
        phone: get('phone') || undefined,
        address: get('address') || undefined,
        aadhaarNo: get('aadhaar') || undefined,
        panNo: get('pan') || undefined,
        ckycNumber: get('ckyc') || undefined,
        riskCategory: (risk || undefined) as ImportLoanDto['riskCategory'],
        startDate,
        principal: principal as number,
        totalReceivable: totalReceivable as number,
        totalDays: totalDays as number,
        dailyInstallment,
        processingFee,
        collectedAmount: collectedAmount as number,
        gapDays,
        gapDates: gapDates.filter(Boolean),
        notes: get('notes') || undefined,
      };
      const summary: Record<string, any> = {
        row: line,
        customer: existingCustomerId ? code : dto.fullName || '-',
        shop: dto.shopName || dto.fullName || '-',
        market: market?.name || marketText,
        loanAmount: principal ?? null,
        collected: collectedAmount ?? null,
      };
      if (!errors.length) {
        try {
          const prepared = await this.prepare(dto, user);
          // The same person twice in one file (the database check cannot see unsaved rows)
          for (const [label, value] of [['Aadhaar', prepared.dto.aadhaarNo], ['PAN', prepared.dto.panNo]] as const) {
            if (!value || existingCustomerId) continue;
            const key = `${label}:${value}`;
            if (seenKyc.has(key)) errors.push(`Same ${label} as row ${seenKyc.get(key)} in this file.`);
            else seenKyc.set(key, line);
          }
          Object.assign(summary, {
            paidDays: prepared.plan.paidEntries.length,
            gapDays: prepared.plan.gapEntries.length,
            remaining: prepared.plan.remainingBalance,
          });
        } catch (error) {
          errors.push((error as any)?.response?.message ? [].concat((error as any).response.message).join(' ') : (error as Error).message);
        }
      }
      if (errors.length) {
        results.push({ ...summary, status: 'ERROR', errors });
        continue;
      }
      if (body?.dryRun) {
        results.push({ ...summary, status: 'READY', errors: [] });
        continue;
      }
      try {
        const saved = await this.importLoan(dto, user);
        results.push({ ...summary, status: 'IMPORTED', errors: [], accountNo: saved.loan.accountNo, customerId: saved.customer.id });
      } catch (error) {
        results.push({ ...summary, status: 'ERROR', errors: [(error as any)?.response?.message ? [].concat((error as any).response.message).join(' ') : (error as Error).message] });
      }
    }
    const count = (status: string) => results.filter((row) => row.status === status).length;
    return { dryRun: Boolean(body?.dryRun), total: results.length, ready: count('READY'), imported: count('IMPORTED'), failed: count('ERROR'), rows: results };
  }

  async importLoan(input: ImportLoanDto, user: any) {
    const { dto, plan, managerId, market, existing } = await this.prepare(input, user);
    const startKey = inputDateKey(dto.startDate);
    const daily = this.dailyOf(dto);

    const fees = Number(dto.processingFee || 0) + Number(dto.otherCharges || 0);
    const now = new Date();
    const result = await this.prisma.$transaction(async (tx) => {
      const owner = existing ?? await tx.shopOwner.create({
        data: {
          customerCode: `CUST-${String((await nextSequence(tx, 'CUST', async () => 1000))).padStart(6, '0')}`,
          fullName: dto.fullName!.trim(),
          shopName: (dto.shopName || dto.fullName)!.trim(),
          phone: dto.phone?.trim() || null,
          address: dto.address?.trim() || null,
          aadhaarNo: dto.aadhaarNo || null,
          panNo: dto.panNo || null,
          ckycNumber: dto.ckycNumber || null,
          // Old customers may not have KYC at hand: they are added as 'review required'
          // (no new loan until KYC is verified), the running loan continues normally.
          kycStatus: dto.aadhaarNo || dto.panNo || dto.ckycNumber ? 'VERIFIED' : 'REVIEW_REQUIRED',
          kycVerifiedAt: dto.aadhaarNo || dto.panNo || dto.ckycNumber ? now : null,
          consentAt: now,
          riskCategory: dto.riskCategory || 'MEDIUM',
          marketId: market.id,
          managerId,
        },
      });
      const loanNo = await nextSequence(tx, `LN-${owner.id}`, async () => 1000 + (await tx.loanAccount.count({ where: { shopOwnerId: owner.id } })));
      const loan = await tx.loanAccount.create({
        data: {
          accountNo: `LN-${owner.id}-${String(loanNo).padStart(4, '0')}`,
          shopOwnerId: owner.id,
          principalAmount: money(dto.principal),
          totalReceivable: money(dto.totalReceivable),
          dailyInstallment: money(daily),
          totalDays: dto.totalDays,
          startDate: dateOnly(startKey),
          maturityDate: dateOnly(plan.maturityDate),
          processingFee: money(dto.processingFee || 0),
          otherCharges: money(dto.otherCharges || 0),
          netDisbursedAmount: money(Math.max(0, dto.principal - fees)),
          notes: [dto.notes, 'Existing loan added (opening balance)'].filter(Boolean).join(' · '),
          importedAt: now,
        },
      });
      const number = async () => `OB-${String(await nextSequence(tx, 'OB', async () => 1000)).padStart(4, '0')}`;
      const base = { shopOwnerId: owner.id, loanAccountId: loan.id, managerId, marketId: market.id, paymentMode: 'CASH' as const, status: 'COMPLETED' as const, isImported: true };
      await tx.moneyTransaction.create({
        data: { ...base, transactionNo: await number(), type: 'SEND', amount: money(dto.principal), entryDate: dateOnly(startKey), purpose: 'Opening balance: loan given before the app' },
      });
      for (const entry of plan.paidEntries) {
        await tx.moneyTransaction.create({
          data: { ...base, transactionNo: await number(), type: 'RECEIVE', amount: money(entry.amount), entryDate: dateOnly(entry.date), collectionDay: entry.day, isGap: false, purpose: 'Opening balance: collected before the app' },
        });
      }
      for (const entry of plan.gapEntries) {
        await tx.moneyTransaction.create({
          data: { ...base, transactionNo: await number(), type: 'RECEIVE', amount: money(0), entryDate: dateOnly(entry.date), collectionDay: entry.day, isGap: true, purpose: 'Opening balance: gap before the app', notes: 'Gap day recorded when the existing loan was added' },
        });
      }
      await tx.auditLog.create({
        data: {
          userId: user.id,
          action: 'LOAN_IMPORTED',
          resource: 'LoanAccount',
          detail: `Existing loan ${loan.accountNo} added for ${owner.fullName}: started ${startKey}, ${dto.totalDays} days, given ${money(dto.principal)}, repayable ${money(dto.totalReceivable)}, collected ${money(dto.collectedAmount)} in ${plan.paidEntries.length} days, ${plan.gapEntries.length} gap days.`,
        },
      });
      return { owner, loan };
    }, { timeout: 30_000 });

    const stats = (await loadLoanStats(this.prisma, [result.loan])).get(result.loan.id);
    return {
      customer: { id: result.owner.id, fullName: result.owner.fullName, shopName: result.owner.shopName },
      loan: { ...result.loan, stats },
      paidDays: plan.paidEntries.length,
      gapDays: plan.gapEntries.length,
      notRecordedDays: plan.notRecordedDays,
    };
  }
}
