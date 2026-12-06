import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { isViewerSession, sessionCookie } from '../../lib/demo-session';
import { ClearingConsole } from './console';
import { SignOut } from './sign-out';

export default async function DashboardPage() {
  const session = (await cookies()).get(sessionCookie)?.value;
  if (!isViewerSession(session)) redirect('/login');
  return <div className="console-shell">
    <div className="console-topline"><span><span className="signal-dot" /> GRIDLOCK workspace</span><SignOut /></div>
    <ClearingConsole />
  </div>;
}
