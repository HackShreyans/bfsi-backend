-- CreateIndex
CREATE INDEX `ShopOwner_marketId_routeOrder_idx` ON `ShopOwner`(`marketId`, `routeOrder`);

-- CreateIndex
CREATE INDEX `ShopOwner_managerId_routeOrder_idx` ON `ShopOwner`(`managerId`, `routeOrder`);

-- CreateIndex
CREATE INDEX `MoneyTransaction_managerId_entryDate_idx` ON `MoneyTransaction`(`managerId`, `entryDate`);

-- CreateIndex
CREATE INDEX `MoneyTransaction_agentId_entryDate_idx` ON `MoneyTransaction`(`agentId`, `entryDate`);

-- CreateIndex
CREATE INDEX `MoneyTransaction_marketId_entryDate_idx` ON `MoneyTransaction`(`marketId`, `entryDate`);

-- CreateIndex
CREATE INDEX `MoneyTransaction_loanAccountId_type_status_isGap_idx` ON `MoneyTransaction`(`loanAccountId`, `type`, `status`, `isGap`);

-- CreateIndex
CREATE INDEX `DayClose_closeDate_status_idx` ON `DayClose`(`closeDate`, `status`);

-- CreateIndex
CREATE INDEX `AuditLog_createdAt_idx` ON `AuditLog`(`createdAt`);

-- CreateIndex
CREATE INDEX `Notification_userId_createdAt_idx` ON `Notification`(`userId`, `createdAt`);

-- CreateIndex
CREATE INDEX `EntryEditRequest_status_createdAt_idx` ON `EntryEditRequest`(`status`, `createdAt`);

