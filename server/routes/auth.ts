import { Router } from 'express';
import { requireAuth } from '../middleware/auth';
import { authLimiter } from '../middleware/security';

export const authRouter = Router();

/**
 * Verifies the caller's Firebase ID token and returns the server-authoritative role
 * along with ADMIN_EMAILS / Firestore /admins allowlist consistency status.
 */
authRouter.post('/verify-session', authLimiter, requireAuth, (req, res) => {
  const user = req.authUser!;
  const isBootstrapped = user.email === 'teckyo987@gmail.com' && user.emailVerified;
  const allowlistConsistent = !(user.inEnvAllowlist && !user.inFirestoreAdmins && !isBootstrapped);

  res.json({
    uid: user.uid,
    email: user.email,
    emailVerified: user.emailVerified,
    role: user.role,
    sources: {
      envAllowlist: user.inEnvAllowlist,
      firestoreAdminDoc: user.inFirestoreAdmins || isBootstrapped,
    },
    allowlistConsistent,
  });
});
