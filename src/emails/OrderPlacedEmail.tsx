import { EMAIL_ASSETS } from './assets';
import {
  HelpBox,
  InfoList,
  InfoRow,
  OrderButton,
  OrderCode,
  OrderHeading,
  OrderIntro,
  OrderShell,
  ProductCard,
  StatusBadge,
  type OrderedProduct,
} from './components/OrderParts';

// The buyer's confirmation of a new order, from the Figma design "Order
// Placed" (ECM file, node 1:24624)

export interface OrderPlacedEmailProps {
  firstName?: string | null;
  product: OrderedProduct;
  quantity: number;
  // Kobo, what the order costs in all (an accepted offer's price, or the
  // product price × quantity)
  amount: number;
  // Opens the order in the app
  orderUrl: string;
  // e.g. "ORD-AB12-CD"; orders from before order codes have none
  orderCode?: string | null;
  // How long the buyer has to collect once the seller accepts, e.g. "3 days"
  collectWithin?: string | null;
}

export const OrderPlacedEmail = ({
  firstName,
  product,
  quantity,
  amount,
  orderUrl,
  orderCode,
  collectWithin,
}: OrderPlacedEmailProps) => {
  const item = `${quantity > 1 ? `${quantity} × ` : ''}${product.name}`;

  return (
    <OrderShell
      preview={`We've received your order for ${item}`}
      hero={EMAIL_ASSETS.orderPlacedHero}
    >
      <StatusBadge tone="green">Order placed</StatusBadge>
      <OrderHeading>Order placed</OrderHeading>
      <OrderIntro>
        Hi {firstName || 'there'}, we've received your order
        {orderCode ? (
          <>
            {' '}
            <OrderCode code={orderCode} />
          </>
        ) : null}
        . We'll send you an update as soon as the seller confirms it.
      </OrderIntro>

      <ProductCard product={product} quantity={quantity} amount={amount} />
      <OrderButton href={orderUrl}>View order</OrderButton>

      <InfoList>
        <InfoRow
          icon={EMAIL_ASSETS.iconLocation}
          title="Meet in an open place"
          text="Meet the seller somewhere public and busy, like the campus gate, library or cafeteria."
        />
        <InfoRow
          icon={EMAIL_ASSETS.iconBag}
          title="Collect before the order expires"
          text={
            collectWithin
              ? `Once the seller accepts, you have ${collectWithin} to collect. Orders not collected in time expire automatically.`
              : 'Once the seller accepts, collect it within their delivery time. Orders not collected in time expire automatically.'
          }
          warm
          divider
        />
        <InfoRow
          icon={EMAIL_ASSETS.iconStar}
          title="Leave the seller a review"
          text="After pickup, rate your experience to help other students buy with confidence."
        />
      </InfoList>

      <HelpBox />
    </OrderShell>
  );
};

OrderPlacedEmail.PreviewProps = {
  firstName: null,
  product: { name: 'Oraimo 20W fast charger', image: null },
  quantity: 1,
  amount: 750000,
  orderUrl: 'https://ecampus-mart-landing-page.vercel.app',
  orderCode: 'ORD-AB12-CD',
  collectWithin: '3 days',
} satisfies OrderPlacedEmailProps;

export default OrderPlacedEmail;
