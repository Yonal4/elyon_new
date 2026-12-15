import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import { auth } from '@/lib/firebase';
import { services, isMockMode } from '@/services';
import type { Customer, LoginRequest, RegisterRequest } from '@/types/models';

interface AuthCtx {
  user: Customer | null;
  ready: boolean;
  isAdmin: boolean;
  login: (r: LoginRequest) => Promise<Customer>;
  loginWithGoogle: () => Promise<Customer>;
  register: (r: RegisterRequest) => Promise<Customer>;
  logout: () => Promise<void>;
  setUser: (u: Customer) => void;
}

const Ctx = createContext<AuthCtx | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<Customer | null>(null);
  const [ready, setReady] = useState(false);
  const interactiveAuthRef = useRef(false);

  useEffect(() => {
    if (isMockMode) {
      services.auth
        .getSession()
        .then((s) => {
          setUser(s?.user ?? null);
          setReady(true);
        })
        .catch(() => setReady(true));
      return;
    }

    let active = true;
    const unsubscribe = onAuthStateChanged(auth, async (fbUser) => {
      if (!active) return;
      if (!fbUser) {
        setUser(null);
        setReady(true);
        return;
      }
      if (interactiveAuthRef.current) {
        if (active) setReady(true);
        return;
      }
      try {
        const s = await services.auth.getSession();
        if (active) setUser(s?.user ?? null);
      } catch {
        if (active) setUser(null);
      } finally {
        if (active) setReady(true);
      }
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const login = useCallback(async (r: LoginRequest) => {
    interactiveAuthRef.current = true;
    try {
      const s = await services.auth.login(r);
      setUser(s.user);
      return s.user;
    } finally {
      interactiveAuthRef.current = false;
    }
  }, []);

  const loginWithGoogle = useCallback(async () => {
    interactiveAuthRef.current = true;
    try {
      if (!services.auth.loginWithGoogle) {
        throw new Error('Google sign-in is not available in the active mode.');
      }
      const s = await services.auth.loginWithGoogle();
      setUser(s.user);
      return s.user;
    } finally {
      interactiveAuthRef.current = false;
    }
  }, []);

  const register = useCallback(async (r: RegisterRequest) => {
    interactiveAuthRef.current = true;
    try {
      const s = await services.auth.register(r);
      setUser(s.user);
      return s.user;
    } finally {
      interactiveAuthRef.current = false;
    }
  }, []);

  const logout = useCallback(async () => {
    await services.auth.logout();
    setUser(null);
  }, []);

  const value = useMemo(
    () => ({
      user,
      ready,
      isAdmin: user?.role === 'admin',
      login,
      loginWithGoogle,
      register,
      logout,
      setUser,
    }),
    [user, ready, login, loginWithGoogle, register, logout],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error('useAuth must be used inside AuthProvider');
  return c;
}
