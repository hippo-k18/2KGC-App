import { EVENT_ID, type PushMessage } from '@kgc/shared';
import { messagePush } from '@kgc/scripts/src/lib/push/message';
import type { FcmSender } from '@kgc/scripts/src/lib/push/send';
import { getMessaging } from 'firebase-admin/messaging';
import { NextResponse, type NextRequest } from 'next/server';

import { corsHeaders } from '@/lib/auth-cors';
import { recordError } from '@/lib/errors';
import { adminAuth, db } from '@/lib/firestore';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `POST /api/push/message` (T562): the attendee app calls this right after a
 * direct message lands, with `Authorization: Bearer <Firebase ID token>` and
 * `{ threadId, messageId }`. The push goes to the other participant's phones.
 *
 * Nothing in the body is trusted beyond naming the message: who may push,
 * to whom and with what words is all read back from Firestore in
 * `@kgc/scripts/src/lib/push/message.ts`, which also makes a repeat call for
 * the same message a no-op. With no APNs key configured it answers 200 and
 * logs what it would have sent.
 */

const fcm: FcmSender = async (tokens: string[], msg: PushMessage) => {
  const res = await getMessaging().sendEach(
    tokens.map((token) => ({
      token,
      notification: { title: msg.title, body: msg.body },
      data: { href: msg.href, category: msg.category },
      android: { priority: 'high' as const },
    })),
  );
  return res.responses.map((r) => r.error?.code);
};

export async function OPTIONS(req: NextRequest) {
  return new NextResponse(null, { status: 204, headers: corsHeaders(req.headers.get('origin')) });
}

export async function POST(req: NextRequest) {
  // `corsHeaders` already says no-store; named here too so this route does
  // not depend on that helper for it (T595, from T576).
  const cors = { ...corsHeaders(req.headers.get('origin')), 'Cache-Control': 'no-store, max-age=0' };
  const fail = (status: number, error: string) => NextResponse.json({ error }, { status, headers: cors });

  const bearer = req.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!bearer) return fail(401, 'unauthenticated');
  let uid: string;
  try {
    const token = await adminAuth().verifyIdToken(bearer);
    // The same gate as every app write: the ticket claim.
    if (token.registered !== true) return fail(403, 'permission-denied');
    uid = token.uid;
  } catch {
    return fail(401, 'unauthenticated');
  }

  let body: { threadId?: unknown; messageId?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return fail(400, 'invalid-argument');
  }

  try {
    const onEmulator = Boolean(process.env.FIRESTORE_EMULATOR_HOST);
    const r = await messagePush(db(), {
      eventId: EVENT_ID,
      callerUid: uid,
      threadId: body.threadId,
      messageId: body.messageId,
      ...(onEmulator ? { apns: null, fcm: null } : { fcm }),
    });
    if (!r.ok) return fail(r.status, r.error);
    return NextResponse.json({ ok: true, sent: r.outcome?.sent ?? 0 }, { headers: cors });
  } catch (err) {
    await recordError('push.message', err, { path: 'threads', id: String(body.threadId ?? '') });
    return fail(500, 'internal');
  }
}
