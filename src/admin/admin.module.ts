import {
  MiddlewareConsumer,
  Module,
  NestModule,
  RequestMethod,
} from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AdminController } from './admin.controller';
import { AdminAuthController } from './auth/admin-auth.controller';
import { AdminAuthService } from './auth/admin-auth.service';
import { StaffAuthGuard } from './auth/staff-auth.guard';
import { StaffSession } from './entities/staff-session.entity';
import { Staff } from './entities/staff.entity';
import { IpAllowlistMiddleware } from './network/ip-allowlist.middleware';

// The /admin/* API for the admin back office. Staff sign in here, not through
// /auth, and the app's user middleware is not applied to these routes (see AppModule)
@Module({
  imports: [TypeOrmModule.forFeature([Staff, StaffSession])],
  controllers: [AdminAuthController, AdminController],
  providers: [AdminAuthService, StaffAuthGuard],
})
export class AdminModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    // Before sign-in too: outside the allowlist, not even the password is tried
    consumer
      .apply(IpAllowlistMiddleware)
      .forRoutes({ path: 'admin/*splat', method: RequestMethod.ALL });
  }
}
