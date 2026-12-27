import { Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import {
  AndroidImportance,
  getExpoPushTokenAsync,
  getPermissionsAsync,
  requestPermissionsAsync,
  scheduleNotificationAsync,
  setNotificationChannelAsync,
  setNotificationHandler,
} from 'expo-notifications';
import { DEMO, post, Role } from '../api/client';

let configured = false;
let currentPushToken: string | null = null;

export function configureNotificationHandler() {
  if (configured || Platform.OS === 'web') return;
  configured = true;
  setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
  });
}

export async function registerForPushNotifications(role: Role): Promise<string | null> {
  if (DEMO || Platform.OS === 'web' || !Device.isDevice) return null;
  configureNotificationHandler();

  if (Platform.OS === 'android') {
    await setNotificationChannelAsync('default', {
      name: 'Peerpod alerts',
      importance: AndroidImportance.HIGH,
      vibrationPattern: [0, 250, 250, 250],
      lightColor: '#0A7CF0',
    }).catch(() => {});
  }

  const { status: existing } = await getPermissionsAsync();
  let finalStatus = existing;
  if (existing !== 'granted') {
    const { status } = await requestPermissionsAsync();
    finalStatus = status;
  }
  if (finalStatus !== 'granted') return null;

  const projectId =
    Constants?.expoConfig?.extra?.eas?.projectId ??
    Constants?.easConfig?.projectId ??
    undefined;

  try {
    const res = await getExpoPushTokenAsync(projectId ? { projectId } : undefined);
    const token = res.data;
    if (token) {
      currentPushToken = token;
      await post(`/${role}/push-token`, { token, platform: Platform.OS });
      return token;
    }
  } catch (e) {
    // Expected in Expo Go on Android (SDK 53+ requires a dev/EAS build for remote push) or offline.
    if (__DEV__) {
      console.warn('[push] Could not register Expo push token:', (e as Error)?.message ?? e);
    }
  }
  return null;
}

export function getRegisteredPushToken() {
  return currentPushToken;
}

export function clearRegisteredPushToken() {
  currentPushToken = null;
}

export async function notifyLocalMessage(title: string, body: string, data?: Record<string, unknown>) {
  if (DEMO || Platform.OS === 'web' || !Device.isDevice) return;
  configureNotificationHandler();
  try {
    const { status } = await getPermissionsAsync();
    if (status !== 'granted') return;
    await scheduleNotificationAsync({
      content: { title, body, sound: 'default', data: data ?? {} },
      trigger: null,
    });
  } catch {
    // Ignore if notifications are unavailable on this runtime.
  }
}
