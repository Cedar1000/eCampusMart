import { EMAIL_ASSETS } from './assets';
import { SubscriptionAlert } from './components/SubscriptionAlert';

// A renewal charge that failed, from the Figma design "Issue with
// subscription" (ECM file, node 1:24599). Paystack tries the card again a few
// times before it cancels the subscription; SubscriptionCancelledEmail follows
// if every attempt fails
export interface RenewalIssueEmailProps {
  firstName?: string | null;
  storeName: string;
  // e.g. "₦900"
  amount: string;
}

export const RenewalIssueEmail = ({
  firstName,
  storeName,
  amount,
}: RenewalIssueEmailProps) => (
  <SubscriptionAlert
    preview={`We couldn't renew the ${storeName} subscription. We'll try your card again.`}
    hero={EMAIL_ASSETS.renewalIssueHero}
    badge="Action needed"
    heading="Issue with your subscription renewal"
    cards={[
      {
        icon: EMAIL_ASSETS.iconClock,
        title: "We'll try your card again",
        text: `We'll try to charge ${amount} a few more times over the next few days. Make sure your card has enough money and your bank allows the charge. If every attempt fails, the subscription will be cancelled.`,
      },
      {
        icon: EMAIL_ASSETS.iconShop,
        title: 'Your services are paused',
        text: "Customers can't see them for now. They're listed again as soon as a payment goes through.",
      },
    ]}
  >
    Hi {firstName || 'there'}, we couldn't renew your {storeName} subscription
    because your payment of {amount} didn't go through. This can happen if your
    card was declined or your bank blocked the charge.
  </SubscriptionAlert>
);

RenewalIssueEmail.PreviewProps = {
  firstName: null,
  storeName: "Daniel's Plug",
  amount: '₦900',
} satisfies RenewalIssueEmailProps;

export default RenewalIssueEmail;
