// Family plans. Real purchases go through the App Store / Google Play (see
// DEVELOPER-GUIDE.md › Payments); the product IDs must match the store setup.
export type PlanId = 'monthly' | 'yearly';
export const PLANS: Record<PlanId, { name: string; price: string; per: string; note: string; productId: string }> = {
  monthly: { name: 'Monthly', price: '$4.99', per: 'per month', note: 'Cancel any time', productId: 'peerpod_monthly' },
  yearly: { name: 'Yearly', price: '$49', per: 'per year', note: 'Save 18% · about $0.94 a week', productId: 'peerpod_yearly' },
};
export const TRIAL_DAYS = 14;
export const RENEWAL_REMINDER_DAYS = 7;

export const PARTNER_PLANS = [
  { name: 'Starter', features: ['Library listing (up to 10 titles)', '1 offer a month to opted-in parents', 'Delivery and open counts'] },
  { name: 'Growth', features: ['Library listing (up to 100 titles)', '3 offers a month to parents and teachers', 'Filter by year level'] },
  { name: 'School Partner', features: ['Unlimited listings', 'Teacher assignment tools', 'Bulk school licences through Peerpod'] },
];

export const AVATARS = ['🦊', '🐨', '🐼', '🦁', '🐸', '🐙', '🦄', '🐧', '🐯', '🐶'];

export const money = (cents: number) => (cents === 0 ? 'Free' : `$${(cents / 100).toFixed(2)}`);
export const shortDate = (d: string | number | Date) => new Date(d).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' });
export const timeAgo = (t: string | number) => {
  const m = Math.round((Date.now() - new Date(t).getTime()) / 60000);
  if (m < 1) return 'now';
  if (m < 60) return `${m}m`;
  if (m < 1440) return `${Math.round(m / 60)}h`;
  return `${Math.round(m / 1440)}d`;
};
