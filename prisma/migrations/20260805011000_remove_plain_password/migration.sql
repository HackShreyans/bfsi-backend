-- Passwords must never be recoverable. Authentication retains only bcrypt hashes.
UPDATE `BackupSnapshot`
SET `payload` = REGEXP_REPLACE(
  CAST(`payload` AS CHAR),
  '"plainPassword"[[:space:]]*:[[:space:]]*"[^"]*"',
  '"passwordRemoved":true'
)
WHERE CAST(`payload` AS CHAR) LIKE '%"plainPassword"%';

ALTER TABLE `User` DROP COLUMN `plainPassword`;
