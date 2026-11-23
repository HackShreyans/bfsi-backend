ALTER TABLE `Agent` ADD COLUMN `marketId` INTEGER NULL;
CREATE INDEX `Agent_marketId_idx` ON `Agent`(`marketId`);
ALTER TABLE `Agent` ADD CONSTRAINT `Agent_marketId_fkey` FOREIGN KEY (`marketId`) REFERENCES `Market`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
