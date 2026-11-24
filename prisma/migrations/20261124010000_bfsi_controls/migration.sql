-- AlterTable
ALTER TABLE `LoanAccount` ADD COLUMN `assetClass` ENUM('STANDARD', 'SMA_0', 'SMA_1', 'SMA_2', 'NPA') NOT NULL DEFAULT 'STANDARD',
    ADD COLUMN `classifiedAt` DATETIME(3) NULL,
    ADD COLUMN `dpd` INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN `npaSince` DATETIME(3) NULL,
    ADD COLUMN `overdueAmount` DECIMAL(12, 2) NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE `NumberSequence` (
    `name` VARCHAR(191) NOT NULL,
    `value` INTEGER NOT NULL,
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`name`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE UNIQUE INDEX `ShopOwner_aadhaarNo_key` ON `ShopOwner`(`aadhaarNo`);

-- CreateIndex
CREATE UNIQUE INDEX `ShopOwner_panNo_key` ON `ShopOwner`(`panNo`);


-- Continue numbering from the highest existing numbers (never reuse a number).
INSERT INTO `NumberSequence` (`name`, `value`, `updatedAt`)
SELECT 'SM', COALESCE(MAX(CAST(SUBSTRING(`transactionNo`, 4) AS UNSIGNED)), 1000), CURRENT_TIMESTAMP(3) FROM `MoneyTransaction` WHERE `transactionNo` LIKE 'SM-%';
INSERT INTO `NumberSequence` (`name`, `value`, `updatedAt`)
SELECT 'RM', COALESCE(MAX(CAST(SUBSTRING(`transactionNo`, 4) AS UNSIGNED)), 1000), CURRENT_TIMESTAMP(3) FROM `MoneyTransaction` WHERE `transactionNo` LIKE 'RM-%';
