import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AdminController } from './admin.controller';
import { AdminAuthController } from './auth/admin-auth.controller';
import { AdminAuthService } from './auth/admin-auth.service';
import { StaffAuthGuard } from './auth/staff-auth.guard';
import { StaffSession } from './entities/staff-session.entity';
import { Staff } from './entities/staff.entity';

// The /admin/* API for the admin back office. Staff sign in here, not through
// /auth, and the app's user middleware is not applied to these routes (see AppModule)
@Module({
  imports: [TypeOrmModule.forFeature([Staff, StaffSession])],
  controllers: [AdminAuthController, AdminController],
  providers: [AdminAuthService, StaffAuthGuard],
})
export class AdminModule {}
