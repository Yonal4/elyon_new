/**
 * Static legal/editorial copy. This is DRAFT placeholder wording and must be
 * reviewed by qualified counsel and matched to real business practice before launch.
 */
export interface PolicySection { heading: string; body: string[]; list?: string[] }
export interface Policy { slug: string; title: string; updated: string; intro: string; sections: PolicySection[] }

export const policies: Policy[] = [
  {
    slug: 'shipping', title: 'Shipping policy', updated: '12 December 2026',
    intro: 'Every ELYON VOSS piece is inspected, wrapped by hand and dispatched fully insured.',
    sections: [
      { heading: 'Processing', body: ['Orders are processed within 1–2 business days after payment is confirmed. Limited-edition pieces may take up to 5 business days to be prepared and numbered.'] },
      { heading: 'Delivery options', body: ['Available delivery methods and prices are shown at checkout based on your destination.'], list: ['Standard: tracked delivery with signature on arrival.', 'Express: priority courier, fully insured.', 'Complimentary express shipping on orders over $500.'] },
      { heading: 'International orders', body: ['We ship to a growing number of countries. Duties and import taxes may apply depending on the destination and are the responsibility of the recipient unless stated at checkout.'] },
      { heading: 'Tracking', body: ['A tracking number is emailed once your order has left our atelier, and is also visible in your account under Order history.'] },
    ],
  },
  {
    slug: 'returns', title: 'Returns policy', updated: '12 December 2026',
    intro: 'If a piece is not right, we will make it simple to return.',
    sections: [
      { heading: 'Return window', body: ['You may return unworn, unwashed items with original tags within 14 days of delivery.'] },
      { heading: 'Exceptions', body: ['For hygiene and craft reasons the following cannot be returned:'], list: ['Eyewear and items worn close to the skin.', 'Made-to-order or personalised pieces.', 'Items showing signs of wear, alteration or damage.'] },
      { heading: 'How to return', body: ['Contact client care with your order number. We will provide return instructions. Refunds are issued to the original payment method once the return is inspected.'] },
      { heading: 'Faulty items', body: ['If you receive a faulty or incorrect item, contact us within 7 days and we will arrange a replacement or refund at our expense.'] },
    ],
  },
  {
    slug: 'privacy', title: 'Privacy policy', updated: '12 December 2026',
    intro: 'We collect only what we need to serve you and we do not sell personal data.',
    sections: [
      { heading: 'Information we collect', body: ['Account details, delivery and billing addresses, order history, and communication preferences. Payment card details are handled by our payment provider and are never stored on our servers.'] },
      { heading: 'How we use it', body: ['To fulfil orders, provide client care, prevent fraud and, where you have consented, send news about new releases.'] },
      { heading: 'Your rights', body: ['Depending on where you live you may request access to, correction of, or deletion of your data, and withdraw marketing consent at any time. Contact client care to exercise these rights.'] },
      { heading: 'Cookies', body: ['We use essential cookies to keep your bag and session. Optional analytics cookies are only set with your consent.'] },
      { heading: 'Contact', body: ['Questions about this policy can be sent through our contact page.'] },
    ],
  },
  {
    slug: 'terms', title: 'Terms & conditions', updated: '12 December 2026',
    intro: 'By using this website and placing an order you agree to the following terms.',
    sections: [
      { heading: 'Orders', body: ['An order is only accepted once payment has been successfully verified and you have received confirmation. We may cancel orders in cases of stock error, suspected fraud or pricing mistakes, with a full refund.'] },
      { heading: 'Pricing', body: ['Prices are shown in US dollars and may include or exclude taxes depending on destination, as indicated at checkout.'] },
      { heading: 'Limited editions', body: ['Limited-edition quantities are final. Edition numbers are assigned at fulfilment and cannot be requested.'] },
      { heading: 'Intellectual property', body: ['All imagery, text, designs and marks on this site belong to ELYON VOSS and may not be reproduced without written permission.'] },
      { heading: 'Governing law', body: ['These terms are governed by the laws of the jurisdiction in which ELYON VOSS is registered, subject to your mandatory consumer rights.'] },
    ],
  },
];
