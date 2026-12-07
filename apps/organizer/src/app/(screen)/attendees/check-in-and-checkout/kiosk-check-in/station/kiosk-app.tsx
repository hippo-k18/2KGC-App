'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { BadgeCard, type BadgeCardLayout } from '@/components/badge-card';
import type { KioskOutcome, KioskSearchResult } from '@/lib/kiosk';
import { kioskConfirmAction, kioskExitAction, kioskScanAction, kioskSearchAction, type ExitResult } from './actions';

/**
 * The kiosk screen (T535). Welcome, then one of two ways in:
 *
 *  - **Scan**: the badge QR from the app, on the camera, or from a handheld
 *    scanner (which types the code and presses Enter, picked up anywhere on
 *    the page);
 *  - **Find me**: three or more letters of a name, tap yourself, then type
 *    the email address the ticket was sent to.
 *
 * Then "Welcome, Ada!", a badge to the printer when this kiosk prints them,
 * and back to the start after a few seconds. Every screen but the welcome
 * also goes back after a minute without a touch, so nobody walks up to the
 * last person's half-typed name.
 *
 * Staff leave through the small Staff button and the PIN.
 */

type Screen =
  | { name: 'welcome' }
  | { name: 'scan' }
  | { name: 'search' }
  | { name: 'confirm'; handle: string; display: string; company?: string; email?: string }
  | { name: 'working' }
  | { name: 'result'; outcome: KioskOutcome }
  | { name: 'staff' }
  | { name: 'signed-out' };

const RESULT_MS = 7000;
const IDLE_MS = 60_000;
const SEARCH_DELAY_MS = 450;

const LOGO = '/kgc/wordmark-white.png';

interface DetectedBarcode {
  rawValue: string;
}
type BarcodeDetectorCtor = new (o?: { formats?: string[] }) => { detect(s: CanvasImageSource): Promise<DetectedBarcode[]> };

