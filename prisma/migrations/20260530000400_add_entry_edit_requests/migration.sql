CREATE TABLE `EntryEditRequest` (
  `id` INTEGER NOT NULL AUTO_INCREMENT,
  `transactionId` INTEGER NOT NULL,
  `requesterId` INTEGER NOT NULL,
  `reviewerId` INTEGER NULL,
  `reason` VARCHAR(191) NOT NULL,
  `requestedData` JSON NULL,
  `status` ENUM('PENDING', 'APPROVED', 'REJECTED') NOT NULL DEFAULT 'PENDING',
  `reviewNote` VARCHAR(191) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `reviewedAt` DATETIME(3) NULL,

  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `EntryEditRequest`
  ADD CONSTRAINT `EntryEditRequest_transactionId_fkey`
  FOREIGN KEY (`transactionId`) REFERENCES `MoneyTransaction`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `EntryEditRequest`
  ADD CONSTRAINT `EntryEditRequest_requesterId_fkey`
  FOREIGN KEY (`requesterId`) REFERENCES `User`(`id`)
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `EntryEditRequest`
  ADD CONSTRAINT `EntryEditRequest_reviewerId_fkey`
  FOREIGN KEY (`reviewerId`) REFERENCES `User`(`id`)
  ON DELETE SET NULL ON UPDATE CASCADE;
