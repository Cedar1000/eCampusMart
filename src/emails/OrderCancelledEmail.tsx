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

// Tells the buyer an order was cancelled, by them or by the seller. Built
// from the order placed email's parts (the first design was Figma node
// 1:24677 in the ECM file)

export interface OrderCancelledEmailProps {
  firstName?: string | null;
  // Who cancelled it
  cancelledBy: 'buyer' | 'seller';
  product: OrderedProduct;
  quantity: number;
  // Kobo, what the order was for
  amount: number;
  // Opens the order in the app
  orderUrl: string;
  orderCode?: string | null;
}

export const OrderCancelledEmail = ({
  firstName,
  cancelledBy,
  product,
  quantity,
  amount,
  orderUrl,
  orderCode,
}: OrderCancelledEmailProps) => {
  const order = (
    <>
      your order
      {orderCode ? (
        <>
          {' '}
          <OrderCode code={orderCode} />
        </>
      ) : null}
    </>
  );
  const bySeller = cancelledBy === 'seller';

  return (
    <OrderShell
      preview={
        bySeller
          ? `The seller cancelled your order for ${product.name}`
          : `You cancelled your order for ${product.name}`
      }
      hero={EMAIL_ASSETS.orderCancelledHero}
    >
      <StatusBadge tone="red">Order cancelled</StatusBadge>
      <OrderHeading>Order cancelled</OrderHeading>
      <OrderIntro>
        Hi {firstName || 'there'},{' '}
        {bySeller ? (
          <>the seller cancelled {order} before handover.</>
        ) : (
          <>you cancelled {order}. This confirms it's done.</>
        )}
      </OrderIntro>

      <ProductCard product={product} quantity={quantity} amount={amount} />
      <OrderButton href={orderUrl}>View order</OrderButton>

      <InfoList>
        <InfoRow
          icon={EMAIL_ASSETS.iconLocation}
          title="Nothing to collect"
          text="This order won't be handed over, so there's no need to meet the seller."
        />
        <InfoRow
          icon={EMAIL_ASSETS.iconBag}
          title="Still want it?"
          text="You can order it again in the app while the seller still has it in stock."
          warm
          divider
        />
      </InfoList>

      <HelpBox />
    </OrderShell>
  );
};

OrderCancelledEmail.PreviewProps = {
  firstName: null,
  cancelledBy: 'seller',
  product: { name: 'Oraimo 20W fast charger', image: null },
  quantity: 1,
  amount: 750000,
  orderUrl: 'https://ecampus-mart-landing-page.vercel.app',
  orderCode: 'ORD-AB12-CD',
} satisfies OrderCancelledEmailProps;

export default OrderCancelledEmail;
