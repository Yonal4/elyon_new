import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

interface FirebaseAppletConfig {
  projectId: string;
  firestoreDatabaseId?: string;
  storageBucket?: string;
}

function loadFirebaseConfig(): FirebaseAppletConfig {
  const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  if (fs.existsSync(cfgPath)) {
    const raw = JSON.parse(fs.readFileSync(cfgPath, 'utf-8')) as FirebaseAppletConfig;
    if (raw.projectId) return raw;
  }
  return {
    projectId: process.env.FIREBASE_PROJECT_ID || '',
    firestoreDatabaseId: process.env.FIREBASE_DATABASE_ID,
    storageBucket: process.env.FIREBASE_STORAGE_BUCKET,
  };
}

function sanitizePublicBaseUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return '';
    }
    return parsed.toString().replace(/\/+$/, '');
  } catch {
    return '';
  }
}

const firebaseConfig = loadFirebaseConfig();
const fallbackSigningSecret = crypto.randomBytes(32).toString('hex');

const defaultAdmins = ['teckyo987@gmail.com'];
const extraAdmins = (process.env.ADMIN_EMAILS || '')
  .split(',')
  .map((s) => s.trim().toLowerCase())
  .filter(Boolean);

export const env = {
  port: Number(process.env.PORT || 3000),
  nodeEnv: process.env.NODE_ENV || 'development',
  isProd: process.env.NODE_ENV === 'production',
  appUrl: (process.env.APP_URL || '').replace(/\/$/, ''),
  allowedOrigins: (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  firebase: firebaseConfig,
  adminEmails: new Set<string>([...defaultAdmins, ...extraAdmins]),
  sessionSigningSecret: process.env.SESSION_SIGNING_SECRET || fallbackSigningSecret,
  r2: {
    accountId: (process.env.R2_ACCOUNT_ID || '').trim(),
    accessKeyId: (process.env.R2_ACCESS_KEY_ID || '').trim(),
    secretAccessKey: (process.env.R2_SECRET_ACCESS_KEY || '').trim(),
    bucketName: (process.env.R2_BUCKET_NAME || '').trim(),
    publicBaseUrl: sanitizePublicBaseUrl(process.env.R2_PUBLIC_BASE_URL || ''),
  },
  d1: {
    accountId: (process.env.CLOUDFLARE_ACCOUNT_ID || process.env.R2_ACCOUNT_ID || '').trim(),
    databaseId: (process.env.CLOUDFLARE_D1_DATABASE_ID || process.env.D1_DATABASE_ID || '').trim(),
    apiToken: (process.env.CLOUDFLARE_API_TOKEN || '').trim(),
    localPath: (process.env.D1_LOCAL_PATH || '').trim(),
  },
  payment: {
    provider: (process.env.PAYMENT_PROVIDER || 'none').toLowerCase(),
    sandbox: process.env.PAYMENT_SANDBOX !== 'false',
    payhereMerchantId: process.env.PAYHERE_MERCHANT_ID || '',
    payhereMerchantSecret: process.env.PAYHERE_MERCHANT_SECRET || '',
    stripeSecretKey: process.env.STRIPE_SECRET_KEY || '',
    stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET || '',
    customApiBaseUrl: process.env.PAYMENT_API_BASE_URL || '',
    customSecretKey: process.env.PAYMENT_SECRET_KEY || '',
    customWebhookSecret: process.env.PAYMENT_WEBHOOK_SECRET || '',
  },
};
