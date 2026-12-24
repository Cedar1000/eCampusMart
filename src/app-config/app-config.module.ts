import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AppConfigController } from './app-config.controller';
import { AppConfigService } from './app-config.service';
import { AppConfig } from './entities/app-config.entity';
import { MaintenanceMiddleware } from './maintenance.middleware';

// Global, so the admin back office can change the switches and the
// maintenance check can read them
@Global()
@Module({
  imports: [TypeOrmModule.forFeature([AppConfig])],
  controllers: [AppConfigController],
  providers: [AppConfigService, MaintenanceMiddleware],
  exports: [AppConfigService, MaintenanceMiddleware],
})
export class AppConfigModule {}
