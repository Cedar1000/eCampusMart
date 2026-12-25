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
import { AdminKeysCheck } from './auth/admin-keys.check';
import { StaffAuthGuard } from './auth/staff-auth.guard';
import { StaffSession } from './entities/staff-session.entity';
import { Staff } from './entities/staff.entity';
import { IpAllowlistMiddleware } from './network/ip-allowlist.middleware';
import { AdminRefsService } from './admin-refs.service';
import { AdminListingsController } from './listings/admin-listings.controller';
import { AdminListingsService } from './listings/admin-listings.service';
import { AdminListingActionsService } from './listings/admin-listing-actions.service';
import { NotificationModule } from 'src/notification/notification.module';
import { AdminHousingService } from './housing/admin-housing.service';
import { AdminProductsService } from './products/admin-products.service';
import { AdminServicesService } from './services/admin-services.service';
import { AdminOrdersController } from './orders/admin-orders.controller';
import { AdminOrdersService } from './orders/admin-orders.service';
import { AdminSearchController } from './search/admin-search.controller';
import { AdminSearchService } from './search/admin-search.service';
import { AdminStoresController } from './stores/admin-stores.controller';
import { AdminStoresService } from './stores/admin-stores.service';
import { AdminStoreActionsService } from './stores/admin-store-actions.service';
import { AdminSubscriptionPlansController } from './subscription-plans/admin-subscription-plans.controller';
import { AdminSubscriptionPlansService } from './subscription-plans/admin-subscription-plans.service';
import { AdminTransactionsController } from './transactions/admin-transactions.controller';
import { AdminTransactionsService } from './transactions/admin-transactions.service';
import { AdminPayoutsService } from './transactions/admin-payouts.service';
import { PayoutAttempt } from 'src/wallet/entities/payout-attempt.entity';
import { AdminUsersController } from './users/admin-users.controller';
import { AdminUsersService } from './users/admin-users.service';
import { AdminUserActionsService } from './users/admin-user-actions.service';
import { PushToken } from 'src/notification/entities/push-token.entity';
import { User } from 'src/auth/entities/user.entity';
import { Campus } from 'src/campus/entities/campus.entity';
import { Housing } from 'src/housing/entities/housing.entity';
import { HousingModule } from 'src/housing/housing.module';
import { Order } from 'src/order/entities/order.entity';
import { Product } from 'src/product/entities/product.entity';
import { ProductModule } from 'src/product/product.module';
import { ProductStore } from 'src/product-store/entities/product-store.entity';
import { ProductStoreModule } from 'src/product-store/product-store.module';
import { Service } from 'src/service/entities/service.entity';
import { ServiceModule } from 'src/service/service.module';
import { ServiceStore } from 'src/service-store/entities/service-store.entity';
import { ServiceStoreModule } from 'src/service-store/service-store.module';
import { SubscriptionPlan } from 'src/subscription-plan/entities/subscription-plan.entity';
import { Subscription } from 'src/subscription/entities/subscription.entity';
import { TransactionModule } from 'src/transaction/transaction.module';
import { Wallet } from 'src/wallet/entities/wallet.entity';
import { ChatModule } from 'src/chat/chat.module';
import { Message } from 'src/chat/entities/message.entity';
import { SupportConversation } from 'src/support/entities/support-conversation.entity';
import { SupportReply } from 'src/support/entities/support-reply.entity';
import { SupportModule } from 'src/support/support.module';
import { AdminCannedRepliesService } from './support/admin-canned-replies.service';
import { AdminSupportController } from './support/admin-support.controller';
import { AdminSupportService } from './support/admin-support.service';
import { CannedReply } from './support/canned-reply.entity';
import { AdminAuditLog } from './audit/admin-audit-log.entity';
import { AdminAuditController } from './audit/admin-audit.controller';
import { AdminAuditService } from './audit/admin-audit.service';
import { AdminKycController } from './kyc/admin-kyc.controller';
import { AdminKycService } from './kyc/admin-kyc.service';
import { AdminCampusesController } from './campuses/admin-campuses.controller';
import { AdminCampusesService } from './campuses/admin-campuses.service';
import { AdminCategoriesController } from './categories/admin-categories.controller';
import { AdminCategoriesService } from './categories/admin-categories.service';
import { AdminDashboardController } from './dashboard/admin-dashboard.controller';
import { AdminDashboardService } from './dashboard/admin-dashboard.service';
import { BankAccount } from 'src/bank-account/entities/bank-account.entity';
import { CampusLocation } from 'src/campus-location/entities/campus-location.entity';
import { KycCheck } from 'src/kyc/entities/kyc-check.entity';
import { OrderRating } from 'src/order/entities/order-rating.entity';
import { ProductCategory } from 'src/product-category/entities/product-category.entity';
import { Review } from 'src/review/entities/review.entity';
import { ServiceCategory } from 'src/service-category/entities/service-category.entity';
import { Transaction } from 'src/transaction/entities/transaction.entity';
import { AdminStaffController } from './staff/admin-staff.controller';
import { AdminStaffService } from './staff/admin-staff.service';
import { AdminWalletAdjustmentsController } from './wallet-adjustments/admin-wallet-adjustments.controller';
import { AdminWalletAdjustmentsService } from './wallet-adjustments/admin-wallet-adjustments.service';
import { WalletAdjustment } from './wallet-adjustments/wallet-adjustment.entity';
import { Report } from 'src/report/entities/report.entity';
import { AdminReportsController } from './reports/admin-reports.controller';
import { AdminReportsService } from './reports/admin-reports.service';
import { AdminReviewsController } from './reviews/admin-reviews.controller';
import { AdminReviewsService } from './reviews/admin-reviews.service';
import { AdminFlagsController } from './flags/admin-flags.controller';
import { AdminFlagsService } from './flags/admin-flags.service';
import { Flag } from './flags/flag.entity';
import { FlagsSweep } from './flags/flags.sweep';
import { AdminConfigService } from './config/admin-config.service';
import { AdminFeesController } from './config/admin-fees.controller';
import { AdminAppConfigController } from './config/admin-app-config.controller';
import { AdminAppConfigService } from './config/admin-app-config.service';
import { AdminAnalyticsController } from './analytics/admin-analytics.controller';
import { AdminAnalyticsService } from './analytics/admin-analytics.service';
import { AdminExportsService } from './analytics/admin-exports.service';
import { AdminBroadcastsController } from './broadcasts/admin-broadcasts.controller';
import { AdminBroadcastsService } from './broadcasts/admin-broadcasts.service';
import { Broadcast } from './broadcasts/broadcast.entity';
import { BroadcastsSweep } from './broadcasts/broadcasts.sweep';
import { AdminHelpArticlesController } from './help/admin-help-articles.controller';
import { AdminHelpArticlesService } from './help/admin-help-articles.service';
import { HelpArticle } from 'src/help/entities/help-article.entity';
import { HelpArticleView } from 'src/help/entities/help-article-view.entity';
import { UserWarning } from './users/user-warning.entity';

