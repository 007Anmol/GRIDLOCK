import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { isViewerSession, sessionCookie } from '../../lib/demo-session';
import { LoginForm } from './login-form';

export default async function LoginPage() {
  const session = (await cookies()).get(sessionCookie)?.value;
  if (isViewerSession(session)) redirect('/dashboard');
  return <LoginForm />;
}
