ALTER TABLE `DayClose` ADD COLUMN `expenseAmount` DECIMAL(12, 2) NOT NULL DEFAULT 0;

CREATE TABLE `DailyExpense` (
  `id` INTEGER NOT NULL AUTO_INCREMENT,
  `managerId` INTEGER NOT NULL,
  `branchId` INTEGER NOT NULL,
  `marketId` INTEGER NULL,
  `category` ENUM('PETROL', 'AGENT_FOOD', 'VEGETABLE', 'SALARY', 'ADVANCE', 'OFFICE', 'OTHER') NOT NULL,
  `amount` DECIMAL(12, 2) NOT NULL,
  `expenseDate` DATETIME(3) NOT NULL,
  `paidTo` VARCHAR(191) NULL,
  `notes` VARCHAR(191) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,

  INDEX `DailyExpense_branchId_expenseDate_idx`(`branchId`, `expenseDate`),
  INDEX `DailyExpense_managerId_expenseDate_idx`(`managerId`, `expenseDate`),
  INDEX `DailyExpense_marketId_expenseDate_idx`(`marketId`, `expenseDate`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `DailyExpense` ADD CONSTRAINT `DailyExpense_managerId_fkey` FOREIGN KEY (`managerId`) REFERENCES `Manager`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `DailyExpense` ADD CONSTRAINT `DailyExpense_branchId_fkey` FOREIGN KEY (`branchId`) REFERENCES `Branch`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `DailyExpense` ADD CONSTRAINT `DailyExpense_marketId_fkey` FOREIGN KEY (`marketId`) REFERENCES `Market`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
