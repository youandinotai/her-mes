import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { api, ApiError } from '../api';
import type { Me } from '../types';
import { LockIcon, XIcon } from './Icons';

type Props = {
  onClose: () => void;
  onUnlocked: (me: Me) => void;
};

/** Admin login for the owner-only status bar. The PIN is verified server-side. */
export function AdminLoginDialog({ onClose, onUnlocked }: Props) {
  const [account, setAccount] = useState('Her-Mes');
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const pinRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLElement>(null);

  useEffect(() => {
    pinRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const me = await api.adminLogin(account.trim(), pin);
      onUnlocked(me);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Admin login failed.');
      setPin('');
      pinRef.current?.focus();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="modal-backdrop admin-login-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        ref={dialogRef}
        tabIndex={-1}
        className="modal panel admin-login"
        role="dialog"
        aria-modal="true"
        aria-labelledby="admin-login-title"
      >
        <header className="panel-head">
          <div>
            <p className="eyebrow">Owner access</p>
            <h2 id="admin-login-title">
              <LockIcon size={16} /> Admin login
            </h2>
          </div>
          <button type="button" className="icon-btn" aria-label="Close admin login" onClick={onClose}>
            <XIcon size={15} />
          </button>
        </header>
        <p className="settings-copy">
          The status bar is admin-only. Paid and preview accounts keep the normal studio view.
        </p>
        <form className="admin-login-form" onSubmit={submit}>
          <label className="field">
            <span>Account</span>
            <input
              value={account}
              onChange={(event) => setAccount(event.target.value)}
              autoComplete="username"
              required
            />
          </label>
          <label className="field">
            <span>PIN</span>
            <input
              ref={pinRef}
              type="password"
              value={pin}
              onChange={(event) => setPin(event.target.value.replace(/\D/g, '').slice(0, 12))}
              inputMode="numeric"
              autoComplete="current-password"
              placeholder="••••"
              required
            />
          </label>
          {error && <p className="admin-login-error" role="alert">{error}</p>}
          <div className="admin-login-actions">
            <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn primary" disabled={busy || !account.trim() || !pin}>
              {busy ? 'Checking…' : 'Unlock admin'}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
