import { Router } from 'express';
import { z } from 'zod';
import { env } from '../config/env';
import { isD1RemoteConfigured } from '../db/d1';
import { commerceRepo } from '../db/repositories/commerceRepo';
import { strictLimiter } from '../middleware/security';
import { getActivePaymentAdapter } from '../payments/registry';
import { r2Storage } from '../services/r2Storage';

export const publicRouter = Router();

const contactSchema = z.object({
  name: z.string().min(1, 'Name is required').max(120),
  email: z.string().email('Enter a valid email address').max(254),
  topic: z.string().min(1).max(80),
  message: z.string().min(10, 'Please write a little more').max(4000),
});

const newsletterSchema = z.object({
  email: z.string().email('Enter a valid email address').max(254),
});

publicRouter.get('/health', (_req, res) => {
  const adapter = getActivePaymentAdapter();
  res.json({
    ok: true,
    mode: 'cloudflare-d1-hybrid',
    database: isD1RemoteConfigured() ? 'cloudflare_d1' : 'local_sqlite',
    firebaseAuthProjectId: env.firebase.projectId || null,
    paymentProvider: adapter && adapter.isConfigured() ? adapter.name : 'unconfigured',
    mediaStorage: r2Storage.isConfigured() ? 'cloudflare_r2' : 'unconfigured',
  });
});

publicRouter.post('/contact', strictLimiter, async (req, res) => {
  const parsed = contactSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(422).json({
      code: 'validation_error',
      message: 'Please check your message fields.',
      fields: Object.fromEntries(parsed.error.issues.map((i) => [i.path.join('.') || 'form', i.message])),
    });
    return;
  }
  await commerceRepo.saveContactMessage(parsed.data);
  res.status(204).end();
});

publicRouter.post('/newsletter', strictLimiter, async (req, res) => {
  const parsed = newsletterSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(422).json({
      code: 'validation_error',
      message: 'Enter a valid email address.',
      fields: { email: 'Enter a valid email address' },
    });
    return;
  }
  await commerceRepo.subscribeNewsletter(parsed.data.email);
  res.status(204).end();
});
