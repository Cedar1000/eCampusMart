import { Module } from '@nestjs/common';
import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';
import { ClerkService } from './clerk.service';
import { TypeOrmModule } from '@nestjs/typeorm';

import { User } from './entities/user.entity';
import { Campus } from 'src/campus/entities/campus.entity';
import { DuplicateEmailGuard } from './guards/duplicate-email.guard';
import { ValidCampusGuard } from './guards/valid-campus.guard';
import { UniquePhoneNumberGuard } from './guards/unique-phone-number.guard';
import { UnverifiedAccountsSweep } from './unverified-accounts.sweep';
import { LowercaseEmailsFix } from './lowercase-emails.fix';
import { WalletModule } from 'src/wallet/wallet.module';
import { ProductStoreModule } from 'src/product-store/product-store.module';
import { ServiceStoreModule } from 'src/service-store/service-store.module';
import { Product } from 'src/product/entities/product.entity';
import { ProductStore } from 'src/product-store/entities/product-store.entity';
import { Service } from 'src/service/entities/service.entity';
import { ServiceStore } from 'src/service-store/entities/service-store.entity';
import { Housing } from 'src/housing/entities/housing.entity';
import { TransactionPinStatusInterceptor } from './interceptors/transaction-pin-status.interceptor';
import { PushToken } from 'src/notification/entities/push-token.entity';
import { ChatModule } from 'src/chat/chat.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      User,
      Campus,
      Product,
      ProductStore,
      Service,
      ServiceStore,
      Housing,
      PushToken,
    ]),
    WalletModule,
    ProductStoreModule,
    ServiceStoreModule,
    ChatModule,
  ],
  controllers: [AuthController],
  providers: [
    AuthService,
    ClerkService,
    DuplicateEmailGuard,
    ValidCampusGuard,
    UniquePhoneNumberGuard,
    UnverifiedAccountsSweep,
    LowercaseEmailsFix,
    TransactionPinStatusInterceptor,
  ],
})
export class AuthModule {}
