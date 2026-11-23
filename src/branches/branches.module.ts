import { Module } from '@nestjs/common';
import { BranchesService } from './branches.service';
import { BranchesController } from './branches.controller';
import { PrismaService } from '../shared/prisma.service';

@Module({
  providers: [BranchesService, PrismaService],
  controllers: [BranchesController],
  exports: [BranchesService],
})
export class BranchesModule {}
