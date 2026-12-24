import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { User } from 'src/auth/entities/user.entity';
import { Conversation } from 'src/chat/entities/conversation.entity';
import { Message } from 'src/chat/entities/message.entity';
import { Housing } from 'src/housing/entities/housing.entity';
import { Product } from 'src/product/entities/product.entity';
import { ProductStore } from 'src/product-store/entities/product-store.entity';
import { Review } from 'src/review/entities/review.entity';
import { Service } from 'src/service/entities/service.entity';
import { ServiceStore } from 'src/service-store/entities/service-store.entity';
import { Report } from './entities/report.entity';
import { ReportController } from './report.controller';
import { ReportService } from './report.service';

// Reports from the app (admin issue #18); moderators work them in the admin
// back office's reports queue
@Module({
  imports: [
    TypeOrmModule.forFeature([
      Report,
      User,
      ProductStore,
      ServiceStore,
      Product,
      Service,
      Housing,
      Message,
      Conversation,
      Review,
    ]),
  ],
  controllers: [ReportController],
  providers: [ReportService],
})
export class ReportModule {}
