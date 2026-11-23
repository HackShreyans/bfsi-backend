ALTER TABLE `LoanAccount` ADD COLUMN `totalReceivable` DECIMAL(12, 2) NOT NULL DEFAULT 0;
UPDATE `LoanAccount` SET `totalReceivable` = `principalAmount` WHERE `totalReceivable` = 0;
