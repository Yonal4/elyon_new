import {
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile as fbUpdateProfile,
  type User as FirebaseUser,
} from 'firebase/auth';
import { auth } from '@/lib/firebase';
import { ApiError } from '@/services/api/http';
import { apiRequest } from './helpers';
import type { AuthService } from '@/services/interfaces';
import type { Address, AuthSession, Customer, LoginRequest, RegisterRequest } from '@/types/models';

const GUEST_CART_KEY = 'ev.guest.cart';

function mapAuthError(err: unknown): ApiError {
  if (err instanceof ApiError) return err;
  const code = (err as { code?: string })?.code ?? '';
  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/user-not-found':
    case 'auth/wrong-password':
      return new ApiError(401, {
        code: 'invalid_credentials',
        message: 'The email or password you entered is incorrect.',
      });
    case 'auth/email-already-in-use':
      return new ApiError(409, {
        code: 'email_taken',
        message: 'An account with this email already exists.',
        fields: { email: 'Email already in use' },
      });
    case 'auth/weak-password':
      return new ApiError(422, {
        code: 'weak_password',
        message: 'Password must be at least 10 characters.',
        fields: { password: 'Use at least 10 characters' },
      });
    case 'auth/too-many-requests':
      return new ApiError(429, {
        code: 'rate_limited',
        message: 'Too many attempts. Please wait a few minutes and try again.',
      });
    case 'auth/operation-not-allowed':
      return new ApiError(503, {
        code: 'auth_provider_not_enabled',
        message: 'Email/Password sign-in is not yet enabled in Firebase Authentication Console.',
      });
    case 'auth/popup-closed-by-user':
      return new ApiError(400, {
        code: 'popup_closed',
        message: 'Sign-in window was closed before completing.',
      });
    case 'auth/unauthorized-domain':
      return new ApiError(403, {
        code: 'unauthorized_domain',
        message: 'This domain is not authorized in Firebase Authentication for the active project.',
      });
    default:
      return new ApiError(500, {
        code: 'auth_error',
        message: err instanceof Error ? err.message : 'Unable to authenticate.',
      });
  }
}

async function syncServerProfile(
  defaults?: { firstName?: string; lastName?: string; marketingOptIn?: boolean },
): Promise<Customer> {
  await apiRequest<{ role: 'customer' | 'admin' }>('POST', '/auth/verify-session', {
    body: {},
    requireAuthToken: true,
  });

  if (defaults && (defaults.firstName || defaults.lastName || defaults.marketingOptIn !== undefined)) {
    return apiRequest<Customer>('PATCH', '/account/profile', {
      body: {
        ...(defaults.firstName ? { firstName: defaults.firstName } : {}),
        ...(defaults.lastName ? { lastName: defaults.lastName } : {}),
        ...(defaults.marketingOptIn !== undefined ? { marketingOptIn: defaults.marketingOptIn } : {}),
      },
      requireAuthToken: true,
    });
  }

  return apiRequest<Customer>('GET', '/account/profile', { requireAuthToken: true });
}

async function mergeGuestCartOnSignIn(): Promise<void> {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(GUEST_CART_KEY);
  } catch {
    return;
  }
  if (!raw) return;

  try {
    const guest = JSON.parse(raw) as {
      items?: Array<{ variantId: string; quantity: number }>;
      discountCode?: string;
    };
    const guestItems = Array.isArray(guest.items)
      ? guest.items
          .filter((i) => i && typeof i.variantId === 'string' && typeof i.quantity === 'number' && i.quantity > 0)
          .map((i) => ({ variantId: i.variantId, quantity: Math.floor(i.quantity) }))
      : [];
    if (guestItems.length === 0 && !guest.discountCode) return;

    await apiRequest('POST', '/cart/merge', {
      body: { items: guestItems, discountCode: guest.discountCode },
      requireAuthToken: true,
    });
    localStorage.removeItem(GUEST_CART_KEY);
  } catch {
    /* non-fatal guest cart merge error */
  }
}