// The /admin/* API for the admin back office. Staff sign in here, not through
// /auth, and the app's user middleware is not applied to these routes (see AppModule)
//
// The resource lists (users, stores, listings, orders, transactions) and search
// reuse the app's own services where they aren't limited to the caller, and
// turn rows into the contract's summaries
@Module({
  imports: [
    TypeOrmModule.forFeature([
      Staff,
      StaffSession,
      User,
      Campus,
      Order,
      Product,
      Service,
      Housing,
      ProductStore,
      ServiceStore,
      Subscription,
      SubscriptionPlan,
      Wallet,
      Message,
      SupportConversation,
      SupportReply,
      CannedReply,
      AdminAuditLog,
      BankAccount,
      CampusLocation,
      KycCheck,
      OrderRating,
      ProductCategory,
      Review,
      ServiceCategory,
      Transaction,
      PushToken,
      PayoutAttempt,
      WalletAdjustment,
      Report,
      UserWarning,
      Flag,
      Broadcast,
      HelpArticle,
      HelpArticleView,
    ]),
    ProductModule,
    ServiceModule,
    HousingModule,
    ProductStoreModule,
    ServiceStoreModule,
    TransactionModule,
    ChatModule,
    SupportModule,
    NotificationModule,
  ],
  controllers: [
    AdminAuthController,
    AdminController,
    AdminSearchController,
    AdminUsersController,
    AdminStoresController,
    AdminSubscriptionPlansController,
    AdminListingsController,
    AdminOrdersController,
    AdminTransactionsController,
    AdminWalletAdjustmentsController,
    AdminReportsController,
    AdminReviewsController,
    AdminFlagsController,
    AdminFeesController,
    AdminAppConfigController,
    AdminAnalyticsController,
    AdminBroadcastsController,
    AdminHelpArticlesController,
    AdminSupportController,
    AdminAuditController,
    AdminStaffController,
    AdminKycController,
    AdminCampusesController,
    AdminCategoriesController,
    AdminDashboardController,
  ],
  providers: [
    AdminAuthService,
    AdminKeysCheck,
    StaffAuthGuard,
    AdminRefsService,
    AdminSearchService,
    AdminUsersService,
    AdminUserActionsService,
    AdminStoresService,
    AdminStoreActionsService,
    AdminSubscriptionPlansService,
    AdminProductsService,
    AdminServicesService,
    AdminHousingService,
    AdminListingsService,
    AdminListingActionsService,
    AdminOrdersService,
    AdminTransactionsService,
    AdminPayoutsService,
    AdminWalletAdjustmentsService,
    AdminReportsService,
    AdminReviewsService,
    AdminFlagsService,
    FlagsSweep,
    AdminConfigService,
    AdminAppConfigService,
    AdminAnalyticsService,
    AdminExportsService,
    AdminBroadcastsService,
    BroadcastsSweep,
    AdminHelpArticlesService,
    AdminSupportService,
    AdminCannedRepliesService,
    AdminAuditService,
    AdminStaffService,
    AdminKycService,
    AdminCampusesService,
    AdminCategoriesService,
    AdminDashboardService,
  ],
})
export class AdminModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    // Before sign-in too: outside the allowlist, not even the password is tried
    consumer
      .apply(IpAllowlistMiddleware)
      .forRoutes({ path: 'admin/*splat', method: RequestMethod.ALL });
  }
}
