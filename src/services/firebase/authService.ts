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
import { doc, getDoc, setDoc, updateDoc } from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '@/lib/firebase';
import { ApiError } from '@/services/api/http';
import type { AuthService } from '@/services/interfaces';
import type { Address, AuthSession, Customer, LoginRequest, RegisterRequest } from '@/types/models';
import { apiRequest, makeId, stripUndefined, usd } from './helpers';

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

async function verifyRoleWithServer(fbUser: FirebaseUser): Promise<'customer' | 'admin'> {
  try {
    const token = await fbUser.getIdToken();
    const res = await fetch('/api/v1/auth/verify-session', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: '{}',
    });
    if (!res.ok) return 'customer';
    const data = (await res.json()) as {
      role?: 'customer' | 'admin';
      allowlistConsistent?: boolean;
    };
    if (data.role === 'admin' && data.allowlistConsistent === false) {
      console.warn(
        'Admin allowlist consistency notice: this account is listed in ADMIN_EMAILS on the server, but does not yet have an /admins/' +
          fbUser.uid +
          ' record in Firestore for database writes.',
      );
    }
    return data.role === 'admin' ? 'admin' : 'customer';
  } catch {
    return 'customer';
  }
}

const inFlightProfiles = new Map<string, Promise<Customer>>();

async function ensureCustomerProfile(
  fbUser: FirebaseUser,
  defaults?: { firstName?: string; lastName?: string; marketingOptIn?: boolean },
): Promise<Customer> {
  const existingFlight = inFlightProfiles.get(fbUser.uid);
  if (existingFlight && !defaults) {
    return existingFlight;
  }

  const run = (async (): Promise<Customer> => {
    const path = `users/${fbUser.uid}`;
    const ref = doc(db, 'users', fbUser.uid);
    const serverRole = await verifyRoleWithServer(fbUser);

    let snap;
    try {
      snap = await getDoc(ref);
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, path);
    }

    if (snap.exists()) {
      const existing = snap.data() as Customer;
      if (serverRole === 'admin' && existing.role !== 'admin') {
        return { ...existing, role: 'admin' };
      }
      return existing;
    }

    const displayParts = (fbUser.displayName || '').trim().split(/\s+/);
    const firstName = (defaults?.firstName || displayParts[0] || 'Client').slice(0, 100);
    const lastName = (defaults?.lastName || displayParts.slice(1).join(' ') || 'Member').slice(0, 100);

    const created: Customer = {
      id: fbUser.uid,
      email: (fbUser.email || '').toLowerCase(),
      firstName,
      lastName,
      addresses: [],
      marketingOptIn: Boolean(defaults?.marketingOptIn),
      ordersCount: 0,
      totalSpent: usd(0),
      createdAt: new Date().toISOString(),
      role: 'customer',
    };

    try {
      await setDoc(ref, stripUndefined(created));
    } catch (err) {
      // If a concurrent login/auth listener created the document simultaneously, return it cleanly.
      try {
        const retrySnap = await getDoc(ref);
        if (retrySnap.exists()) {
          const existing = retrySnap.data() as Customer;
          return serverRole === 'admin' && existing.role !== 'admin'
            ? { ...existing, role: 'admin' }
            : existing;
        }
      } catch {
        /* ignore retry read failure and surface original create error */
      }
      handleFirestoreError(err, OperationType.CREATE, path);
    }

    return serverRole === 'admin' ? { ...created, role: 'admin' } : created;
  })();

  if (!existingFlight) {
    inFlightProfiles.set(fbUser.uid, run);
  }
  try {
    return await run;
  } finally {
    if (inFlightProfiles.get(fbUser.uid) === run) {
      inFlightProfiles.delete(fbUser.uid);
    }
  }
}

