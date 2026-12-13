import { Img } from '@react-email/components';

import { type EmailAsset, emailAssetSrc } from '../assets';

// The card's inner width: the 480px Container, less 20px padding each side and
// the card's 1px border. The heroes are exported at 2x (724px), so a client
// that ignores CSS sizing (Outlook on Windows, some Android apps) would draw
// them at full size, wider than the card, if the width attribute were a
// percentage. A pixel attribute caps them; the style scales them down on
// narrower screens.
export const HERO_WIDTH = 438;

export const HeroImage = ({
  asset,
  radius,
}: {
  asset: EmailAsset;
  radius: number;
}) => (
  <Img
    src={emailAssetSrc(asset)}
    width={HERO_WIDTH}
    alt=""
    style={{
      border: 0,
      borderRadius: `${radius}px ${radius}px 0 0`,
      display: 'block',
      height: 'auto',
      maxWidth: '100%',
      width: '100%',
    }}
  />
);
