import type { FeedbackPriority, FeedbackStatus, FeedbackType, OrderStatus, PayMethod, ProductKind, StoreKind } from '../types';

export const STORE_KINDS: { key: StoreKind; label: string }[] = [
  { key: 'shop', label: 'Shop' },
  { key: 'farm', label: 'Farm' },
  { key: 'supermarket', label: 'Supermarket' },
  { key: 'company', label: 'Company' },
  { key: 'service', label: 'Service' },
  { key: 'other', label: 'Other' },
];

export function storeKindLabel(k: string): string {
  return STORE_KINDS.find((x) => x.key === k)?.label ?? k;
}

export const PRODUCT_KINDS: { key: ProductKind; label: string; hint: string }[] = [
  { key: 'good', label: 'Goods', hint: 'Things you stock and sell' },
  { key: 'farm', label: 'Farm produce', hint: 'Milk, eggs, maize, vegetables' },
  { key: 'animal', label: 'Animal', hint: 'Cows, goats, chickens' },
  { key: 'service', label: 'Service', hint: 'Work you do for customers' },
];

export function productKindLabel(k: string): string {
  return PRODUCT_KINDS.find((x) => x.key === k)?.label ?? k;
}

export const PAY_METHODS: { key: PayMethod; label: string }[] = [
  { key: 'mpesa', label: 'M-Pesa' },
  { key: 'cash', label: 'Cash' },
  { key: 'bank', label: 'Bank' },
  { key: 'card', label: 'Card' },
  { key: 'airtel', label: 'Airtel Money' },
];

export function payLabel(k: string): string {
  return PAY_METHODS.find((x) => x.key === k)?.label ?? k;
}

/** "Cash" on a delivery means the money is paid on arrival, whether by cash or by phone. */
export const onArrival = (method: string, fulfilment?: string) => method === 'cash' && fulfilment === 'delivery';
export const payText = (method: string, fulfilment?: string) => (onArrival(method, fulfilment) ? 'Pay on delivery' : payLabel(method));

export const ORDER_STATUS_LABEL: Record<OrderStatus, string> = {
  placed: 'New',
  processing: 'Processing',
  complete: 'Complete',
  cancelled: 'Cancelled',
};

export const FEEDBACK_TYPES: { key: FeedbackType; label: string }[] = [
  { key: 'feature', label: 'Feature idea' },
  { key: 'improvement', label: 'Improvement' },
  { key: 'bug', label: 'Problem' },
  { key: 'praise', label: 'Praise' },
  { key: 'other', label: 'Other' },
];

export const FEEDBACK_PRIORITIES: { key: FeedbackPriority; label: string }[] = [
  { key: 'low', label: 'Low' },
  { key: 'medium', label: 'Medium' },
  { key: 'high', label: 'High' },
];

export const FEEDBACK_STATUSES: { key: FeedbackStatus; label: string }[] = [
  { key: 'new', label: 'New' },
  { key: 'reviewing', label: 'Reviewing' },
  { key: 'planned', label: 'Planned' },
  { key: 'done', label: 'Done' },
  { key: 'dismissed', label: 'Dismissed' },
];

export const SLOGAN = 'edge of operations';

export const ABOUT = {
  name:
    'An axon is the long projection of a nerve cell that carries signals through the body, connecting every part of a living system. ' +
    'AXON does the same for your business: it connects your items, your customers, your expenses and your profit into one clear picture. ' +
    'The gap in the logo, the synapse, stands for the spark of insight between your raw numbers and your next smart decision.',
  slogan:
    '"Edge of operations": AXON sits at the sharp edge where effort becomes money. ' +
    'It is built for the shopkeeper, the farmer and the small business owner who works hard and deserves tools that match their hustle.',
  steps: [
    'Build a profile for your business: shop, farm, company or supermarket.',
    'Add your goods, farm produce, animals or services with pictures, prices and stock levels.',
    'Record every sale. Stock goes down, you get a transaction ID, and revenue adds up.',
    'Log every expense: rent, wages, goods, insurance, taxes, maintenance.',
    'AXON works out the rest. Revenue minus expenses is your real profit, with advice when you are at a loss.',
    'Customers open your store in the AXON app, add items to a cart and place orders. People standing in your shop can also scan your poster and use the web shop, with nothing to install.',
  ],
  founder:
    'Ashraf built AXON because running a business is hard enough without bad software making it harder. ' +
    'AXON is honest, fast, and made for the kind of businesses that keep communities alive: the corner shop, the poultry farm, ' +
    'the salon, the logistics company. No ghost fees. No bloat. Just clarity.',
};

