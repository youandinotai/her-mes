import { useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { api, ApiError } from '../api';
import type { Me } from '../types';
import { LockIcon } from './Icons';

const MIN_AGE = 21;

function agePreview(dob: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dob)) return null;
  const birth = new Date(`${dob}T00:00:00Z`);
  if (Number.isNaN(birth.getTime())) return null;
  const now = new Date();
  let age = now.getUTCFullYear() - birth.getUTCFullYear();
  const before =
    now.getUTCMonth() < birth.getUTCMonth() ||
    (now.getUTCMonth() === birth.getUTCMonth() && now.getUTCDate() < birth.getUTCDate());
  if (before) age -= 1;
  return age >= 0 && age <= 130 ? age : null;
}

export function AgeGate({ onVerified }: { onVerified: (me: Me) => void }) {
  const [dob, setDob] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const age = useMemo(() => agePreview(dob), [dob]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!confirmed) {
      setError('Confirm that you are 21 or older.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const me = await api.verify(dob);
      onVerified(me);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'The age check failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="gate">
      <div className="gate-scene" aria-hidden="true">
        <div className="gate-ring gate-ring-a" />
        <div className="gate-ring gate-ring-b" />
        <div className="gate-mark">21+</div>
      </div>
      <div className="gate-copy">
        <p className="eyebrow">Her-Me&rsquo;s — private studio</p>
        <h1>Worlds, casts and 3D scenes. Built by an agent.</h1>
        <p className="lede">
          An adult-gated creation studio for lore books, game design and live 3D blockouts. Any model you
          connect — local or hosted — drives the same tools.
        </p>
        <ul className="gate-facts">
          <li>21 and over. Adult lane is locked behind this check.</li>
          <li>Consenting adults only, in every lane.</li>
          <li>Your date of birth is checked once; only your age is kept in the session.</li>
        </ul>
      </div>

      <form className="gate-form panel" onSubmit={submit}>
        <div className="gate-form-head">
          <span className="gate-badge">
            <LockIcon size={14} /> Age check
          </span>
          <h2>Enter the studio</h2>
          <p>Confirm your date of birth. The adult lane stays locked until you pass.</p>
        </div>

        <label className="field">
          <span>Date of birth</span>
          <input
            type="date"
            value={dob}
            max={new Date().toISOString().slice(0, 10)}
            onChange={(event) => setDob(event.target.value)}
            required
          />
        </label>
        <p className={`gate-age ${age !== null && age < MIN_AGE ? 'bad' : ''}`}>
          {age === null
            ? 'Enter the full date.'
            : age < MIN_AGE
              ? `You are ${age}. This studio needs ${MIN_AGE}+.`
              : `You are ${age}. Entry allowed.`}
        </p>

        <label className="check">
          <input
            type="checkbox"
            checked={confirmed}
            onChange={(event) => setConfirmed(event.target.checked)}
          />
          <span>I am 21 or older and I consent to adult content.</span>
        </label>

        {error && <p className="form-error" role="alert">{error}</p>}

        <button className="btn primary wide" type="submit" disabled={busy || !dob}>
          {busy ? 'Checking…' : 'Enter studio'}
        </button>
        <p className="gate-fine">
          No account. This gate is a stated check, not identity verification. Adult content in this app is
          text and blockout only; every character must be 21 or older.
        </p>
      </form>
    </div>
  );
}
