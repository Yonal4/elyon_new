import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { services } from '@/services';
import type { Cart } from '@/types/models';
import { useAuth } from './AuthContext';
import { useToast } from './ToastContext';

interface CartCtx {
  cart: Cart | null;
  count: number;
  open: boolean;
  setOpen: (o: boolean) => void;
  busy: boolean;
  add: (variantId: string, qty?: number) => Promise<boolean>;
  update: (itemId: string, qty: number) => Promise<void>;
  remove: (itemId: string) => Promise<void>;
  applyDiscount: (code: string) => Promise<boolean>;
  removeDiscount: () => Promise<void>;
  refresh: () => Promise<void>;
  clear: () => Promise<void>;
}

const Ctx = createContext<CartCtx | null>(null);

export function CartProvider({ children }: { children: ReactNode }) {
  const [cart, setCart] = useState<Cart | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const { user, ready } = useAuth();
  const toast = useToast();

  const refresh = useCallback(async () => {
    try { setCart(await services.cart.get()); } catch { /* cart unavailable */ }
  }, []);

  useEffect(() => { if (ready) void refresh(); }, [ready, user?.id, refresh]);

  const guard = useCallback(async <T,>(fn: () => Promise<T>): Promise<T | null> => {
    setBusy(true);
    try { return await fn(); }
    catch (e) { toast.error(e instanceof Error ? e.message : 'Unable to update your bag.'); return null; }
    finally { setBusy(false); }
  }, [toast]);

  const value = useMemo<CartCtx>(() => ({
    cart,
    count: cart?.items.reduce((s, i) => s + i.quantity, 0) ?? 0,
    open, setOpen, busy,
    add: async (variantId, qty = 1) => { const c = await guard(() => services.cart.addItem(variantId, qty)); if (c) { setCart(c); setOpen(true); return true; } return false; },
    update: async (id, q) => { const c = await guard(() => services.cart.updateItem(id, q)); if (c) setCart(c); },
    remove: async (id) => { const c = await guard(() => services.cart.removeItem(id)); if (c) setCart(c); },
    applyDiscount: async (code) => { const c = await guard(() => services.cart.applyDiscount(code)); if (c) { setCart(c); toast.success('Code applied'); return true; } return false; },
    removeDiscount: async () => { const c = await guard(() => services.cart.removeDiscount()); if (c) setCart(c); },
    clear: async () => { const c = await guard(() => services.cart.clear()); if (c) setCart(c); },
    refresh,
  }), [cart, open, busy, guard, refresh, toast]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useCart(): CartCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error('useCart must be used inside CartProvider');
  return c;
}
