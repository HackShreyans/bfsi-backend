-- Adjusting vouchers for admin-approved corrections to closed-day entries.
ALTER TABLE `AccountingVoucher` MODIFY `sourceType` ENUM('DISBURSEMENT', 'COLLECTION', 'EXPENSE', 'CASH_HANDOVER', 'CASH_MOVEMENT', 'ADJUSTMENT') NOT NULL;
