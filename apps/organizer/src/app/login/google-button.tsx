'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import { googleLoginAction } from './actions';

/**
 * "Continue with Google" (T578), drawn by Google Identity Services itself, so
 * the button and its text are Google's own. The ID token it hands back goes to
 * `googleLoginAction`, which checks it on the server (`google-signin-core.ts`).
 *
 * Each try needs a fresh nonce from `/login/google`, which also sets the cookie
 * that binds it to this browser, so the button is re-initialised after a
 * failure.
 */

const GSI_SRC = 'https://accounts.google.com/gsi/client';

interface GsiId {
  initialize(config: {
    client_id: string;
    nonce: string;
    callback: (response: { credential?: string }) => void;
    auto_select?: boolean;
    cancel_on_tap_outside?: boolean;
    context?: 'signin' | 'signup' | 'use';
    itp_support?: boolean;
  }): void;
  renderButton(
    parent: HTMLElement,
    options: {
      type: 'standard';
      theme: 'outline';
      size: 'large';
      text: 'continue_with';
      shape: 'rectangular';
      logo_alignment: 'center';
      width: number;
    },
  ): void;
}

declare global {
  interface Window {
    google?: { accounts?: { id?: GsiId } };
  }
}

let loading: Promise<GsiId> | null = null;

function loadGsi(): Promise<GsiId> {
  if (window.google?.accounts?.id) return Promise.resolve(window.google.accounts.id);
  loading ??= new Promise<GsiId>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = GSI_SRC;
    script.async = true;
    script.onload = () => (window.google?.accounts?.id ? resolve(window.google.accounts.id) : reject(new Error('gsi')));
    script.onerror = () => {
      loading = null;
      reject(new Error('gsi'));
    };
    document.head.appendChild(script);
  });
  return loading;
}

async function freshNonce(): Promise<string> {
  const res = await fetch('/login/google', { cache: 'no-store', credentials: 'same-origin' });
  if (!res.ok) throw new Error('nonce');
  return ((await res.json()) as { nonce: string }).nonce;
}

export function GoogleButton({ clientId }: { clientId: string }) {
  const slot = useRef<HTMLDivElement>(null);
  const keepRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const [gsi, nonce] = await Promise.all([loadGsi(), freshNonce()]);
        if (!live || !slot.current) return;
        gsi.initialize({
          client_id: clientId,
          nonce,
          auto_select: false,
          cancel_on_tap_outside: true,
          context: 'signin',
          itp_support: true,
          callback: ({ credential }) => {
            if (!credential) return;
            setError(null);
            startTransition(async () => {
              const result = await googleLoginAction(credential, keepRef.current?.checked ?? false);
              // Only reached on a refusal: a success redirects.
              setError(result.error);
              setRound((n) => n + 1);
            });
          },
        });
        slot.current.replaceChildren();
        gsi.renderButton(slot.current, {
          type: 'standard',
          theme: 'outline',
          size: 'large',
          text: 'continue_with',
          shape: 'rectangular',
          logo_alignment: 'center',
          width: Math.min(400, Math.max(200, Math.floor(slot.current.clientWidth))),
        });
      } catch {
        if (live) setError('Google sign-in could not load. Use an emailed code.');
      }
    })();
    return () => {
      live = false;
    };
  }, [clientId, round]);

  return (
    <div className="login-google">
      <div ref={slot} className="login-google-slot" aria-busy={pending} />
      {pending ? <p className="body-2 muted" style={{ margin: '8px 0 0' }}>Signing in…</p> : null}
      {error ? <p className="whova-form-error-message">{error}</p> : null}
      <label className="whova-checkbox-label" style={{ marginTop: 12 }}>
        <input ref={keepRef} className="whova-checkbox-input" type="checkbox" defaultChecked />
        <span>Keep me signed in on this device</span>
      </label>
      <div className="login-or" role="separator">
        <span>or</span>
      </div>
    </div>
  );
}
