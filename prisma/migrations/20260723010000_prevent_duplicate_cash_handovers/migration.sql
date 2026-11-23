DELETE older
FROM `AgentCashHandover` AS older
JOIN `AgentCashHandover` AS better
  ON older.`agentId` = better.`agentId`
  AND older.`handoverDate` = better.`handoverDate`
  AND (
    CASE older.`status`
      WHEN 'VERIFIED' THEN 3
      WHEN 'SUBMITTED' THEN 2
      ELSE 1
    END
    <
    CASE better.`status`
      WHEN 'VERIFIED' THEN 3
      WHEN 'SUBMITTED' THEN 2
      ELSE 1
    END
    OR (
      older.`status` = better.`status`
      AND ABS(older.`difference`) > ABS(better.`difference`)
    )
    OR (
      older.`status` = better.`status`
      AND ABS(older.`difference`) = ABS(better.`difference`)
      AND older.`id` < better.`id`
    )
  );

ALTER TABLE `AgentCashHandover`
ADD CONSTRAINT `AgentCashHandover_agentId_handoverDate_key`
UNIQUE (`agentId`, `handoverDate`);
