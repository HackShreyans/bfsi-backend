-- Audit details can exceed 191 characters (e.g. role permission lists).
ALTER TABLE `AuditLog` MODIFY `detail` TEXT NULL;
