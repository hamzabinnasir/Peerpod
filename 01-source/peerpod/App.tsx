import React, { useEffect } from 'react';
import { View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { get } from './src/api/client';
import { SessionProvider, useLoad, useSession } from './src/api/session';
import { ErrorText, Loading, Button } from './src/components/ui';
import { initBilling } from './src/lib/billing';
import Auth from './src/screens/Auth';
import ChildHome from './src/screens/ChildHome';
import ParentHome from './src/screens/ParentHome';
import ParentSetup, { ParentMe, setupStep } from './src/screens/ParentSetup';
import TeacherHome from './src/screens/TeacherHome';
import SchoolAdminHome from './src/screens/SchoolAdminHome';
import { colors } from './src/lib/theme';
import { LockScreen, ParentLockProvider } from './src/lib/parentLock';

SplashScreen.preventAutoHideAsync().catch(() => {});

export default function App() {
  return (
    <SafeAreaProvider>
      <SessionProvider>
        <StatusBar style="dark" />
        <SafeAreaView style={{ flex: 1, backgroundColor: '#fff' }} edges={['top', 'bottom']}>
          <Root />
        </SafeAreaView>
      </SessionProvider>
    </SafeAreaProvider>
  );
}

function Root() {
  const { ready, role, signOut } = useSession();
  useEffect(() => {
    if (ready) SplashScreen.hideAsync().catch(() => {});
  }, [ready]);
  if (!ready) return <Loading />;
  if (!role) return <Auth />;
  if (role === 'child') return <ChildHome onSignOut={signOut} />;
  if (role === 'teacher') return <TeacherHome onSignOut={signOut} />;
  if (role === 'school-admin') return <SchoolAdminHome onSignOut={signOut} />;
  return (
    <ParentLockProvider>
      <ParentRoot onSignOut={signOut} />
    </ParentLockProvider>
  );
}

// Parents finish setup first (email, ID, child, age check, plan), then see the dashboard.
function ParentRoot({ onSignOut }: { onSignOut: () => void }) {
  const me = useLoad(() => get<ParentMe>('/parent/me'));
  const [unlocked, setUnlocked] = React.useState(false);
  const needsSetup = me.data ? setupStep(me.data) !== null : false;
  const parentId = me.data?.parent.id;
  useEffect(() => {
    if (parentId) initBilling(parentId).catch(() => {});
  }, [parentId]);
  useEffect(() => {
    if (needsSetup) setUnlocked(true);
  }, [needsSetup]);
  const reload = async () => {
    await me.reload();
  };
  if (!me.data) {
    return me.error ? (
      <View style={{ flex: 1, padding: 20, backgroundColor: colors.bg }}>
        <ErrorText>{me.error}</ErrorText>
        <Button title="Try again" onPress={reload} />
        <Button title="Sign out" kind="ghost" onPress={onSignOut} />
      </View>
    ) : (
      <Loading />
    );
  }
  if (needsSetup) {
    return <ParentSetup me={me.data} reload={reload} onSignOut={onSignOut} />;
  }
  // Face ID (or password) every time the parent app opens.
  if (!unlocked) return <LockScreen onUnlocked={() => setUnlocked(true)} onSignOut={onSignOut} />;
  return <ParentHome me={me.data} reload={reload} onSignOut={onSignOut} />;
}
