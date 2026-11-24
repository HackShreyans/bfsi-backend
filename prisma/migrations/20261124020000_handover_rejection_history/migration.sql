-- AlterTable
ALTER TABLE `AgentCashHandover` ADD COLUMN `lastRejectionNote` VARCHAR(191) NULL,
    ADD COLUMN `rejectionCount` INTEGER NOT NULL DEFAULT 0;


-- Existing rejected handovers count as one rejection.
UPDATE `AgentCashHandover` SET `rejectionCount` = 1 WHERE `status` = 'REJECTED';
