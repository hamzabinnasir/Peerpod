import { Platform } from 'react-native';
import Purchases, { PurchasesPackage } from 'react-native-purchases';
import { DEMO, post } from '../api/client';
import { PLANS, type PlanId } from './plans';

// Starts or restores a family plan.
//
// Development and browser demo builds call the server's dev endpoint so the
// whole app can be tested without a store account.
// Production builds use RevenueCat (react-native-purchases) with the parent's
// Peerpod UUID as app_user_id so /webhooks/subscriptions stays in sync.

let configured = false;
let loggedInUser: string | null = null;

function getRevenueCatKey(): string {
  const key = Platform.select({
    ios: process.env.EXPO_PUBLIC_REVENUECAT_IOS_KEY,
    android: process.env.EXPO_PUBLIC_REVENUECAT_ANDROID_KEY,
    default: '',
  });
  return (key ?? '').trim();
}

export async function initBilling(parentId?: string): Promise<boolean> {
  if (__DEV__ || DEMO || Platform.OS === 'web') return false;
  const apiKey = getRevenueCatKey();
  if (!apiKey) return false;
  if (!configured) {
    Purchases.configure({ apiKey, appUserID: parentId ?? null });
    configured = true;
    loggedInUser = parentId ?? null;
  } else if (parentId && loggedInUser !== parentId) {
    await Purchases.logIn(parentId);
    loggedInUser = parentId;
  }
  return true;
}

function findMatchingPackage(packages: PurchasesPackage[], plan: PlanId): PurchasesPackage | undefined {
  const targetProductId = PLANS[plan].productId;
  const targetPackageId = plan === 'yearly' ? '$rc_annual' : '$rc_monthly';
  return (
    packages.find((p) => p.product.identifier === targetProductId) ??
    packages.find((p) => p.identifier === targetPackageId) ??
    packages.find((p) => p.product.identifier.includes(plan))
  );
}

export async function purchasePlan(plan: PlanId, parentId?: string): Promise<void> {
  if (__DEV__ || DEMO) {
    await post('/parent/subscription/dev-start', { plan });
    return;
  }
  if (Platform.OS === 'web') {
    throw new Error('Subscriptions must be purchased in the iOS or Android Peerpod app.');
  }
  const ready = await initBilling(parentId);
  if (!ready) {
    throw new Error('In-app purchases require EXPO_PUBLIC_REVENUECAT_IOS_KEY / ANDROID_KEY in eas.json.');
  }
  const offerings = await Purchases.getOfferings();
  const packages = offerings.current?.availablePackages ?? [];
  const pkg = findMatchingPackage(packages, plan);
  if (!pkg) {
    throw new Error(`Subscription package (${PLANS[plan].productId}) is not configured in store offerings yet.`);
  }
  try {
    await Purchases.purchasePackage(pkg);
  } catch (e: any) {
    if (e?.userCancelled) return;
    throw new Error(e?.message ?? 'Purchase could not be completed.');
  }
}

export async function restorePurchases(parentId?: string): Promise<void> {
  if (__DEV__ || DEMO || Platform.OS === 'web') return;
  const ready = await initBilling(parentId);
  if (!ready) {
    throw new Error('In-app purchases require RevenueCat API keys to restore purchases.');
  }
  await Purchases.restorePurchases();
}
