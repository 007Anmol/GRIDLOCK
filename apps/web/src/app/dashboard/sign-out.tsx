'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { LogOut } from 'lucide-react';
import { Button } from '../../components/ui/button';

export function SignOut() {
  const router = useRouter();
  const [failed, setFailed] = useState(false);
  return <div className="ml-auto grid gap-2">
    <Button type="button" intent="ghost" onClick={async () => {
      setFailed(false);
      try {
        const result = await fetch('/api/demo-session', { method: 'DELETE' });
        if (!result.ok) throw new Error('Sign-out failed');
        router.replace('/login');
        router.refresh();
      } catch { setFailed(true); }
    }}><LogOut size={15} aria-hidden /> Sign out</Button>
    {failed && <p role="alert" className="text-xs text-rose-300">Could not sign out. Try again.</p>}
  </div>;
}
