import React, { createContext, useCallback, useContext, useRef, useState } from 'react';
import { Modal, Platform, Text, View } from 'react-native';
import * as LocalAuthentication from 'expo-local-authentication';
import { DEMO, post } from '../api/client';
import { Body, Button, ErrorText, Field, Logo } from '../components/ui';
import { colors, radius, space } from './theme';

// Face ID / fingerprint for parents.
//
// The phone's own biometric check is used, so face data never leaves the
// device and Peerpod never stores a selfie or face scan. If the phone has no
// Face ID or fingerprint set up (or on the web), the parent types their
// password instead, which the server checks.
//
// Used to open the parent app and before sensitive actions: approving friends,
// unlocking a child, signing in a child's phone, paying in the school shop and
// deleting the account.

type Confirm = (reason: string) => Promise<boolean>;
const Ctx = createContext<Confirm | null>(null);

export function ParentLockProvider({ children }: { children: React.ReactNode }) {
  const [prompt, setPrompt] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const resolver = useRef<((ok: boolean) => void) | null>(null);

  const askPassword = (reason: string) =>
    new Promise<boolean>((resolve) => {
      resolver.current = resolve;
      setPassword('');
      setError(null);
      setPrompt(reason);
    });

  const confirm = useCallback<Confirm>(async (reason) => {
    if (Platform.OS !== 'web') {
      try {
        if ((await LocalAuthentication.hasHardwareAsync()) && (await LocalAuthentication.isEnrolledAsync())) {
          const r = await LocalAuthentication.authenticateAsync({ promptMessage: reason, fallbackLabel: 'Use password', cancelLabel: 'Cancel', disableDeviceFallback: true });
          if (r.success) return true;
          if (r.error === 'user_cancel' || r.error === 'system_cancel' || r.error === 'app_cancel') return false;
        }
      } catch {
        // fall through to password
      }
    }
    return askPassword(reason);
  }, []);

  const finish = (ok: boolean) => {
    setPrompt(null);
    resolver.current?.(ok);
    resolver.current = null;
  };

  const check = async () => {
    setBusy(true);
    setError(null);
    try {
      await post('/parent/confirm-password', { password });
      finish(true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Ctx.Provider value={confirm}>
      {children}
      <Modal visible={!!prompt} transparent animationType="fade" onRequestClose={() => finish(false)}>
        <View style={{ flex: 1, backgroundColor: 'rgba(14,26,69,0.55)', justifyContent: 'center', padding: space(6) }}>
          <View style={{ backgroundColor: '#fff', borderRadius: radius.lg, padding: space(5) }}>
            <Text style={{ fontSize: 30, textAlign: 'center' }}>🔒</Text>
            <Text style={{ fontSize: 18, fontWeight: '800', color: colors.ink, textAlign: 'center', marginVertical: space(2) }}>{prompt}</Text>
            <Body soft style={{ textAlign: 'center', fontSize: 14, marginBottom: space(4) }}>
              Face ID isn&apos;t available on this device, so please enter your parent password.
            </Body>
            {DEMO && <Body style={{ textAlign: 'center', fontSize: 14, marginBottom: space(3), color: colors.purple, fontWeight: '700' }}>Demo password: peerpod-demo-1</Body>}
            <Field label="Password" value={password} onChangeText={setPassword} secureTextEntry autoFocus onSubmitEditing={check} />
            <ErrorText>{error}</ErrorText>
            <Button title={busy ? 'Checking…' : 'Confirm'} disabled={!password || busy} onPress={check} />
            <Button title="Cancel" kind="ghost" onPress={() => finish(false)} style={{ marginTop: space(2) }} />
          </View>
        </View>
      </Modal>
    </Ctx.Provider>
  );
}

export function useConfirmParent() {
  const c = useContext(Ctx);
  if (!c) throw new Error('useConfirmParent outside ParentLockProvider');
  return c;
}

// Shown when the parent app opens.
export function LockScreen({ onUnlocked, onSignOut }: { onUnlocked: () => void; onSignOut: () => void }) {
  const confirm = useConfirmParent();
  const unlock = async () => {
    if (await confirm('Unlock Peerpod')) onUnlocked();
  };
  React.useEffect(() => {
    unlock();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: space(8), backgroundColor: colors.bg }}>
      <Logo width={160} />
      <Text style={{ fontSize: 20, fontWeight: '800', color: colors.ink, marginTop: space(6) }}>Parent app is locked</Text>
      <Body soft style={{ textAlign: 'center', marginTop: space(2), marginBottom: space(6) }}>
        Only you can see alerts, approve friends and make payments.
      </Body>
      <Button title="Unlock with Face ID" onPress={unlock} style={{ alignSelf: 'stretch' }} />
      <Button title="Sign out" kind="ghost" onPress={onSignOut} style={{ marginTop: space(2) }} />
    </View>
  );
}
