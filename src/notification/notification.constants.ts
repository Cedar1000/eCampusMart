export const PUSH_QUE = 'push-que';

export const PUSH_RECEIPTS_JOB = 'push-receipts';

// Expo has receipts ready within about 15 minutes of sending
export const PUSH_RECEIPTS_JOB_OPTIONS = {
  delay: 15 * 60 * 1000,
  attempts: 3,
  backoff: { type: 'exponential', delay: 60_000 },
  removeOnComplete: 1000,
  removeOnFail: 5000,
};

// What the app reads from a push's `data` to open the right screen
export type PushData =
  | {
      type: 'chat-message';
      conversationId: string;
      receiverId: string;
      messageId: string;
      // Only on data-only pushes (see drawsChatPushes): the message trimmed to
      // 150 characters, or "Made an offer: ₦5,000", which is otherwise the body
      text?: string;
      // As on the new-message event: a store's photo is its logo
      sender: {
        id: string;
        type: string;
        name: string;
        photo: string | null;
      } | null;
    }
  | {
      type: 'order-updated';
      orderId: string;
      action:
        | 'placed'
        | 'accepted'
        | 'declined'
        | 'cancelled'
        | 'completed'
        | 'expired';
      // Only for a cancellation: who cancelled (a user id, or the store's id)
      cancelledBy?: string | null;
      cancelledByRole?: 'buyer' | 'seller' | null;
    }
  | {
      type: 'offer-updated';
      offerId: string;
      status: string;
      conversationId: string | null;
    }
  | { type: 'wallet-funded'; reference: string; amount: number }
  | {
      type: 'wallet-withdrawal-success';
      reference: string;
      amount: number;
    }
  // The payout didn't reach the bank (or the bank returned it, reversed: true);
  // the money is back in the wallet
  | {
      type: 'wallet-withdrawal-failed';
      reference: string;
      amount: number;
      reversed: boolean;
    }
  // Money another user sent to this user's wallet
  | {
      type: 'transfer-received';
      reference: string;
      amount: number;
      senderId: string;
      senderName: string;
    }
  | { type: 'subscription-updated'; storeId: string; status: string }
  // A NIN check that was in review was settled
  | {
      type: 'kyc-updated';
      status: 'verified' | 'declined' | 'in_review' | 'unverified';
    }
  | { type: 'free-plan-ending'; storeId: string; stage: '3d' | '1d' | 'ended' }
  // orderId is null for a service store review
  | { type: 'review-received'; orderId: string | null; stars: number }
  | {
      // Staff hid, unhid or removed one of the user's listings
      type: 'listing-moderated';
      kind: 'product' | 'service' | 'housing';
      listingId: string;
      action: 'hidden' | 'unhidden' | 'removed';
      reason: string | null;
    }
  // eCampusMart staff added money to or took money from the wallet. The
  // staff's reason isn't sent; the transaction is in the wallet history
  | {
      type: 'wallet-adjusted';
      reference: string;
      amount: number;
      direction: 'credit' | 'debit';
    }
  // A report the user made was decided. Never says what was done
  | { type: 'report-reviewed'; reportId: string }
  // Staff warned the user after a report about something of theirs
  | {
      type: 'account-warned';
      reportId: string;
      about: 'listing' | 'message' | 'review' | 'account';
    }
  // A message from eCampusMart to everyone or some campuses
  | { type: 'broadcast'; broadcastId: string };

export interface PushMessage {
  title: string;
  body: string;
  data: PushData;
  // A picture shown on the notification, e.g. the sender's photo. Left off
  // when there is none
  image?: string | null;
}
