import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { User } from 'src/auth/entities/user.entity';
import { ProductStore } from 'src/product-store/entities/product-store.entity';
import { ServiceStore } from 'src/service-store/entities/service-store.entity';
import { BlockController } from './block.controller';
import { BlockService } from './block.service';
import { UserBlock } from './entities/user-block.entity';

// Global, so chat, orders and the listing pages can check blocks
@Global()
@Module({
  imports: [
    TypeOrmModule.forFeature([UserBlock, User, ProductStore, ServiceStore]),
  ],
  controllers: [BlockController],
  providers: [BlockService],
  exports: [BlockService],
})
export class BlockModule {}
