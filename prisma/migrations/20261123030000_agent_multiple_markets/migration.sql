-- CreateTable
CREATE TABLE `AgentMarket` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `agentId` INTEGER NOT NULL,
    `marketId` INTEGER NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `AgentMarket_marketId_idx`(`marketId`),
    UNIQUE INDEX `AgentMarket_agentId_marketId_key`(`agentId`, `marketId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `AgentMarket` ADD CONSTRAINT `AgentMarket_agentId_fkey` FOREIGN KEY (`agentId`) REFERENCES `Agent`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `AgentMarket` ADD CONSTRAINT `AgentMarket_marketId_fkey` FOREIGN KEY (`marketId`) REFERENCES `Market`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;


-- Backfill: every existing agent keeps their current market.
INSERT INTO `AgentMarket` (`agentId`, `marketId`)
SELECT `id`, `marketId` FROM `Agent` WHERE `marketId` IS NOT NULL;
