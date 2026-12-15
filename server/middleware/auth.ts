import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { env } from '../config/env';
import { usersRepo } from '../db/repositories/usersRepo';

export interface VerifiedUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  role: 'customer' | 'admin';
  inEnvAllowlist: boolean;
  inD1Admins: boolean;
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

async function checkD1AdminRecord(uid: string, email: string): Promise<boolean> {
  if (!uid) return false;
  const cacheKey = `${uid}:${email}`;
  const cached = adminDocCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.exists;
  }

  try {
    const exists = await usersRepo.isAdminUid(uid, email);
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
): Promise<{
  role: 'customer' | 'admin';
  inEnvAllowlist: boolean;
  inD1Admins: boolean;
}> {
  const cleanEmail = email.toLowerCase();
  const inEnvAllowlist = emailVerified && env.adminEmails.has(cleanEmail);
  const inD1Admins = emailVerified ? await checkD1AdminRecord(uid, cleanEmail) : false;

  return {
    role: inEnvAllowlist || inD1Admins ? 'admin' : 'customer',
    inEnvAllowlist,
    inD1Admins,
  };
}

type TokenVerifier = (token: string) => Promise<{ uid: string; email?: string; email_verified?: boolean }>;
let customTokenVerifier: TokenVerifier | null = null;

export function setTokenVerifierForTesting(verifier: TokenVerifier | null): void {
  if (process.env.NODE_ENV !== 'test') {
    throw new Error('setTokenVerifierForTesting can only be used in test mode.');
  }
  customTokenVerifier = verifier;
}

export function clearAdminRoleCache(): void {
  adminDocCache.clear();
}

export async function verifyBearerToken(
  headerValue?: string,
): Promise<{ user: VerifiedUser; token: string } | null> {
  if (!headerValue || !headerValue.startsWith('Bearer ')) return null;
  const token = headerValue.slice('Bearer '.length).trim();
  if (!token) return null;

  const decoded =
    process.env.NODE_ENV === 'test' && customTokenVerifier
      ? await customTokenVerifier(token)
      : await getFirebaseAdminAuth().verifyIdToken(token);
  const email = (decoded.email || '').toLowerCase();
  const emailVerified = Boolean(decoded.email_verified);
  const resolved = await resolveServerRole(decoded.uid, email, emailVerified);
  return {
    token,
    user: {
      uid: decoded.uid,
      email,
      emailVerified,
      role: resolved.role,
      inEnvAllowlist: resolved.inEnvAllowlist,
      inD1Admins: resolved.inD1Admins,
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