export function KioskApp({
  stationName,
  listName,
  badges,
  layout,
}: {
  stationName: string;
  listName: string;
  badges: boolean;
  layout: BadgeCardLayout;
}) {
  const [screen, setScreen] = useState<Screen>({ name: 'welcome' });
  const lastTouch = useRef(Date.now());
  const busy = useRef(false);

  const home = useCallback(() => setScreen({ name: 'welcome' }), []);

  const finish = useCallback((r: KioskOutcome | { kind: 'signed-out' }) => {
    if (r.kind === 'signed-out') setScreen({ name: 'signed-out' });
    else setScreen({ name: 'result', outcome: r });
  }, []);

  const scan = useCallback(
    async (code: string) => {
      if (busy.current || !code.trim()) return;
      busy.current = true;
      setScreen({ name: 'working' });
      try {
        finish(await kioskScanAction(code));
      } catch {
        finish({ kind: 'desk', reason: 'error' });
      } finally {
        busy.current = false;
      }
    },
    [finish],
  );

  // Inactivity: back to the start.
  useEffect(() => {
    const touch = () => {
      lastTouch.current = Date.now();
    };
    const events = ['pointerdown', 'keydown', 'input'] as const;
    events.forEach((e) => window.addEventListener(e, touch, true));
    const t = window.setInterval(() => {
      if (Date.now() - lastTouch.current > IDLE_MS) {
        setScreen((s) => (s.name === 'welcome' || s.name === 'signed-out' || s.name === 'working' ? s : { name: 'welcome' }));
      }
    }, 5000);
    return () => {
      events.forEach((e) => window.removeEventListener(e, touch, true));
      window.clearInterval(t);
    };
  }, []);

  /*
    A handheld scanner is a keyboard: it types the code and presses Enter.
    Picked up on the welcome and scan screens, where no text box has focus,
    so a person typing their name is never mistaken for a scanner.
  */
  const wedge = useRef('');
  useEffect(() => {
    if (screen.name !== 'welcome' && screen.name !== 'scan') return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t?.closest('input, textarea, select')) return;
      if (e.key === 'Enter') {
        const code = wedge.current;
        wedge.current = '';
        if (code.length >= 8) void scan(code);
        return;
      }
      if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) wedge.current = (wedge.current + e.key).slice(-200);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [screen.name, scan]);

  return (
    <main className="kiosk">
      <style>{KIOSK_CSS}</style>
      <header className="kiosk-top">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={LOGO} alt="Knowledge Graph Conference" className="kiosk-logo" />
        <span className="kiosk-station">{stationName}</span>
      </header>

      <section className="kiosk-stage" aria-live="polite">
        {screen.name === 'welcome' ? (
          <Welcome onScan={() => setScreen({ name: 'scan' })} onSearch={() => setScreen({ name: 'search' })} badges={badges} />
        ) : screen.name === 'scan' ? (
          <Scan onCode={scan} onBack={home} />
        ) : screen.name === 'search' ? (
          <Search
            onBack={home}
            onSignedOut={() => setScreen({ name: 'signed-out' })}
            onPick={(m, email) => setScreen({ name: 'confirm', ...m, email })}
          />
        ) : screen.name === 'confirm' ? (
          <Confirm
            key={screen.handle}
            display={screen.display}
            company={screen.company}
            presetEmail={screen.email}
            onBack={() => setScreen({ name: 'search' })}
            onSubmit={async (email) => {
              const r = await kioskConfirmAction(screen.handle, email);
              if (r.kind === 'wrong-email') return r.left;
              finish(r);
              return null;
            }}
          />
        ) : screen.name === 'working' ? (
          <div className="kiosk-center">
            <h1 className="kiosk-h1">One moment…</h1>
          </div>
        ) : screen.name === 'result' ? (
          <Result outcome={screen.outcome} layout={layout} onDone={home} />
        ) : screen.name === 'staff' ? (
          <Staff onBack={home} onSignedOut={() => setScreen({ name: 'signed-out' })} />
        ) : (
          <div className="kiosk-center">
            <h1 className="kiosk-h1">This kiosk is closed</h1>
            <p className="kiosk-lead">Please check in at the registration desk.</p>
            <button type="button" className="kiosk-btn" onClick={() => window.location.reload()}>
              Staff: reload
            </button>
          </div>
        )}
      </section>

      <footer className="kiosk-foot">
        <span>Checking in to {listName}</span>
        {screen.name !== 'staff' ? (
          <button type="button" className="kiosk-staff" onClick={() => setScreen({ name: 'staff' })}>
            Staff
          </button>
        ) : null}
      </footer>
      {/* Warms the cache so a badge printed a second later has its logo. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/kgc/logo-colour.png" alt="" hidden />
    </main>
  );
}

function Welcome({ onScan, onSearch, badges }: { onScan: () => void; onSearch: () => void; badges: boolean }) {
  return (
    <div className="kiosk-center">
      <h1 className="kiosk-h1">Welcome to KGC 2027</h1>
      <p className="kiosk-lead">Check yourself in{badges ? ' and pick up your badge' : ''}.</p>
      <div className="kiosk-choices">
        <button type="button" className="kiosk-choice" onClick={onScan}>
          <span className="kiosk-choice-icon" aria-hidden="true">▣</span>
          <span className="kiosk-choice-title">Scan my QR code</span>
          <span className="kiosk-choice-sub">From the KGC app</span>
        </button>
        <button type="button" className="kiosk-choice" onClick={onSearch}>
          <span className="kiosk-choice-icon" aria-hidden="true">⌕</span>
          <span className="kiosk-choice-title">Find me by name</span>
          <span className="kiosk-choice-sub">Then confirm with your email</span>
        </button>
      </div>
    </div>
  );
}

function Scan({ onCode, onBack }: { onCode: (code: string) => void; onBack: () => void }) {
  const video = useRef<HTMLVideoElement | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let timer = 0;
    let stopped = false;
    let read: ((v: HTMLVideoElement) => Promise<string | undefined>) | null = null;

    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setError('This device cannot open its camera here. Use the scanner, or find yourself by name.');
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' } });
        if (stopped) return stream.getTracks().forEach((t) => t.stop());
        if (video.current) {
          video.current.srcObject = stream;
          await video.current.play();
        }
      } catch {
        setError('The camera is not available. Use the scanner, or find yourself by name.');
        return;
      }
      const Ctor = (globalThis as unknown as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector;
      if (Ctor) {
        const d = new Ctor({ formats: ['qr_code'] });
        read = async (v) => (await d.detect(v))[0]?.rawValue;
      } else {
        const { default: jsQR } = await import('jsqr');
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        read = async (v) => {
          if (!ctx) return undefined;
          const scale = Math.min(1, 640 / Math.max(v.videoWidth, 1));
          canvas.width = Math.max(1, Math.round(v.videoWidth * scale));
          canvas.height = Math.max(1, Math.round(v.videoHeight * scale));
          ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
          const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
          return jsQR(img.data, img.width, img.height, { inversionAttempts: 'attemptBoth' })?.data;
        };
      }
      timer = window.setInterval(async () => {
        const v = video.current;
        if (stopped || !read || !v || v.readyState < 2) return;
        try {
          const found = await read(v);
          if (found && !stopped) {
            stopped = true;
            onCode(found);
          }
        } catch {
          // One unreadable frame is normal. The next one is 250 ms away.
        }
      }, 250);
    })();

    return () => {
      stopped = true;
      window.clearInterval(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [onCode]);

  return (
    <div className="kiosk-center">
      <h1 className="kiosk-h1">Hold your QR code up to the camera</h1>
      <p className="kiosk-lead">Open the KGC app and tap Badge.</p>
      <div className="kiosk-camera">
        <video ref={video} muted playsInline />
      </div>
      {error ? <p className="kiosk-note">{error}</p> : null}
      <button type="button" className="kiosk-btn ghost" onClick={onBack}>
        Back
      </button>
    </div>
  );
}

type Match = { handle: string; display: string; company?: string };

function Search({
  onBack,
  onPick,
  onSignedOut,
}: {
  onBack: () => void;
  onPick: (m: Match, email?: string) => void;
  onSignedOut: () => void;
}) {
  const [q, setQ] = useState('');
  const [res, setRes] = useState<KioskSearchResult | null>(null);
  const [pending, setPending] = useState(false);
  const seq = useRef(0);

  useEffect(() => {
    const query = q.trim();
    if (query.replace(/\s+/g, '').length < 3) {
      setRes(null);
      return;
    }
    const mine = ++seq.current;
    const t = window.setTimeout(async () => {
      setPending(true);
      try {
        const r = await kioskSearchAction(query);
        if (mine !== seq.current) return;
        if ('kind' in r && r.kind === 'signed-out') return onSignedOut();
        setRes(r as KioskSearchResult);
      } catch {
        if (mine === seq.current) setRes({ kind: 'error' });
      } finally {
        if (mine === seq.current) setPending(false);
      }
    }, SEARCH_DELAY_MS);
    return () => window.clearTimeout(t);
  }, [q, onSignedOut]);

  const typedEmail = /@/.test(q) ? q.trim() : undefined;

  return (
    <div className="kiosk-col">
      <h1 className="kiosk-h1">Find your name</h1>
      <input
        className="kiosk-input"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="First or last name"
        aria-label="Your first or last name, or your email address"
        autoFocus
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="words"
        spellCheck={false}
        maxLength={120}
      />
      <div className="kiosk-results">
        {!res ? (
          <p className="kiosk-note">{pending ? 'Searching…' : 'Type at least 3 letters of your first or last name.'}</p>
        ) : res.kind === 'found' ? (
          res.matches.map((m) => (
            <button key={m.handle} type="button" className="kiosk-person" onClick={() => onPick(m, typedEmail)}>
              <span className="kiosk-person-name">{m.display}</span>
              {m.company ? <span className="kiosk-person-co">{m.company}</span> : null}
            </button>
          ))
        ) : (
          <p className="kiosk-note">
            {res.kind === 'none'
              ? 'No one by that name. Check the spelling, or try your last name.'
              : res.kind === 'many'
                ? 'Lots of people match. Type more of your name, for example first and last.'
                : res.kind === 'paused'
                  ? 'Name search is paused at this kiosk. Scan your QR code from the KGC app, or see the registration desk.'
                  : res.kind === 'busy'
                  ? 'This kiosk is busy. Please wait a moment, or see the registration desk.'
                  : res.kind === 'short'
                    ? 'Type at least 3 letters.'
                    : 'Something went wrong. Please see the registration desk.'}
          </p>
        )}
      </div>
      <button type="button" className="kiosk-btn ghost" onClick={onBack}>
        Back
      </button>
    </div>
  );
}

function Confirm({
  display,
  company,
  presetEmail,
  onBack,
  onSubmit,
}: {
  display: string;
  company?: string;
  presetEmail?: string;
  onBack: () => void;
  /** Null when the screen has moved on; a number of tries left when the address was wrong. */
  onSubmit: (email: string) => Promise<number | null>;
}) {
  const [email, setEmail] = useState('');
  const [pending, setPending] = useState(false);
  const [left, setLeft] = useState<number | null>(null);

  const send = useCallback(
    async (value: string) => {
      if (!value.trim() || pending) return;
      setPending(true);
      try {
        const r = await onSubmit(value.trim());
        if (r !== null) {
          setLeft(r);
          setEmail('');
        }
      } finally {
        setPending(false);
      }
    },
    [onSubmit, pending],
  );

  // Found by typing the whole address: that address is the confirmation.
  const sentPreset = useRef(false);
  useEffect(() => {
    if (presetEmail && !sentPreset.current) {
      sentPreset.current = true;
      void send(presetEmail);
    }
  }, [presetEmail, send]);

  return (
    <form
      className="kiosk-col"
      onSubmit={(e) => {
        e.preventDefault();
        void send(email);
      }}
    >
      <h1 className="kiosk-h1">Hi {display}</h1>
      {company ? <p className="kiosk-lead">{company}</p> : null}
      <label htmlFor="kiosk-email" className="kiosk-label">
        To confirm it is you, type the email address your ticket was sent to.
      </label>
      <input
        id="kiosk-email"
        className="kiosk-input"
        type="email"
        inputMode="email"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        placeholder="name@example.com"
        autoFocus={!presetEmail}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
        maxLength={200}
      />
      {left !== null ? (
        <p className="kiosk-warn" role="alert">
          That is not the address on this ticket. {left === 1 ? '1 try left.' : `${left} tries left.`}
        </p>
      ) : null}
      <div className="kiosk-row">
        <button type="button" className="kiosk-btn ghost" onClick={onBack}>
          Not me
        </button>
        <button type="submit" className="kiosk-btn" disabled={pending || !email.trim()}>
          {pending ? 'Checking…' : 'Check me in'}
        </button>
      </div>
    </form>
  );
}

