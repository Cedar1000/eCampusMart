import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { User } from 'src/auth/entities/user.entity';
import { NotificationModule } from 'src/notification/notification.module';
import { DiditClient } from './didit.client';
import { KycCheck } from './entities/kyc-check.entity';
import { KycController } from './kyc.controller';
import { KycService } from './kyc.service';
import { KycVerifiedGuard } from './kyc-verified.guard';

@Module({
  imports: [TypeOrmModule.forFeature([User, KycCheck]), NotificationModule],
  controllers: [KycController],
  providers: [KycService, DiditClient, KycVerifiedGuard],
  exports: [KycService, KycVerifiedGuard],
})
export class KycModule {}
