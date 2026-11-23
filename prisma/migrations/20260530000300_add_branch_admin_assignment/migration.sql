ALTER TABLE `Branch` ADD COLUMN `adminId` INTEGER NULL;

CREATE INDEX `Branch_adminId_idx` ON `Branch`(`adminId`);

ALTER TABLE `Branch`
  ADD CONSTRAINT `Branch_adminId_fkey`
  FOREIGN KEY (`adminId`) REFERENCES `User`(`id`)
  ON DELETE SET NULL ON UPDATE CASCADE;
