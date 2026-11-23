import { existsSync } from 'fs';
import { resolve } from 'path';
import { config } from 'dotenv';

export function getEnvFilePath() {
  return `.env.${process.env.NODE_ENV || 'dev'}`;
}

export function loadEnv() {
  const envFile = getEnvFilePath();
  const envPath = resolve(process.cwd(), envFile);

  if (existsSync(envPath)) {
    config({ path: envPath });
  }

  config();
}
