'use client';

import { useRef, useState, type ChangeEvent } from 'react';
import { removeLogoAction, uploadLogoAction } from './actions';

/**
 * The sponsor's logo. Uploaded on its own, the moment a file is picked, and
 * stored on the draft straight away, so the main form never carries a file and
 * a refused save cannot lose an upload.
 *
 * The server checks the bytes and the size; this only saves a wasted upload.
 * A file over the cap is redrawn smaller first, as a PNG so a transparent logo
 * stays transparent.
 */

const TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_EDGE = 1600;

async function shrink(file: File): Promise<Blob> {
  if (file.size <= MAX_BYTES) return file;
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return file;
  }
  const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) return file;
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  return blob && blob.size < file.size ? blob : file;
}

type Status = { kind: 'idle' } | { kind: 'busy' } | { kind: 'done'; message: string } | { kind: 'error'; message: string };

export function LogoField({ token, initialUrl }: { token: string; initialUrl: string }) {
  const [url, setUrl] = useState(initialUrl);
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const fileRef = useRef<HTMLInputElement>(null);

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!TYPES.includes(file.type)) {
      setStatus({ kind: 'error', message: 'That file is not a PNG, JPEG, WebP or GIF image.' });
      return;
    }
    setStatus({ kind: 'busy' });
    try {
      const blob = await shrink(file);
      if (blob.size > MAX_BYTES) {
        setStatus({ kind: 'error', message: 'That image is over 2 MB. Pick a smaller one.' });
        return;
      }
      const body = new FormData();
      body.set('token', token);
      body.set('file', blob, blob === file ? file.name : 'logo.png');
      const result = await uploadLogoAction(body);
      if (!result.ok || !result.logoURL) {
        setStatus({ kind: 'error', message: result.message });
        return;
      }
      setUrl(result.logoURL);
      setStatus({ kind: 'done', message: 'Logo uploaded. It is saved with your draft.' });
    } catch {
      setStatus({ kind: 'error', message: 'That logo did not upload. Check your connection and try again.' });
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const onRemove = async () => {
    setStatus({ kind: 'busy' });
    const result = await removeLogoAction(token);
    if (result.ok) {
      setUrl('');
      setStatus({ kind: 'done', message: result.message });
    } else {
      setStatus({ kind: 'error', message: result.message });
    }
  };

  return (
    <div className="field">
      <label htmlFor="logoFile">Logo</label>
      {url ? (
        // eslint-disable-next-line @next/next/no-img-element -- a Storage URL at its own size
        <img
          src={url}
          alt="Your logo"
          style={{ display: 'block', maxWidth: 240, maxHeight: 120, objectFit: 'contain', marginBottom: 10, background: '#f1f1f1', padding: 8, borderRadius: 8 }}
        />
      ) : null}
      <input
        ref={fileRef}
        id="logoFile"
        type="file"
        accept={TYPES.join(',')}
        onChange={onFile}
        disabled={status.kind === 'busy'}
      />
      <p className="hint" role="status" aria-live="polite">
        {status.kind === 'busy'
          ? 'Uploading...'
          : status.kind === 'done'
            ? status.message
            : 'PNG, JPEG, WebP or GIF, up to 2 MB. A transparent PNG works best.'}
      </p>
      {status.kind === 'error' ? (
        <p className="hint" role="alert" style={{ color: '#991b1b' }}>
          {status.message}
        </p>
      ) : null}
      {url ? (
        <button type="button" className="btn btn-outline btn-sm" onClick={() => void onRemove()} disabled={status.kind === 'busy'}>
          Remove logo
        </button>
      ) : null}
    </div>
  );
}
