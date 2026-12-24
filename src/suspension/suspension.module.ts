import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { UserSuspension } from './user-suspension.entity';
import { SuspensionService } from './suspension.service';
import { SuspensionSweep } from './suspension.sweep';

// Global: sign-in, the request middleware and the admin back office all check
// or change suspensions
@Global()
@Module({
  imports: [TypeOrmModule.forFeature([UserSuspension])],
  providers: [SuspensionService, SuspensionSweep],
  exports: [SuspensionService],
})
export class SuspensionModule {}
