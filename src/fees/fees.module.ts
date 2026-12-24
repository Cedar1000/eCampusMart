import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { FeeSettings } from './entities/fee-settings.entity';
import { FeesController } from './fees.controller';
import { FeesService } from './fees.service';

// Global, so listing creation and the upload-balance guards read the current
// fees
@Global()
@Module({
  imports: [TypeOrmModule.forFeature([FeeSettings])],
  controllers: [FeesController],
  providers: [FeesService],
  exports: [FeesService],
})
export class FeesModule {}
