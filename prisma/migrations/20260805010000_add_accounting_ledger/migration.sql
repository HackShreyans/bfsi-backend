-- Immutable, balanced accounting vouchers generated when a manager submits day close.
CREATE TABLE `AccountingVoucher` (
  `id` INTEGER NOT NULL AUTO_INCREMENT,
  `voucherNo` VARCHAR(191) NOT NULL,
  `businessDate` DATETIME(3) NOT NULL,
  `sourceType` ENUM('DISBURSEMENT', 'COLLECTION', 'EXPENSE', 'CASH_HANDOVER', 'CASH_MOVEMENT') NOT NULL,
  `sourceId` INTEGER NOT NULL,
  `description` VARCHAR(191) NOT NULL,
  `managerId` INTEGER NOT NULL,
  `branchId` INTEGER NOT NULL,
  `marketId` INTEGER NULL,
  `dayCloseId` INTEGER NOT NULL,
  `totalDebit` DECIMAL(12, 2) NOT NULL,
  `totalCredit` DECIMAL(12, 2) NOT NULL,
  `status` ENUM('POSTED', 'REVERSED') NOT NULL DEFAULT 'POSTED',
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE INDEX `AccountingVoucher_voucherNo_key`(`voucherNo`),
  UNIQUE INDEX `AccountingVoucher_dayCloseId_sourceType_sourceId_key`(`dayCloseId`, `sourceType`, `sourceId`),
  INDEX `AccountingVoucher_businessDate_branchId_idx`(`businessDate`, `branchId`),
  INDEX `AccountingVoucher_managerId_businessDate_idx`(`managerId`, `businessDate`),
  INDEX `AccountingVoucher_marketId_businessDate_idx`(`marketId`, `businessDate`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `AccountingLedgerLine` (
  `id` INTEGER NOT NULL AUTO_INCREMENT,
  `voucherId` INTEGER NOT NULL,
  `accountCode` VARCHAR(191) NOT NULL,
  `accountName` VARCHAR(191) NOT NULL,
  `debit` DECIMAL(12, 2) NOT NULL DEFAULT 0,
  `credit` DECIMAL(12, 2) NOT NULL DEFAULT 0,
  `party` VARCHAR(191) NULL,
  `memo` VARCHAR(191) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX `AccountingLedgerLine_voucherId_idx`(`voucherId`),
  INDEX `AccountingLedgerLine_accountCode_idx`(`accountCode`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `AccountingVoucher` ADD CONSTRAINT `AccountingVoucher_managerId_fkey` FOREIGN KEY (`managerId`) REFERENCES `Manager`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `AccountingVoucher` ADD CONSTRAINT `AccountingVoucher_branchId_fkey` FOREIGN KEY (`branchId`) REFERENCES `Branch`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `AccountingVoucher` ADD CONSTRAINT `AccountingVoucher_marketId_fkey` FOREIGN KEY (`marketId`) REFERENCES `Market`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `AccountingVoucher` ADD CONSTRAINT `AccountingVoucher_dayCloseId_fkey` FOREIGN KEY (`dayCloseId`) REFERENCES `DayClose`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `AccountingLedgerLine` ADD CONSTRAINT `AccountingLedgerLine_voucherId_fkey` FOREIGN KEY (`voucherId`) REFERENCES `AccountingVoucher`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `DayClose` ADD COLUMN `cashMovementAmount` DECIMAL(12, 2) NOT NULL DEFAULT 0;

CREATE TABLE `CashMovement` (
  `id` INTEGER NOT NULL AUTO_INCREMENT,
  `movementNo` VARCHAR(191) NOT NULL,
  `type` ENUM('BANK_DEPOSIT', 'BANK_WITHDRAWAL', 'CASH_ADJUSTMENT_IN', 'CASH_ADJUSTMENT_OUT') NOT NULL,
  `amount` DECIMAL(12, 2) NOT NULL,
  `movementDate` DATETIME(3) NOT NULL,
  `managerId` INTEGER NOT NULL,
  `branchId` INTEGER NOT NULL,
  `marketId` INTEGER NULL,
  `reference` VARCHAR(191) NULL,
  `notes` VARCHAR(191) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE INDEX `CashMovement_movementNo_key`(`movementNo`),
  INDEX `CashMovement_managerId_movementDate_idx`(`managerId`, `movementDate`),
  INDEX `CashMovement_branchId_movementDate_idx`(`branchId`, `movementDate`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `CashMovement` ADD CONSTRAINT `CashMovement_managerId_fkey` FOREIGN KEY (`managerId`) REFERENCES `Manager`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `CashMovement` ADD CONSTRAINT `CashMovement_branchId_fkey` FOREIGN KEY (`branchId`) REFERENCES `Branch`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `CashMovement` ADD CONSTRAINT `CashMovement_marketId_fkey` FOREIGN KEY (`marketId`) REFERENCES `Market`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
