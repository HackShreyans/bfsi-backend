import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { createClient } from 'redis';

@Injectable()
export class RedisService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);
  private readonly redisUrl = process.env.REDIS_URL || 'redis://localhost:6379';
  client = createClient({ url: this.redisUrl });

  async onModuleInit() {
    try {
      await this.client.connect();
      this.logger.log(`Connected to Redis at ${this.redisUrl}`);
    } catch (error) {
      this.logger.error(`Unable to connect to Redis at ${this.redisUrl}. Start local Redis on port 6379 or update REDIS_URL in .env.dev.`);
      throw error;
    }
  }

  async onModuleDestroy() {
    if (this.client.isOpen) {
      await this.client.disconnect();
    }
  }

  async get(key: string) {
    return this.client.get(key);
  }

  async set(key: string, value: string, ttlSeconds?: number) {
    if (ttlSeconds) {
      await this.client.set(key, value, { EX: ttlSeconds });
    } else {
      await this.client.set(key, value);
    }
  }
}
