import { Module } from '@nestjs/common';
import { PrismaService } from '../shared/prisma.service';
import { ShopOwnersController } from './shop-owners.controller';
import { ShopOwnersService } from './shop-owners.service';

@Module({
  controllers: [ShopOwnersController],
  providers: [ShopOwnersService, PrismaService],
  exports: [ShopOwnersService],
})
export class ShopOwnersModule {}
