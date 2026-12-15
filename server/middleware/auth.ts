import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { env } from '../config/env';
import { getFirestoreDocWithToken } from '../services/firestoreRest';

export interface VerifiedUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  role: 'customer' | 'admin';
  inEnvAllowlist: boolean;
  inFirestoreAdmins: boolean;
}

declare global {
  namespace Express {
    interface Request {
      authUser?: VerifiedUser;
      authToken?: string;
      rawBody?: Buffer;
    }
  }
}

const adminDocCache = new Map<string, { exists: boolean; expiresAt: number }>();

function getFirebaseAdminAuth() {
  if (!env.firebase.projectId) {
    throw new Error('Firebase projectId is not configured.');
  }
  const app = getApps().length
    ? getApp()
    : initializeApp({ projectId: env.firebase.projectId });
  return getAuth(app);
}

async function checkFirestoreAdminDoc(uid: string, email: string, idToken: string): Promise<boolean> {
  if (!uid || !idToken || !env.firebase.projectId) return false;
  const cacheKey = `${uid}:${email}`;
  const cached = adminDocCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.exists;
  }

  try {
    const doc = await getFirestoreDocWithToken<{ uid?: string; email?: string }>(`admins/${uid}`, idToken);
    const exists = Boolean(
      doc &&
        doc.uid === uid &&
        (!doc.email || doc.email.toLowerCase() === email.toLowerCase()),
    );
    adminDocCache.set(cacheKey, { exists, expiresAt: Date.now() + 60_000 });
    return exists;
  } catch {
    return false;
  }
}

export async function resolveServerRole(
  uid: string,
  email: string,
  emailVerified: boolean,
  idToken?: string,
): Promise<{
  role: 'customer' | 'admin';
  inEnvAllowlist: boolean;
  inFirestoreAdmins: boolean;
}> {
  const cleanEmail = email.toLowerCase();
  const inEnvAllowlist = emailVerified && env.adminEmails.has(cleanEmail);
  const inFirestoreAdmins =
    emailVerified && idToken ? await checkFirestoreAdminDoc(uid, cleanEmail, idToken) : false;

  return {
    role: inEnvAllowlist || inFirestoreAdmins ? 'admin' : 'customer',
    inEnvAllowlist,
    inFirestoreAdmins,
  };
}

export async function verifyBearerToken(
  headerValue?: string,
): Promise<{ user: VerifiedUser; token: string } | null> {
  if (!headerValue || !headerValue.startsWith('Bearer ')) return null;
  const token = headerValue.slice('Bearer '.length).trim();
  if (!token) return null;

  const decoded = await getFirebaseAdminAuth().verifyIdToken(token);
  const email = (decoded.email || '').toLowerCase();
  const emailVerified = Boolean(decoded.email_verified);
  const resolved = await resolveServerRole(decoded.uid, email, emailVerified, token);
  return {
    token,
    user: {
      uid: decoded.uid,
      email,
      emailVerified,
      role: resolved.role,
      inEnvAllowlist: resolved.inEnvAllowlist,
      inFirestoreAdmins: resolved.inFirestoreAdmins,
    },
  };
}

export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  try {
    const verified = await verifyBearerToken(req.headers.authorization);
    if (!verified) {
      res.status(401).json({ code: 'unauthenticated', message: 'Please sign in to continue.' });
      return;
    }
    req.authUser = verified.user;
    req.authToken = verified.token;
    next();
  } catch {
    res.status(401).json({ code: 'unauthenticated', message: 'Your session has expired. Please sign in again.' });
  }
}

export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  if (!req.authUser) {
    res.status(401).json({ code: 'unauthenticated', message: 'Please sign in to continue.' });
    return;
  }
  if (req.authUser.role !== 'admin') {
    res.status(403).json({ code: 'forbidden', message: 'Administrator access required.' });
    return;
  }
  next();
}

export function signOrderToken(orderId: string, ownerUid: string): string {
  return crypto
    .createHmac('sha256', env.sessionSigningSecret)
    .update(`${orderId}:${ownerUid}`)
    .digest('hex');
}
