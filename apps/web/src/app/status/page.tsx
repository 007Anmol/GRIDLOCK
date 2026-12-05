import { DevelopmentStatus } from './status-client';

export default function StatusPage() {
  return (
    <section>
      <h1 className="text-3xl font-semibold tracking-tight">Development status</h1>
      <DevelopmentStatus />
    </section>
  );
}