async function buildSession(fbUser: FirebaseUser, customer: Customer): Promise<AuthSession> {
  const token = await fbUser.getIdToken();
  return {
    user: customer,
    token,
    expiresAt: new Date(Date.now() + 3600 * 1000).toISOString(),
  };
}

export async function signInWithGooglePopupD1(): Promise<AuthSession> {
  try {
    const provider = new GoogleAuthProvider();
    const cred = await signInWithPopup(auth, provider);
    const displayParts = (cred.user.displayName || '').trim().split(/\s+/);
    const customer = await syncServerProfile({
      firstName: displayParts[0] || undefined,
      lastName: displayParts.slice(1).join(' ') || undefined,
    });
    await mergeGuestCartOnSignIn();
    return buildSession(cred.user, customer);
  } catch (err) {
    throw mapAuthError(err);
  }
}

export const d1AuthService: AuthService = {
  async login(req: LoginRequest): Promise<AuthSession> {
    try {
      const cred = await signInWithEmailAndPassword(auth, req.email.trim(), req.password);
      const customer = await syncServerProfile();
      await mergeGuestCartOnSignIn();
      return buildSession(cred.user, customer);
    } catch (err) {
      throw mapAuthError(err);
    }
  },

  async loginWithGoogle(): Promise<AuthSession> {
    return signInWithGooglePopupD1();
  },

  async register(req: RegisterRequest): Promise<AuthSession> {
    if (req.password.length < 10) {
      throw new ApiError(422, {
        code: 'weak_password',
        message: 'Use at least 10 characters.',
        fields: { password: 'Use at least 10 characters' },
      });
    }
    try {
      const cred = await createUserWithEmailAndPassword(auth, req.email.trim(), req.password);
      await fbUpdateProfile(cred.user, {
        displayName: `${req.firstName.trim()} ${req.lastName.trim()}`.trim(),
      });
      void sendEmailVerification(cred.user).catch(() => {});
      const customer = await syncServerProfile({
        firstName: req.firstName.trim(),
        lastName: req.lastName.trim(),
        marketingOptIn: req.marketingOptIn,
      });
      await mergeGuestCartOnSignIn();
      return buildSession(cred.user, customer);
    } catch (err) {
      throw mapAuthError(err);
    }
  },

  async logout(): Promise<void> {
    await signOut(auth);
  },

  async getSession(): Promise<AuthSession | null> {
    await auth.authStateReady();
    const fbUser = auth.currentUser;
    if (!fbUser) return null;
    try {
      const customer = await syncServerProfile();
      return buildSession(fbUser, customer);
    } catch {
      return null;
    }
  },

  async updateProfile(patch): Promise<Customer> {
    if (!auth.currentUser) {
      throw new ApiError(401, { code: 'unauthenticated', message: 'Please sign in to continue.' });
    }
    return apiRequest<Customer>('PATCH', '/account/profile', {
      body: patch,
      requireAuthToken: true,
    });
  },

  async saveAddress(address: Address): Promise<Customer> {
    if (!auth.currentUser) {
      throw new ApiError(401, { code: 'unauthenticated', message: 'Please sign in to continue.' });
    }
    return apiRequest<Customer>('POST', '/account/addresses', {
      body: address,
      requireAuthToken: true,
    });
  },

  async deleteAddress(id: string): Promise<Customer> {
    if (!auth.currentUser) {
      throw new ApiError(401, { code: 'unauthenticated', message: 'Please sign in to continue.' });
    }
    return apiRequest<Customer>('DELETE', `/account/addresses/${encodeURIComponent(id)}`, {
      requireAuthToken: true,
    });
  },

  async requestPasswordReset(email: string): Promise<void> {
    try {
      await sendPasswordResetEmail(auth, email.trim());
    } catch (err) {
      const code = (err as { code?: string })?.code ?? '';
      if (code === 'auth/user-not-found' || code === 'auth/invalid-email') {
        return;
      }
      throw mapAuthError(err);
    }
  },
};