export const PRIVACY_UPDATED = 'December 2026';

export const PRIVACY: { title: string; body: string[] }[] = [
  {
    title: 'Our commitment',
    body: [
      'AXON stores the information you give it so your business and your customers stay connected. We do not sell your data and we do not show ads.',
      'There are no ghost fees: AXON does not take a cut of your sales and does not add charges to customer orders.',
    ],
  },
  {
    title: 'What we store',
    body: [
      'Account: your name, email, phone number and whether you are a store owner or a customer.',
      'Store owners: your business profile, the place of your business on the map, items with prices, pictures and stock levels, sales and expenses.',
      'Customers: the name and phone number you use at checkout, your orders and your wishlist.',
      'Customers who shop inside a shop, in the app or in the web shop: your full name, phone number and email address, for that one visit. They are erased when you finish, or after 12 hours. If you paid, or sent a payment code, the shop keeps its copy of the receipt with your name and phone number.',
      'Payments you report: the transaction code, the amount and the name you paid with, so the shop can check its own records. If you paste a whole payment message, only the code and amount are kept.',
      'Receipts: in-shop receipts are sent to your email address. The address is deleted once the receipt has gone.',
      'Everyone: messages in chats with a business, ratings and reviews you write, and suggestions you send to the AXON team.',
    ],
  },
  {
    title: 'Where it is stored',
    body: [
      'Your data is kept in the cloud on Supabase, a hosted database, login and file storage service, so it works on every device and so customers can see the items a store publishes.',
      'Data travels over encrypted connections (HTTPS) and is encrypted at rest by the provider. AXON is not end-to-end encrypted. Because the data is on a server, the AXON team and the hosting provider can technically access it. That access is used only to run, secure and support the app.',
    ],
  },
  {
    title: 'Who can see what',
    body: [
      'A store owner sees only their own business data, plus the name, phone number, items, notes and payment details on orders placed with their store.',
      'A customer sees the stores and items that stores publish, plus their own orders and wishlist.',
      'Other people cannot see your data. This is enforced by security rules in the database itself, not only by the app screens.',
    ],
  },
  {
    title: 'Passwords and resets',
    body: [
      'Your password is handled by the login service and stored only in hashed form. We cannot see it.',
      'If you forget it, a 6-digit code is emailed to the address on your account. The code works once and expires quickly. Anyone who can read that inbox can reset the password, so keep your email secure.',
    ],
  },
  {
    title: 'What stays on your phone',
    body: [
      'Your login, and for customers the cart. In the web shop your visit stays in that browser tab only and is gone when the tab closes.',
      'For store owners: a copy of the numbers you last looked at, so your shop still shows without signal, and any sales and expenses you saved while offline. These are sent to the cloud when the connection returns. Signing out removes the copy of your numbers. Items not yet sent stay on the phone until they are sent or you remove them.',
    ],
  },
  {
    title: 'Pictures',
    body: [
      'Pictures you add for items and your shop profile picture are uploaded to cloud storage and can be viewed by anyone with the link, so customers can see them. The shop profile picture is optional. Do not upload pictures you want to keep private.',
    ],
  },
  {
    title: 'Your location',
    body: [
      'Customers: when you search for shops near you, your phone\'s position is sent for that one search to sort the shops by distance. AXON does not save it and does not track you. You can say no and still browse every store.',
      'Store owners: when you create or edit a business, the phone can pin where it is so customers nearby can find it. That pin belongs to the business and is shown to customers as a distance, so only pin a place you are happy to be found at.',
    ],
  },
  {
    title: 'The verified tick',
    body: [
      'The tick is free. To ask for it, a store owner sends photos of the business and one proof (a business certificate, a permit, an ID or another formal document). These go to a private folder that only the AXON team can open, through short-lived links.',
      'They are used for this check only and are deleted once the team has decided or the request has run out after 30 days. We keep the decision, the date and any note to you. We email you when the request is received and when it is decided.',
    ],
  },
  {
    title: 'Sign in with TriBridge',
    body: [
      'If you sign in with TriBridge, TriBridge tells AXON your name and email address so an account can be made. AXON does not receive your TriBridge password.',
    ],
  },
  {
    title: 'Chats',
    body: [
      'A chat starts only when an online customer or a business writes one, for example to agree on delivery. An order does not create a chat, and people shopping inside a shop have none.',
      'Chats are not end-to-end encrypted. The people in the chat can read it. The AXON team can read a chat only after one of the two people has reported it and the team has authorized the report. Every such read is written to a log, and the access ends when the report is closed.',
      'A message you delete is hidden from both people, but the text is kept so a report can still be looked into. Chats are deleted with the account.',
      'After a report the team either acts against the account (restrict, suspend or ban) or drops the charge, and answers the person who reported.',
    ],
  },
  {
    title: 'Notifications',
    body: [
      'If you allow notifications, your phone gets an alert when a chat message or an order needs you. For that, a code that identifies your phone is stored with your account and shared with Google, which delivers the alert. You can switch notifications off in your phone settings.',
    ],
  },
  {
    title: 'Ratings and reviews',
    body: [
      'After shopping, customers may rate a business from 1 to 5 stars and write a few words. You can skip it, and you can change your rating later from your orders.',
      'The stars, your comment and your first name (never your last name) are shown to everyone who looks at that business, and the business owner sees them too. Each customer counts once per business, with their newest rating.',
      'The AXON team can hide a review that breaks the rules. A hidden review no longer counts, and its writer is told in their orders. The reason is kept for the team.',
    ],
  },
  {
    title: 'Actions against accounts',
    body: [
      'The AXON team can restrict, suspend or ban an account that breaks the rules. A restricted, suspended or banned account is locked: it can only see the notice, download its data and ask for a review. A suspended account is closed for the number of days chosen and then opens again by itself. A banned account stays closed until the team lifts it. A restricted, suspended or banned business is hidden from customers.',
      'You are always told the reason, shown on the notice screen and sent to your email address if you have one (also when the action ends), and you can ask for a review from the notice screen. The AXON team answers there. After a refusal you can ask again after 7 days.',
      'To stop a banned or suspended person from simply opening a new account, the email address and phone number of the account are kept for 30 days after the action started. A new account made with the same email address or phone number in that time is banned automatically, and its owner can ask for a review too. After 30 days that record is no longer used.',
    ],
  },
  {
    title: 'Payments',
    body: [
      'AXON does not process payments and never holds your money. Customers pay the store directly, by M-Pesa, cash, bank, card or Airtel Money. A transaction code on an order is what the buyer typed: AXON does not check it with the payment company, so the shop confirms it against its own statement.',
    ],
  },
  {
    title: 'No tracking',
    body: ['AXON contains no advertising, no third-party trackers and no analytics scripts.'],
  },
  {
    title: 'Your choices',
    body: [
      'You can edit your profile and business data at any time.',
      'You can delete your account in Settings. This removes your account, your chats and your ratings, and, for store owners, every business, item, sale and expense you created. A customer who deletes an account is unlinked from past orders, but the name and phone typed at checkout stay in the store\'s own order records.',
      'To ask for a copy of your data, use the Contact page.',
    ],
  },
  {
    title: 'Who may use AXON',
    body: ['AXON is meant for business owners and shoppers aged 18 and over.'],
  },
  {
    title: 'Contact',
    body: ['Questions about privacy? Reach us through the Contact page, or visit ashrafabdalla.onrender.com.'],
  },
];
