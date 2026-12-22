import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { IsOptional, IsUUID, Matches, MaxLength } from 'class-validator';
import { ArrayContains, DataSource, EntityManager } from 'typeorm';
import {
  Conversation,
  ConversationType,
} from 'src/chat/entities/conversation.entity';
import { MessageIndentity } from 'src/chat/entities/message.entity';
import { Order } from 'src/order/entities/order.entity';
import { Transaction } from 'src/transaction/entities/transaction.entity';
import { Wallet } from 'src/wallet/entities/wallet.entity';
import { SupportConversation } from './entities/support-conversation.entity';
import {
  SUPPORT_FIRST_NAME,
  SUPPORT_LAST_NAME,
  SupportAccountService,
} from './support-account.service';
import { ensureSupportConversation } from './support-message.subscriber';

export class OpenSupportDto {
  // The order the user opened support from; they must be its buyer or seller
  @IsOptional()
  @IsUUID()
  orderId?: string;

  // A transaction in the user's own wallet
  @IsOptional()
  @IsUUID()
  transactionId?: string;

  // Where in the app, e.g. "failed-transaction" or "profile"
  @IsOptional()
  @MaxLength(50)
  @Matches(/^[a-z0-9-]+$/, {
    message: 'screen must be lowercase letters, numbers and dashes',
  })
  screen?: string;
}

export const SUPPORT_NAME = `${SUPPORT_FIRST_NAME} ${SUPPORT_LAST_NAME}`;

@Injectable()
export class SupportService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly account: SupportAccountService,
  ) {}

  // Opens the user's chat with Support, or returns the one they have. With an
  // order, transaction or screen, staff see where it was opened from. The app
  // then sends messages as usual, with receiverId set to support.id
  async open(userId: string, dto: OpenSupportDto) {
    const supportId = await this.account.id();

    await Promise.all([
      dto.orderId ? this.assertOwnOrder(userId, dto.orderId) : null,
      dto.transactionId
        ? this.assertOwnTransaction(userId, dto.transactionId)
        : null,
    ]);

    const support = await this.dataSource.transaction(async (manager) => {
      // One chat per user: two taps at once mustn't open two
      await manager.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        `support:${userId}`,
      ]);

      const conversation = await this.findOrCreateConversation(
        manager,
        userId,
        supportId,
      );
      const row = await ensureSupportConversation(
        manager,
        conversation.id,
        userId,
        MessageIndentity.USER,
      );

      const context =
        dto.orderId || dto.transactionId || dto.screen
          ? {
              orderId: dto.orderId ?? null,
              transactionId: dto.transactionId ?? null,
              screen: dto.screen ?? null,
            }
          : null;
      if (row && context) {
        await manager.update(SupportConversation, row.id, context);
        return { ...row, ...context };
      }
      return row;
    });

    if (!support) throw new NotFoundException('Could not open support chat');

    return {
      status: 'success',
      message: 'Support chat open',
      data: {
        conversationId: support.conversationId,
        // Send messages to this id
        support: { id: supportId, name: SUPPORT_NAME, photo: null },
        status: support.status,
      },
    };
  }

  private async findOrCreateConversation(
    manager: EntityManager,
    userId: string,
    supportId: string,
  ) {
    const existing = await manager.findOne(Conversation, {
      where: {
        type: ConversationType.PRIVATE,
        participants: ArrayContains([userId, supportId]),
      },
    });
    return (
      existing ??
      manager.save(
        manager.create(Conversation, {
          participants: [userId, supportId],
          createdBy: userId,
        }),
      )
    );
  }

  private async assertOwnOrder(userId: string, orderId: string) {
    const order = await this.dataSource.manager.findOne(Order, {
      where: { id: orderId },
      select: ['id', 'buyerId', 'sellerId'],
    });
    if (!order) throw new NotFoundException('Order not found');
    if (order.buyerId !== userId && order.sellerId !== userId) {
      throw new ForbiddenException('This order is not yours');
    }
  }

  private async assertOwnTransaction(userId: string, transactionId: string) {
    const transaction = await this.dataSource.manager.findOne(Transaction, {
      where: { id: transactionId },
      select: ['id', 'walletId'],
    });
    if (!transaction) throw new NotFoundException('Transaction not found');

    const ownWallet = await this.dataSource.manager.exists(Wallet, {
      where: { id: transaction.walletId, userId },
    });
    if (!ownWallet) {
      throw new ForbiddenException('This transaction is not yours');
    }
  }
}