async function mergeGuestCartOnSignIn(uid: string): Promise<void> {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(GUEST_CART_KEY);
  } catch {
    return;
  }
  if (!raw) return;

  try {
    const guest = JSON.parse(raw) as { items?: Array<{ variantId: string; quantity: number }>; discountCode?: string };
    const guestItems = Array.isArray(guest.items) ? guest.items : [];
    if (guestItems.length === 0 && !guest.discountCode) return;

    const cartRef = doc(db, 'users', uid, 'cart', 'active');
    const snap = await getDoc(cartRef);
    const current = snap.exists()
      ? (snap.data() as { items?: Array<{ id: string; productId: string; variantId: string; slug: string; name: string; size: string; color: string; image: { url: string; alt: string }; unitPrice: { amount: number; currency: 'USD' }; quantity: number; maxQuantity: number }>; discountCode?: string })
      : { items: [] };

    const merged = [...(current.items ?? [])];
    for (const gi of guestItems) {
      if (!gi.variantId || typeof gi.quantity !== 'number' || gi.quantity <= 0) continue;
      const idx = merged.findIndex((m) => m.variantId === gi.variantId);
      if (idx >= 0) {
        merged[idx] = {
          ...merged[idx],
          quantity: Math.min(99, merged[idx].quantity + gi.quantity),
        };
      } else {
        // Hydrated to authoritative values on next cart.get()
        merged.push({
          id: makeId('ci'),
          productId: 'pending',
          variantId: gi.variantId,
          slug: 'pending',
          name: 'Pending sync',
          size: 'OS',
          color: 'Black',
          image: { url: '', alt: '' },
          unitPrice: usd(0),
          quantity: Math.min(99, gi.quantity),
          maxQuantity: 99,
        });
      }
    }

    await setDoc(
      cartRef,
      stripUndefined({
        id: 'active',
        userId: uid,
        items: merged.slice(0, 50),
        discountCode: current.discountCode || guest.discountCode,
        updatedAt: new Date().toISOString(),
      }),
    );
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

export async function signInWithGooglePopup(): Promise<AuthSession> {
  try {
    const provider = new GoogleAuthProvider();
    const cred = await signInWithPopup(auth, provider);
    const customer = await ensureCustomerProfile(cred.user);
    await mergeGuestCartOnSignIn(cred.user.uid);
    return buildSession(cred.user, customer);
  } catch (err) {
    throw mapAuthError(err);
  }
}

export const firebaseAuthService: AuthService = {
  async login(req: LoginRequest): Promise<AuthSession> {
    try {
      const cred = await signInWithEmailAndPassword(auth, req.email.trim(), req.password);
      const customer = await ensureCustomerProfile(cred.user);
      await mergeGuestCartOnSignIn(cred.user.uid);
      return buildSession(cred.user, customer);
    } catch (err) {
      throw mapAuthError(err);
    }
  },

  async loginWithGoogle(): Promise<AuthSession> {
    return signInWithGooglePopup();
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
      const customer = await ensureCustomerProfile(cred.user, {
        firstName: req.firstName.trim(),
        lastName: req.lastName.trim(),
        marketingOptIn: req.marketingOptIn,
      });
      await mergeGuestCartOnSignIn(cred.user.uid);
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
      const customer = await ensureCustomerProfile(fbUser);
      return buildSession(fbUser, customer);
    } catch {
      return null;
    }
  },

  async updateProfile(patch): Promise<Customer> {
    const fbUser = auth.currentUser;
    if (!fbUser) {
      throw new ApiError(401, { code: 'unauthenticated', message: 'Please sign in to continue.' });
    }
    const path = `users/${fbUser.uid}`;
    const ref = doc(db, 'users', fbUser.uid);
    const allowed: Partial<Pick<Customer, 'firstName' | 'lastName' | 'phone' | 'marketingOptIn'>> = {};
    if (typeof patch.firstName === 'string') allowed.firstName = patch.firstName.trim();
    if (typeof patch.lastName === 'string') allowed.lastName = patch.lastName.trim();
    if (typeof patch.phone === 'string') allowed.phone = patch.phone.trim();
    if (typeof patch.marketingOptIn === 'boolean') allowed.marketingOptIn = patch.marketingOptIn;

    try {
      await updateDoc(ref, stripUndefined(allowed));
      const snap = await getDoc(ref);
      const user = snap.data() as Customer;
      const role = await verifyRoleWithServer(fbUser);
      return role === 'admin' ? { ...user, role: 'admin' } : user;
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  },

  async saveAddress(address: Address): Promise<Customer> {
    const fbUser = auth.currentUser;
    if (!fbUser) {
      throw new ApiError(401, { code: 'unauthenticated', message: 'Please sign in to continue.' });
    }
    const path = `users/${fbUser.uid}`;
    const ref = doc(db, 'users', fbUser.uid);
    try {
      const snap = await getDoc(ref);
      const current = snap.data() as Customer;
      const cleanAddr: Address = stripUndefined({
        id: address.id || makeId('addr'),
        firstName: address.firstName.trim(),
        lastName: address.lastName.trim(),
        line1: address.line1.trim(),
        line2: address.line2?.trim() || undefined,
        city: address.city.trim(),
        region: address.region.trim(),
        postalCode: address.postalCode.trim(),
        country: address.country.trim().toUpperCase(),
        phone: address.phone?.trim() || undefined,
      });

      const nextAddresses = address.id
        ? current.addresses.map((a) => (a.id === address.id ? cleanAddr : a))
        : [...current.addresses, cleanAddr].slice(0, 10);

      await updateDoc(ref, { addresses: nextAddresses });
      const updated = { ...current, addresses: nextAddresses };
      const role = await verifyRoleWithServer(fbUser);
      return role === 'admin' ? { ...updated, role: 'admin' } : updated;
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  },

  async deleteAddress(id: string): Promise<Customer> {
    const fbUser = auth.currentUser;
    if (!fbUser) {
      throw new ApiError(401, { code: 'unauthenticated', message: 'Please sign in to continue.' });
    }
    const path = `users/${fbUser.uid}`;
    const ref = doc(db, 'users', fbUser.uid);
    try {
      const snap = await getDoc(ref);
      const current = snap.data() as Customer;
      const nextAddresses = current.addresses.filter((a) => a.id !== id);
      await updateDoc(ref, { addresses: nextAddresses });
      const updated = { ...current, addresses: nextAddresses };
      const role = await verifyRoleWithServer(fbUser);
      return role === 'admin' ? { ...updated, role: 'admin' } : updated;
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  },

  async requestPasswordReset(email: string): Promise<void> {
    try {
      await sendPasswordResetEmail(auth, email.trim());
    } catch (err) {
      const code = (err as { code?: string })?.code ?? '';
      // Never disclose whether an account exists
      if (code === 'auth/user-not-found' || code === 'auth/invalid-email') {
        return;
      }
      throw mapAuthError(err);
    }
  },
};

export { apiRequest };
