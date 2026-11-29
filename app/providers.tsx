'use client';

import { AuthProvider } from '@/lib/authContext';
import { BusyProvider } from '@/components/BusyProvider';

export default function Providers({ children }: { children: React.ReactNode }) {
  return (
    <AuthProvider>
      <BusyProvider>{children}</BusyProvider>
    </AuthProvider>
  );
}
