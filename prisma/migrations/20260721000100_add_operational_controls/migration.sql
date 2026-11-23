-- AlterTable
ALTER TABLE `ShopOwner`
  ADD COLUMN `aadhaarNo` VARCHAR(191) NULL,
  ADD COLUMN `panNo` VARCHAR(191) NULL,
  ADD COLUMN `referenceName` VARCHAR(191) NULL,
  ADD COLUMN `referencePhone` VARCHAR(191) NULL,
  ADD COLUMN `guarantorName` VARCHAR(191) NULL,
  ADD COLUMN `guarantorPhone` VARCHAR(191) NULL,
  ADD COLUMN `customerStatus` ENUM('GOOD', 'WATCH', 'HOLD', 'DO_NOT_LOAN') NOT NULL DEFAULT 'GOOD',
  ADD COLUMN `routeOrder` INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE `AgentCashHandover` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `agentId` INTEGER NOT NULL,
    `managerId` INTEGER NOT NULL,
    `marketId` INTEGER NULL,
    `handoverDate` DATETIME(3) NOT NULL,
    `expectedAmount` DECIMAL(12, 2) NOT NULL,
    `submittedAmount` DECIMAL(12, 2) NOT NULL,
    `verifiedAmount` DECIMAL(12, 2) NULL,
    `difference` DECIMAL(12, 2) NOT NULL DEFAULT 0,
    `status` ENUM('SUBMITTED', 'VERIFIED', 'REJECTED') NOT NULL DEFAULT 'SUBMITTED',
    `notes` VARCHAR(191) NULL,
    `agentUserId` INTEGER NULL,
    `verifiedById` INTEGER NULL,
    `verifiedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    INDEX `AgentCashHandover_agentId_handoverDate_idx`(`agentId`, `handoverDate`),
    INDEX `AgentCashHandover_managerId_handoverDate_idx`(`managerId`, `handoverDate`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `UserSession` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `userId` INTEGER NOT NULL,
    `tokenHint` VARCHAR(191) NULL,
    `role` VARCHAR(191) NULL,
    `device` VARCHAR(191) NULL,
    `ipAddress` VARCHAR(191) NULL,
    `revoked` BOOLEAN NOT NULL DEFAULT false,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `revokedAt` DATETIME(3) NULL,
    INDEX `UserSession_userId_revoked_idx`(`userId`, `revoked`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `AgentCashHandover` ADD CONSTRAINT `AgentCashHandover_agentId_fkey` FOREIGN KEY (`agentId`) REFERENCES `Agent`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `AgentCashHandover` ADD CONSTRAINT `AgentCashHandover_managerId_fkey` FOREIGN KEY (`managerId`) REFERENCES `Manager`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `AgentCashHandover` ADD CONSTRAINT `AgentCashHandover_marketId_fkey` FOREIGN KEY (`marketId`) REFERENCES `Market`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `AgentCashHandover` ADD CONSTRAINT `AgentCashHandover_agentUserId_fkey` FOREIGN KEY (`agentUserId`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `AgentCashHandover` ADD CONSTRAINT `AgentCashHandover_verifiedById_fkey` FOREIGN KEY (`verifiedById`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `UserSession` ADD CONSTRAINT `UserSession_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
