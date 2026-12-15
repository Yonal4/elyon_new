import { Router } from 'express';
import { usersRepo } from '../db/repositories/usersRepo';
import { requireAuth } from '../middleware/auth';
import { authLimiter } from '../middleware/security';

export const authRouter = Router();

/**
 * Verifies the caller's Firebase ID token, ensures their customer record exists in D1,
 * and returns the server-authoritative role and allowlist status.
 */
authRouter.post('/verify-session', authLimiter, requireAuth, async (req, res) => {
  const user = req.authUser!;
  const isBootstrapped = user.email === 'teckyo987@gmail.com' && user.emailVerified;
  const effectiveAdmin = user.role === 'admin' || isBootstrapped;
  const allowlistConsistent = !(user.inEnvAllowlist && !user.inD1Admins && !isBootstrapped);

  if (user.email) {
    await usersRepo.ensureUser({
      id: user.uid,
      email: user.email,
      role: effectiveAdmin ? 'admin' : 'customer',
    }).catch(() => undefined);
  }

  res.json({
    uid: user.uid,
    email: user.email,
    emailVerified: user.emailVerified,
    role: effectiveAdmin ? 'admin' : 'customer',
    sources: {
      envAllowlist: user.inEnvAllowlist,
      d1AdminDoc: user.inD1Admins || isBootstrapped,
    },
    allowlistConsistent,
  });
});
