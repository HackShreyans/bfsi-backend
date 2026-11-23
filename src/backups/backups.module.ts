import { Module } from '@nestjs/common';
import { PrismaService } from '../shared/prisma.service';
import { BackupsController } from './backups.controller';
import { BackupsService } from './backups.service';

@Module({
  controllers: [BackupsController],
  providers: [BackupsService, PrismaService],
  exports: [BackupsService],
})
export class BackupsModule {}
