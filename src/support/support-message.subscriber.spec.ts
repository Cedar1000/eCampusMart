import { MessageIndentity } from 'src/chat/entities/message.entity';
import {
  SupportConversation,
  SupportStatus,
} from './entities/support-conversation.entity';
import { SupportMessageSubscriber } from './support-message.subscriber';
import type { SupportAccountService } from './support-account.service';

const SUPPORT = '00000000-0000-4000-8000-000000000001';
const USER = '00000000-0000-4000-8000-000000000002';
const STORE = '00000000-0000-4000-8000-000000000003';
const OWNER = '00000000-0000-4000-8000-000000000004';
const CONVERSATION = '00000000-0000-4000-8000-000000000010';

const makeManager = (existing: Partial<SupportConversation> | null) => {
  let row = existing ? { id: 'support-row', ...existing } : null;
  const insertValues = jest.fn();
  const manager = {
    findOne: jest.fn((entity: { name: string }) => {
      if (entity.name === 'SupportConversation') return Promise.resolve(row);
      if (entity.name === 'ProductStore') {
        return Promise.resolve({ id: STORE, userId: OWNER });
      }
      return Promise.resolve(null);
    }),
    findOneOrFail: jest.fn(() => Promise.resolve(row)),
    update: jest.fn(),
    createQueryBuilder: () => {
      const builder = {
        insert: () => builder,
        into: () => builder,
        values: (values: Partial<SupportConversation>) => {
          insertValues(values);
          row = {
            id: 'support-row',
            status: SupportStatus.OPEN,
            firstReplyAt: null,
            ...values,
          };
          return builder;
        },
        orIgnore: () => builder,
        execute: () => Promise.resolve(undefined),
      };
      return builder;
    },
  };
  return { manager, insertValues };
};

const subscriber = () =>
  new SupportMessageSubscriber(
    { subscribers: [] } as never,
    { id: () => Promise.resolve(SUPPORT) } as unknown as SupportAccountService,
  );

const message = (from: string, to: string, extra = {}) => ({
  conversationId: CONVERSATION,
  senderId: from,
  receiverId: to,
  senderType: MessageIndentity.USER,
  receiverType: MessageIndentity.USER,
  createdAt: new Date('2026-12-22T10:00:00Z'),
  ...extra,
});

describe('SupportMessageSubscriber', () => {
  it('ignores chats without the Support account', async () => {
    const { manager } = makeManager(null);
    await subscriber().afterInsert({
      entity: message(USER, OWNER),
      manager,
    } as never);
    expect(manager.findOne).not.toHaveBeenCalled();
    expect(manager.update).not.toHaveBeenCalled();
  });

  it('makes a support conversation on the first message to Support', async () => {
    const { manager, insertValues } = makeManager(null);
    await subscriber().afterInsert({
      entity: message(USER, SUPPORT),
      manager,
    } as never);
    expect(insertValues).toHaveBeenCalledWith(
      expect.objectContaining({
        conversationId: CONVERSATION,
        participantId: USER,
        userId: USER,
      }),
    );
  });

  it("files a store's chat under the store's owner", async () => {
    const { manager, insertValues } = makeManager(null);
    await subscriber().afterInsert({
      entity: message(STORE, SUPPORT, {
        senderType: MessageIndentity.PRODUCT_STORE,
      }),
      manager,
    } as never);
    expect(insertValues).toHaveBeenCalledWith(
      expect.objectContaining({ participantId: STORE, userId: OWNER }),
    );
  });

  it.each([SupportStatus.RESOLVED, SupportStatus.WAITING_ON_USER])(
    'reopens a %s conversation when the user writes',
    async (status) => {
      const { manager } = makeManager({
        conversationId: CONVERSATION,
        status,
        resolvedAt: new Date(),
      });
      await subscriber().afterInsert({
        entity: message(USER, SUPPORT),
        manager,
      } as never);
      expect(manager.update).toHaveBeenCalledWith(
        SupportConversation,
        'support-row',
        expect.objectContaining({
          status: SupportStatus.OPEN,
          resolvedAt: null,
        }),
      );
    },
  );

  it('sets firstReplyAt on the first reply only', async () => {
    const first = makeManager({
      conversationId: CONVERSATION,
      status: SupportStatus.OPEN,
      firstReplyAt: null,
    });
    await subscriber().afterInsert({
      entity: message(SUPPORT, USER),
      manager: first.manager,
    } as never);
    expect(first.manager.update).toHaveBeenCalledWith(
      SupportConversation,
      'support-row',
      expect.objectContaining({
        firstReplyAt: new Date('2026-12-22T10:00:00Z'),
      }),
    );

    const earlier = new Date('2026-12-20T09:00:00Z');
    const later = makeManager({
      conversationId: CONVERSATION,
      status: SupportStatus.WAITING_ON_USER,
      firstReplyAt: earlier,
    });
    await subscriber().afterInsert({
      entity: message(SUPPORT, USER),
      manager: later.manager,
    } as never);
    expect(later.manager.update).toHaveBeenCalledWith(
      SupportConversation,
      'support-row',
      expect.objectContaining({ firstReplyAt: earlier }),
    );
    // A reply doesn't change the status here; the admin reply does
    expect(later.manager.update).not.toHaveBeenCalledWith(
      SupportConversation,
      'support-row',
      expect.objectContaining({ status: expect.anything() as unknown }),
    );
  });
});