const DESK: Record<Extract<KioskOutcome, { kind: 'desk' }>['reason'], string> = {
  unknown: 'We could not find that ticket.',
  cancelled: 'This ticket is not active.',
  locked: 'We could not confirm it is you.',
  busy: 'This kiosk is busy right now.',
  expired: 'That took a little too long.',
  error: 'Something went wrong.',
};

function Result({ outcome, layout, onDone }: { outcome: KioskOutcome; layout: BadgeCardLayout; onDone: () => void }) {
  const badge = outcome.kind === 'welcome' ? outcome.badge : undefined;
  const [printed, setPrinted] = useState(!badge);

  // Print once the badge is on the page, then start the clock back to the start.
  useEffect(() => {
    if (!badge) return;
    const raf = window.requestAnimationFrame(() => {
      window.setTimeout(() => {
        window.print();
        setPrinted(true);
      }, 50);
    });
    return () => window.cancelAnimationFrame(raf);
  }, [badge]);

  useEffect(() => {
    if (!printed) return;
    const t = window.setTimeout(onDone, RESULT_MS);
    return () => window.clearTimeout(t);
  }, [printed, onDone]);

  return (
    <div className="kiosk-center">
      {outcome.kind === 'welcome' ? (
        <>
          <div className="kiosk-tick ok" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="64" height="64"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </div>
          <h1 className="kiosk-h1 big">Welcome, {outcome.firstName}!</h1>
          <p className="kiosk-lead">You are checked in.{badge ? ' Your badge is printing.' : ''}</p>
          {outcome.seeDesk === 'consent' ? (
            <p className="kiosk-warn">Please stop at the registration desk: there is a form for you to sign.</p>
          ) : outcome.seeDesk === 'workshops-only' ? (
            <p className="kiosk-warn">Your ticket is for the workshops. Please ask at the desk where to go.</p>
          ) : null}
        </>
      ) : outcome.kind === 'already' ? (
        <>
          <div className="kiosk-tick ok" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="64" height="64"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </div>
          <h1 className="kiosk-h1">You are already checked in, {outcome.firstName}.</h1>
          <p className="kiosk-lead">Need a badge? Please see the registration desk.</p>
        </>
      ) : outcome.kind === 'desk' ? (
        <>
          <div className="kiosk-tick stop" aria-hidden="true">!</div>
          <h1 className="kiosk-h1">{DESK[outcome.reason]}</h1>
          <p className="kiosk-lead">Please see the registration desk. They will check you in.</p>
        </>
      ) : null}
      <button type="button" className="kiosk-btn" onClick={onDone}>
        Done
      </button>
      {badge && typeof document !== 'undefined'
        ? createPortal(
            <div className="badge-print">
              <BadgeCard badge={badge} layout={layout} />
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}

function Staff({ onBack, onSignedOut }: { onBack: () => void; onSignedOut: () => void }) {
  const [pin, setPin] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const submit = async () => {
    if (pin.length < 4 || pending) return;
    setPending(true);
    try {
      const r: ExitResult = await kioskExitAction(pin);
      // Success redirects to the dashboard and never returns here.
      if ('kind' in r) return onSignedOut();
      setPin('');
      setMsg(r.locked ? 'Too many wrong PINs. The exit is locked for 15 minutes. The kiosk keeps working.' : `Wrong PIN. ${r.left} ${r.left === 1 ? 'try' : 'tries'} left.`);
    } catch {
      // The redirect on success surfaces here in some browsers; nothing to do.
    } finally {
      setPending(false);
    }
  };

  const key = (d: string) => setPin((p) => (p + d).slice(0, 8));

  return (
    <div className="kiosk-center">
      <h1 className="kiosk-h1">Staff</h1>
      <p className="kiosk-lead">Enter the PIN to leave the kiosk.</p>
      <div className="kiosk-pin" aria-label="PIN entered">
        {pin.replace(/./g, '•') || ' '}
      </div>
      {msg ? <p className="kiosk-warn" role="alert">{msg}</p> : null}
      <div className="kiosk-pad">
        {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
          <button key={d} type="button" className="kiosk-key" onClick={() => key(d)}>
            {d}
          </button>
        ))}
        <button type="button" className="kiosk-key" onClick={() => setPin((p) => p.slice(0, -1))} aria-label="Delete">
          ⌫
        </button>
        <button type="button" className="kiosk-key" onClick={() => key('0')}>
          0
        </button>
        <button type="button" className="kiosk-key go" onClick={() => void submit()} disabled={pending || pin.length < 4}>
          OK
        </button>
      </div>
      <div className="kiosk-row">
        <button type="button" className="kiosk-btn ghost" onClick={onBack}>
          Back
        </button>
        <button
          type="button"
          className="kiosk-btn ghost"
          onClick={() => void document.documentElement.requestFullscreen?.().catch(() => {})}
        >
          Full screen
        </button>
      </div>
    </div>
  );
}

const KIOSK_CSS = `
.kiosk { background: #263759; color: #fff; display: flex; flex-direction: column; min-height: 100vh;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
  -webkit-user-select: none; user-select: none; touch-action: manipulation; }
.kiosk-top { align-items: center; display: flex; justify-content: space-between; padding: 24px 36px; }
.kiosk-logo { height: 44px; width: auto; }
.kiosk-station { font-size: 15px; opacity: .7; }
.kiosk-stage { display: flex; flex: 1 1 auto; justify-content: center; padding: 12px 24px 24px; }
.kiosk-center, .kiosk-col { align-items: center; display: flex; flex-direction: column; gap: 20px;
  justify-content: center; max-width: 900px; text-align: center; width: 100%; }
.kiosk-col { justify-content: flex-start; max-width: 720px; padding-top: 4vh; }
.kiosk-h1 { font-size: clamp(30px, 4.4vw, 52px); font-weight: 700; line-height: 1.12; margin: 0; }
.kiosk-h1.big { font-size: clamp(40px, 6vw, 72px); }
.kiosk-lead { font-size: clamp(18px, 2.2vw, 26px); margin: 0; opacity: .85; }
.kiosk-note { font-size: 20px; margin: 8px 0; opacity: .8; }
.kiosk-warn { background: #F68621; border-radius: 10px; color: #1a1a1a; font-size: 20px; font-weight: 600; margin: 0; padding: 14px 20px; }
.kiosk-label { font-size: 20px; line-height: 1.4; max-width: 620px; }
.kiosk-choices { display: grid; gap: 24px; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); margin-top: 16px; width: 100%; }
.kiosk-choice { align-items: center; background: #fff; border: 0; border-radius: 20px; color: #263759; cursor: pointer;
  display: flex; flex-direction: column; gap: 8px; min-height: 240px; padding: 28px; }
.kiosk-choice:active { transform: scale(.98); }
.kiosk-choice-icon { font-size: 64px; line-height: 1; color: #F68621; }
.kiosk-choice-title { font-size: 30px; font-weight: 700; }
.kiosk-choice-sub { font-size: 18px; opacity: .7; }
.kiosk-input { background: #fff; border: 3px solid transparent; border-radius: 14px; box-sizing: border-box; color: #111;
  font-size: 30px; min-height: 76px; padding: 0 24px; width: 100%; -webkit-user-select: text; user-select: text; }
.kiosk-input:focus { border-color: #F68621; outline: none; }
.kiosk-results { display: flex; flex-direction: column; gap: 12px; min-height: 120px; width: 100%; }
.kiosk-person { align-items: baseline; background: rgba(255,255,255,.1); border: 2px solid rgba(255,255,255,.25); border-radius: 14px;
  color: #fff; cursor: pointer; display: flex; gap: 16px; min-height: 76px; padding: 0 24px; text-align: left; }
.kiosk-person:active { background: rgba(255,255,255,.2); }
.kiosk-person-name { align-self: center; font-size: 28px; font-weight: 700; }
.kiosk-person-co { align-self: center; font-size: 20px; opacity: .75; }
.kiosk-row { display: flex; flex-wrap: wrap; gap: 16px; justify-content: center; }
.kiosk-btn { background: #F68621; border: 0; border-radius: 14px; color: #1a1a1a; cursor: pointer; font-size: 24px; font-weight: 700;
  min-height: 68px; min-width: 200px; padding: 0 32px; }
.kiosk-btn:disabled { opacity: .5; }
.kiosk-btn.ghost { background: transparent; border: 2px solid rgba(255,255,255,.5); color: #fff; }
.kiosk-camera { aspect-ratio: 4 / 3; background: #000; border-radius: 18px; max-width: 560px; overflow: hidden; width: 100%; }
.kiosk-camera video { height: 100%; object-fit: cover; transform: scaleX(-1); width: 100%; }
.kiosk-tick { align-items: center; border-radius: 50%; display: flex; font-size: 64px; font-weight: 700; height: 120px;
  justify-content: center; width: 120px; }
.kiosk-tick.ok { background: #2E7D4F; }
.kiosk-tick.stop { background: #F68621; color: #1a1a1a; }
.kiosk-pin { font-size: 44px; letter-spacing: 12px; min-height: 56px; }
.kiosk-pad { display: grid; gap: 14px; grid-template-columns: repeat(3, 96px); }
.kiosk-key { background: rgba(255,255,255,.12); border: 0; border-radius: 16px; color: #fff; cursor: pointer; font-size: 32px; height: 84px; }
.kiosk-key.go { background: #F68621; color: #1a1a1a; font-weight: 700; }
.kiosk-key:disabled { opacity: .4; }
.kiosk-foot { align-items: center; display: flex; font-size: 14px; justify-content: space-between; opacity: .7; padding: 14px 24px; }
.kiosk-staff { background: transparent; border: 1px solid rgba(255,255,255,.35); border-radius: 8px; color: #fff; cursor: pointer;
  font-size: 13px; min-height: 36px; padding: 0 14px; }
@media print { .kiosk { display: none !important; } }
`;
