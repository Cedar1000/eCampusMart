import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { User } from 'src/auth/entities/user.entity';
import { SupportConversation } from './entities/support-conversation.entity';
import { SupportReply } from './entities/support-reply.entity';
import { SupportAccountService } from './support-account.service';
import { SupportController } from './support.controller';
import { SupportMessageSubscriber } from './support-message.subscriber';
import { SupportService } from './support.service';

// The official Support account and support conversations (admin issue #5).
// The admin inbox is in src/admin/support
@Module({
  imports: [
    TypeOrmModule.forFeature([User, SupportConversation, SupportReply]),
  ],
  controllers: [SupportController],
  providers: [SupportAccountService, SupportService, SupportMessageSubscriber],
  exports: [SupportAccountService],
})
export class SupportModule {}
