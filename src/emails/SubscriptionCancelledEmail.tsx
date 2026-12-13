import { EMAIL_ASSETS } from './assets';
import { SubscriptionAlert } from './components/SubscriptionAlert';
import { brand } from './theme';

// Paystack gave up on a renewal after its retries failed and cancelled the
// subscription. Same layout as RenewalIssueEmail, which went out at the first
// failed attempt
export interface SubscriptionCancelledEmailProps {
  firstName?: string | null;
  storeName: string;
  // e.g. "₦900"
  amount: string;
}

export const SubscriptionCancelledEmail = ({
  firstName,
  storeName,
  amount,
}: SubscriptionCancelledEmailProps) => (
  <SubscriptionAlert
    preview={`The ${storeName} subscription was cancelled after the renewal payments failed.`}
    hero={EMAIL_ASSETS.subscriptionCancelledHero}
    badge="Subscription cancelled"
    heading="Your subscription has been cancelled"
    cards={[
      {
        icon: EMAIL_ASSETS.iconShop,
        title: 'Your services are no longer listed',
        text: `Your store and services are still saved, but customers can't see them. To list them again, choose a plan in the ${brand.name} app with a card that works.`,
      },
    ]}
  >
    Hi {firstName || 'there'}, we tried a few times to charge {amount} to renew
    your {storeName} subscription, but none of the payments went through, so the
    subscription has been cancelled. You won't be charged again.
  </SubscriptionAlert>
);

SubscriptionCancelledEmail.PreviewProps = {
  firstName: null,
  storeName: "Daniel's Plug",
  amount: '₦900',
} satisfies SubscriptionCancelledEmailProps;

export default SubscriptionCancelledEmail;
