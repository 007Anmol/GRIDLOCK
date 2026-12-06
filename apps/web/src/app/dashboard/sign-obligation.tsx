'use client';

import { useState } from 'react';
import { addressSchema, signingDocumentSchema } from '@gridlock/shared';
import type { SigningDocument } from '@gridlock/shared';

interface WalletProvider {
  request(args: { method: string; params?: string[] }): Promise<unknown>;
}

function browserWallet() {
  const candidate = window as Window & { ethereum?: WalletProvider };
  if (!candidate.ethereum) throw new Error('Open this page in a browser with a wallet extension.');
  return candidate.ethereum;
}

function exportJson(name: string, data: unknown) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function SignObligation() {
  const [document, setDocument] = useState<SigningDocument>();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  async function sign() {
    if (!document || busy) return;
    setBusy(true);
    setNote('');
    try {
      const wallet = browserWallet();
      if (await wallet.request({ method: 'eth_chainId' }) !== '0x128') throw new Error('Select Hedera Testnet in your wallet.');
      const accounts = await wallet.request({ method: 'eth_requestAccounts' });
      const account = addressSchema.safeParse(Array.isArray(accounts) ? accounts[0] : undefined);
      const { registration } = document;
      if (!account.success || ![registration.debtor, registration.creditor].includes(account.data)) {
        throw new Error('Select the debtor or creditor wallet listed in these terms.');
      }
      const result = await wallet.request({ method: 'eth_signTypedData_v4', params: [account.data, JSON.stringify(document.typedData)] });
      const role = account.data === registration.debtor ? 'debtorSignature' : 'creditorSignature';
      setDocument(signingDocumentSchema.parse({ ...document, registration: { ...registration, [role]: result } }));
      setNote('Wallet signature recorded. Download the signing file for the other party, or export the signed registration.');
    } catch (error) {
      setNote(error?.constructor === Error ? (error as Error).message : 'The wallet did not complete the signature.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mt-6 space-y-4 rounded-lg border border-[var(--border)] bg-[var(--card)] p-5">
      <h2 className="text-lg font-semibold">Sign an obligation</h2>
      <label className="block text-sm">Upload the GRIDLOCK signing document
        <input type="file" accept=".json,application/json" disabled={busy} className="mt-2 block"
          onChange={async event => {
            const file = event.currentTarget.files?.[0];
            setDocument(undefined);
            setNote('');
            if (!file) return;
            try {
              if (file.size > 32768) throw new Error('File too large');
              setDocument(signingDocumentSchema.parse(JSON.parse(await file.text())));
            } catch { setNote('The signing document is invalid. Generate a new draft with the GRIDLOCK testnet command.'); }
          }} />
      </label>
      {document && (
        <>
          <dl className="space-y-2 break-all text-sm">
            <div><dt className="text-[var(--muted)]">Debtor</dt><dd>{document.registration.debtorName} · {document.registration.debtor}</dd></div>
            <div><dt className="text-[var(--muted)]">Creditor</dt><dd>{document.registration.creditorName} · {document.registration.creditor}</dd></div>
            <div><dt className="text-[var(--muted)]">Amount and asset</dt><dd>{document.registration.amount} atoms · {document.typedData.message.asset}</dd></div>
            <div><dt className="text-[var(--muted)]">Verifying ClearingHouse on Hedera Testnet</dt><dd>{document.typedData.domain.verifyingContract}</dd></div>
            <div><dt className="text-[var(--muted)]">Expiry and consent</dt><dd>{new Date(document.registration.validUntil * 1000).toISOString()} · {document.registration.nettingConsent ? 'netting allowed' : 'netting declined'}</dd></div>
          </dl>
          <div className="flex flex-wrap gap-3 text-sm">
            <button disabled={busy} onClick={() => void sign()} className="rounded bg-[var(--primary)] px-3 py-2 text-[var(--primary-foreground)]">Sign in wallet</button>
            <button disabled={busy} onClick={() => exportJson('gridlock-signing.json', document)} className="rounded border border-[var(--border)] px-3 py-2">Download signing file</button>
            {document.registration.debtorSignature && document.registration.creditorSignature && (
              <button disabled={busy} onClick={() => exportJson('gridlock-registration.json', document.registration)} className="rounded border border-[var(--border)] px-3 py-2">Export signed registration</button>
            )}
          </div>
        </>
      )}
      {note && <p role="status" className="text-sm text-[var(--muted)]">{note}</p>}
    </section>
  );
}
