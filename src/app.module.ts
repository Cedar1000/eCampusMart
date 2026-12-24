import {
  MiddlewareConsumer,
  Module,
  NestModule,
  RequestMethod,
} from '@nestjs/common';

import { ConfigModule, ConfigService } from '@nestjs/config';

import { BullModule } from '@nestjs/bullmq';
import { ScheduleModule } from '@nestjs/schedule';
import { getRedisOptions } from './redis/redis.config';

import { AppController } from './app.controller';
import { AppService } from './app.service';
import { AuthModule } from './auth/auth.module';

import { ProtectMiddleware } from './auth/middlewares/protect.middleware';
import { SuspensionModule } from './suspension/suspension.module';
import { TypeOrmModule } from '@nestjs/typeorm';
import { User } from './auth/entities/user.entity';
import { DatabaseModule } from './database/database.module';
import { CampusModule } from './campus/campus.module';
import { ProductModule } from './product/product.module';
import { ProductCategoryModule } from './product-category/product-category.module';
import { ProductStoreModule } from './product-store/product-store.module';
import { ProductStoreCategoryModule } from './product-store-category/product-store-category.module';
import { ServiceCategoryModule } from './service-category/service-category.module';
import { ServiceStoreModule } from './service-store/service-store.module';
import { ServiceModule } from './service/service.module';
import { CampusLocationModule } from './campus-location/campus-location.module';
import { HousingModule } from './housing/housing.module';
import { WalletModule } from './wallet/wallet.module';
import { TransactionModule } from './transaction/transaction.module';
import { ProductFavouriteModule } from './product-favourite/product-favourite.module';
import { RedisModule } from './redis/redis.module';
import { ListingCleanupModule } from './common/listing-cleanup/listing-cleanup.module';
import { ServiceFavouriteModule } from './service-favourite/service-favourite.module';
import { ProductViewModule } from './product-view/product-view.module';
import { HousingFavouriteModule } from './housing-favourite/housing-favourite.module';
import { HousingViewModule } from './housing-view/housing-view.module';
import { ServiceViewModule } from './service-view/service-view.module';
import { SubscriptionPlanModule } from './subscription-plan/subscription-plan.module';
import { SubscriptionModule } from './subscription/subscription.module';
import { WebhookModule } from './webhook/webhook.module';
import { UploadModule } from './upload/upload.module';
import { FeesModule } from './fees/fees.module';
import { ChatModule } from './chat/chat.module';
import { OfferModule } from './offer/offer.module';
import { OrderModule } from './order/order.module';
import { NotificationModule } from './notification/notification.module';
import { ReviewModule } from './review/review.module';
import { ReportModule } from './report/report.module';
import { BlockModule } from './block/block.module';
import { HelpModule } from './help/help.module';
import { AppConfigModule } from './app-config/app-config.module';
import { MaintenanceMiddleware } from './app-config/maintenance.middleware';
import { BankAccountModule } from './bank-account/bank-account.module';
import { KycModule } from './kyc/kyc.module';
import { AdminModule } from './admin/admin.module';
import { SupportModule } from './support/support.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ScheduleModule.forRoot(),
    BullModule.forRootAsync({
      // Injecting ConfigService makes sure .env is loaded before reading it
      inject: [ConfigService],
      useFactory: () => ({ connection: getRedisOptions() }),
    }),
    DatabaseModule,
    AuthModule,
    SuspensionModule,
    CampusModule,
    TypeOrmModule.forFeature([User]),
    ProductModule,
    ProductCategoryModule,
    ProductStoreModule,
    ProductStoreCategoryModule,
    ServiceCategoryModule,
    ServiceStoreModule,
    ServiceModule,
    CampusLocationModule,
    HousingModule,
    WalletModule,
    TransactionModule,
    ProductFavouriteModule,
    RedisModule,
    ListingCleanupModule,
    ServiceFavouriteModule,
    ProductViewModule,
    HousingFavouriteModule,
    HousingViewModule,
    ServiceViewModule,
    SubscriptionPlanModule,
    SubscriptionModule,
    WebhookModule,
    UploadModule,
    FeesModule,
    ChatModule,
    OfferModule,
    OrderModule,
    NotificationModule,
    ReviewModule,
    ReportModule,
    BlockModule,
    HelpModule,
    AppConfigModule,
    BankAccountModule,
    KycModule,
    AdminModule,
    SupportModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    // First, so nothing else runs during maintenance (admin issue #27)
    consumer
      .apply(MaintenanceMiddleware)
      .exclude(
        { path: 'app-config', method: RequestMethod.GET },
        { path: 'admin/*splat', method: RequestMethod.ALL },
        // Payments and identity checks still settle
        { path: 'webhook/paystack', method: RequestMethod.POST },
        { path: 'subscription/webhook', method: RequestMethod.POST },
        { path: 'kyc/webhook', method: RequestMethod.POST },
        { path: 'auth/clerk/webhook', method: RequestMethod.POST },
      )
      .forRoutes('*');

    consumer
      .apply(ProtectMiddleware)
      .exclude(
        { path: 'auth/login/email', method: RequestMethod.POST },
        { path: 'auth/login/phone', method: RequestMethod.POST },
        { path: 'auth/signup', method: RequestMethod.POST },
        { path: 'auth/clerk', method: RequestMethod.POST },
        { path: 'auth/clerk/webhook', method: RequestMethod.POST },

        { path: 'auth/check-email', method: RequestMethod.POST },
        { path: 'auth/refresh-token', method: RequestMethod.POST },
        { path: 'auth/verify-otp', method: RequestMethod.POST },
        { path: 'auth/send-otp', method: RequestMethod.POST },
        { path: 'auth/reset-password/:token', method: RequestMethod.PATCH },
        { path: 'auth/create-password/:token', method: RequestMethod.PATCH },
        { path: 'subscription/webhook', method: RequestMethod.POST },
        { path: 'webhook/paystack', method: RequestMethod.POST },
        { path: 'kyc/webhook', method: RequestMethod.POST },
        // Read at launch, before sign-in (admin issue #27)
        { path: 'app-config', method: RequestMethod.GET },
        // Staff tokens, checked by StaffAuthGuard; a user token must not work there
        { path: 'admin/*splat', method: RequestMethod.ALL },
      )
      .forRoutes('*');
  }
}
