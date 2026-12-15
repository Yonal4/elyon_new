import crypto from 'node:crypto';
import type { Address, Customer, Paginated } from '../../../src/types/models';
import { usd } from '../../../shared/pricing';
import { getDb } from '../d1';
import { ensureSchema } from '../schema';

interface UserRow {
  id: string;
  email: string;
  first_name: string;
  last_name: string;
  phone: string | null;
  marketing_opt_in: number;
  orders_count: number;
  total_spent_cents: number;
  role: 'customer' | 'admin';
  created_at: string;
  updated_at: string;
}

interface AddressRow {
  id: string;
  user_id: string;
  first_name: string;
  last_name: string;
  line1: string;
  line2: string | null;
  city: string;
  region: string;
  postal_code: string;
  country: string;
  phone: string | null;
  sort_order: number;
  created_at: string;
}

function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
}

function mapAddress(row: AddressRow): Address {
  return {
    id: row.id,
    firstName: row.first_name,
    lastName: row.last_name,
    line1: row.line1,
    ...(row.line2 ? { line2: row.line2 } : {}),
    city: row.city,
    region: row.region,
    postalCode: row.postal_code,
    country: row.country,
    ...(row.phone ? { phone: row.phone } : {}),
  };
}

function mapUser(row: UserRow, addresses: Address[], effectiveRole?: 'customer' | 'admin'): Customer {
  return {
    id: row.id,
    email: row.email,
    firstName: row.first_name,
    lastName: row.last_name,
    ...(row.phone ? { phone: row.phone } : {}),
    addresses,
    marketingOptIn: Boolean(row.marketing_opt_in),
    ordersCount: Number(row.orders_count ?? 0),
    totalSpent: usd(Number(row.total_spent_cents ?? 0)),
    createdAt: row.created_at,
    role: effectiveRole ?? row.role,
  };
}

