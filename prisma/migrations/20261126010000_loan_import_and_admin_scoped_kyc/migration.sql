-- DropIndex
DROP INDEX `ShopOwner_aadhaarNo_key` ON `ShopOwner`;

-- DropIndex
DROP INDEX `ShopOwner_panNo_key` ON `ShopOwner`;

-- AlterTable
ALTER TABLE `LoanAccount` ADD COLUMN `importedAt` DATETIME(3) NULL;

-- AlterTable
ALTER TABLE `MoneyTransaction` ADD COLUMN `isImported` BOOLEAN NOT NULL DEFAULT false;

-- CreateIndex
CREATE INDEX `MoneyTransaction_isImported_idx` ON `MoneyTransaction`(`isImported`);

-- CreateIndex
CREATE INDEX `ShopOwner_aadhaarNo_idx` ON `ShopOwner`(`aadhaarNo`);

-- CreateIndex
CREATE INDEX `ShopOwner_panNo_idx` ON `ShopOwner`(`panNo`);