export const usersRepo = {
  async isAdminUid(uid: string, email?: string): Promise<boolean> {
    if (!uid) return false;
    await ensureSchema();
    const db = getDb();
    const row = await db.first<{ uid: string; email: string }>(
      'SELECT uid, email FROM admins WHERE uid = ? LIMIT 1',
      [uid],
    );
    if (!row) return false;
    if (email && row.email && row.email.toLowerCase() !== email.toLowerCase()) {
      return false;
    }
    return true;
  },

  async upsertAdmin(uid: string, email: string, createdAt = new Date().toISOString()): Promise<void> {
    await ensureSchema();
    const db = getDb();
    await db.execute(
      `INSERT INTO admins (uid, email, created_at) VALUES (?, ?, ?)
       ON CONFLICT(uid) DO UPDATE SET email = excluded.email`,
      [uid, email.toLowerCase(), createdAt],
    );
  },

  async getAddresses(userId: string): Promise<Address[]> {
    await ensureSchema();
    const db = getDb();
    const rows = await db.query<AddressRow>(
      'SELECT * FROM user_addresses WHERE user_id = ? ORDER BY sort_order ASC, created_at ASC',
      [userId],
    );
    return rows.map(mapAddress);
  },

  async getUserById(id: string, effectiveRole?: 'customer' | 'admin'): Promise<Customer | null> {
    await ensureSchema();
    const db = getDb();
    const row = await db.first<UserRow>('SELECT * FROM users WHERE id = ? LIMIT 1', [id]);
    if (!row) return null;
    const addresses = await this.getAddresses(id);
    return mapUser(row, addresses, effectiveRole);
  },

  async ensureUser(input: {
    id: string;
    email: string;
    firstName?: string;
    lastName?: string;
    marketingOptIn?: boolean;
    role?: 'customer' | 'admin';
  }): Promise<Customer> {
    await ensureSchema();
    const db = getDb();
    const existing = await this.getUserById(input.id, input.role);
    if (existing) {
      return existing;
    }

    const now = new Date().toISOString();
    const firstName = (input.firstName || 'Client').trim().slice(0, 100) || 'Client';
    const lastName = (input.lastName || 'Member').trim().slice(0, 100) || 'Member';
    const email = input.email.trim().toLowerCase().slice(0, 254);

    await db.execute(
      `INSERT INTO users (
        id, email, first_name, last_name, phone, marketing_opt_in,
        orders_count, total_spent_cents, role, created_at, updated_at
      ) VALUES (?, ?, ?, ?, NULL, ?, 0, 0, ?, ?, ?)
      ON CONFLICT(id) DO NOTHING`,
      [
        input.id,
        email,
        firstName,
        lastName,
        input.marketingOptIn ? 1 : 0,
        input.role === 'admin' ? 'admin' : 'customer',
        now,
        now,
      ],
    );

    const created = await this.getUserById(input.id, input.role);
    if (!created) {
      throw new Error('Unable to persist user profile.');
    }
    return created;
  },

  async upsertUserFull(customer: Customer): Promise<Customer> {
    await ensureSchema();
    const db = getDb();
    const now = new Date().toISOString();
    await db.execute(
      `INSERT INTO users (
        id, email, first_name, last_name, phone, marketing_opt_in,
        orders_count, total_spent_cents, role, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        email = excluded.email,
        first_name = excluded.first_name,
        last_name = excluded.last_name,
        phone = excluded.phone,
        marketing_opt_in = excluded.marketing_opt_in,
        orders_count = excluded.orders_count,
        total_spent_cents = excluded.total_spent_cents,
        role = excluded.role,
        updated_at = excluded.updated_at`,
      [
        customer.id,
        customer.email.toLowerCase(),
        customer.firstName,
        customer.lastName,
        customer.phone ?? null,
        customer.marketingOptIn ? 1 : 0,
        customer.ordersCount ?? 0,
        customer.totalSpent?.amount ?? 0,
        customer.role === 'admin' ? 'admin' : 'customer',
        customer.createdAt || now,
        now,
      ],
    );

    await db.execute('DELETE FROM user_addresses WHERE user_id = ?', [customer.id]);
    for (let i = 0; i < Math.min(10, customer.addresses.length); i++) {
      const addr = customer.addresses[i];
      await db.execute(
        `INSERT INTO user_addresses (
          id, user_id, first_name, last_name, line1, line2, city, region,
          postal_code, country, phone, sort_order, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          addr.id || makeId('addr'),
          customer.id,
          addr.firstName,
          addr.lastName,
          addr.line1,
          addr.line2 ?? null,
          addr.city,
          addr.region ?? '',
          addr.postalCode,
          addr.country.toUpperCase().slice(0, 2),
          addr.phone ?? null,
          i,
          now,
        ],
      );
    }

    return (await this.getUserById(customer.id))!;
  },

  async updateProfile(
    userId: string,
    patch: Partial<Pick<Customer, 'firstName' | 'lastName' | 'phone' | 'marketingOptIn'>>,
    effectiveRole?: 'customer' | 'admin',
  ): Promise<Customer | null> {
    await ensureSchema();
    const db = getDb();
    const existing = await db.first<UserRow>('SELECT * FROM users WHERE id = ? LIMIT 1', [userId]);
    if (!existing) return null;

    const nextFirst = typeof patch.firstName === 'string' && patch.firstName.trim()
      ? patch.firstName.trim().slice(0, 100)
      : existing.first_name;
    const nextLast = typeof patch.lastName === 'string' && patch.lastName.trim()
      ? patch.lastName.trim().slice(0, 100)
      : existing.last_name;
    const nextPhone = patch.phone !== undefined
      ? (patch.phone ? patch.phone.trim().slice(0, 40) : null)
      : existing.phone;
    const nextMarketing = typeof patch.marketingOptIn === 'boolean'
      ? (patch.marketingOptIn ? 1 : 0)
      : existing.marketing_opt_in;

    await db.execute(
      `UPDATE users SET first_name = ?, last_name = ?, phone = ?, marketing_opt_in = ?, updated_at = ? WHERE id = ?`,
      [nextFirst, nextLast, nextPhone, nextMarketing, new Date().toISOString(), userId],
    );

    return this.getUserById(userId, effectiveRole);
  },

  async saveAddress(
    userId: string,
    address: Address,
    effectiveRole?: 'customer' | 'admin',
  ): Promise<Customer | null> {
    await ensureSchema();
    const db = getDb();
    const existingUser = await db.first<UserRow>('SELECT * FROM users WHERE id = ? LIMIT 1', [userId]);
    if (!existingUser) return null;

    const currentAddresses = await this.getAddresses(userId);
    const now = new Date().toISOString();
    const cleanId = address.id?.trim();

    if (cleanId && currentAddresses.some((a) => a.id === cleanId)) {
      await db.execute(
        `UPDATE user_addresses
         SET first_name = ?, last_name = ?, line1 = ?, line2 = ?, city = ?, region = ?, postal_code = ?, country = ?, phone = ?
         WHERE id = ? AND user_id = ?`,
        [
          address.firstName.trim().slice(0, 100),
          address.lastName.trim().slice(0, 100),
          address.line1.trim().slice(0, 200),
          address.line2?.trim().slice(0, 200) || null,
          address.city.trim().slice(0, 100),
          (address.region ?? '').trim().slice(0, 100),
          address.postalCode.trim().slice(0, 32),
          address.country.trim().toUpperCase().slice(0, 2),
          address.phone?.trim().slice(0, 40) || null,
          cleanId,
          userId,
        ],
      );
    } else if (currentAddresses.length < 10) {
      const id = cleanId && /^[a-zA-Z0-9_-]{1,128}$/.test(cleanId) ? cleanId : makeId('addr');
      await db.execute(
        `INSERT INTO user_addresses (
          id, user_id, first_name, last_name, line1, line2, city, region,
          postal_code, country, phone, sort_order, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          userId,
          address.firstName.trim().slice(0, 100),
          address.lastName.trim().slice(0, 100),
          address.line1.trim().slice(0, 200),
          address.line2?.trim().slice(0, 200) || null,
          address.city.trim().slice(0, 100),
          (address.region ?? '').trim().slice(0, 100),
          address.postalCode.trim().slice(0, 32),
          address.country.trim().toUpperCase().slice(0, 2),
          address.phone?.trim().slice(0, 40) || null,
          currentAddresses.length,
          now,
        ],
      );
    }

    return this.getUserById(userId, effectiveRole);
  },

  async deleteAddress(
    userId: string,
    addressId: string,
    effectiveRole?: 'customer' | 'admin',
  ): Promise<Customer | null> {
    await ensureSchema();
    const db = getDb();
    await db.execute('DELETE FROM user_addresses WHERE id = ? AND user_id = ?', [addressId, userId]);
    return this.getUserById(userId, effectiveRole);
  },

  async listCustomers(params: { q?: string; page?: number; pageSize?: number } = {}): Promise<Paginated<Customer>> {
    await ensureSchema();
    const db = getDb();
    const rows = await db.query<UserRow>(
      `SELECT * FROM users WHERE role = 'customer' ORDER BY created_at DESC LIMIT 500`,
    );

    const allAddresses = await db.query<AddressRow>(
      'SELECT * FROM user_addresses ORDER BY sort_order ASC, created_at ASC',
    );
    const addrByUser = new Map<string, Address[]>();
    for (const a of allAddresses) {
      const list = addrByUser.get(a.user_id) ?? [];
      list.push(mapAddress(a));
      addrByUser.set(a.user_id, list);
    }

    let list = rows.map((r) => mapUser(r, addrByUser.get(r.id) ?? []));
    if (params.q) {
      const term = params.q.trim().toLowerCase();
      list = list.filter((c) => `${c.email} ${c.firstName} ${c.lastName}`.toLowerCase().includes(term));
    }

    const page = Math.max(1, params.page ?? 1);
    const pageSize = Math.max(1, Math.min(200, params.pageSize ?? 50));
    return {
      items: list.slice((page - 1) * pageSize, page * pageSize),
      total: list.length,
      page,
      pageSize,
    };
  },

  async countCustomers(): Promise<number> {
    await ensureSchema();
    const db = getDb();
    const row = await db.first<{ cnt: number }>(
      `SELECT COUNT(*) AS cnt FROM users WHERE role = 'customer'`,
    );
    return Number(row?.cnt ?? 0);
  },
};
