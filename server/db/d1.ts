import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { env } from '../config/env';

export type SqlParam = string | number | null;

export interface SqlExecuteResult {
  changes: number;
  lastRowId: number;
}

export interface D1Client {
  readonly driver: 'cloudflare_d1' | 'local_sqlite';
  isRemoteConfigured(): boolean;
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  first<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T | null>;
  execute(sql: string, params?: unknown[]): Promise<SqlExecuteResult>;
  execRaw(sql: string): Promise<void>;
  batch(statements: Array<{ sql: string; params?: unknown[] }>): Promise<void>;
}

export function normalizeSqlParam(value: unknown): SqlParam {
  if (value === undefined || value === null) return null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    return value;
  }
  if (typeof value === 'string') return value;
  return JSON.stringify(value);
}

export function normalizeParams(params: unknown[] = []): SqlParam[] {
  return params.map(normalizeSqlParam);
}

interface CloudflareD1ApiResponse<T> {
  success: boolean;
  errors?: Array<{ code?: number; message?: string }>;
  result?: Array<{
    results?: T[];
    success?: boolean;
    meta?: { changes?: number; last_row_id?: number };
  }>;
}

export class CloudflareD1Client implements D1Client {
  readonly driver = 'cloudflare_d1' as const;
  private readonly accountId: string;
  private readonly databaseId: string;
  private readonly apiToken: string;
  private readonly fetchImpl: typeof fetch;

  constructor(
    cfg: { accountId: string; databaseId: string; apiToken: string },
    fetchImpl: typeof fetch = fetch,
  ) {
    this.accountId = cfg.accountId;
    this.databaseId = cfg.databaseId;
    this.apiToken = cfg.apiToken;
    this.fetchImpl = fetchImpl;
  }

  isRemoteConfigured(): boolean {
    return Boolean(this.accountId && this.databaseId && this.apiToken);
  }

  private get endpoint(): string {
    return `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(this.accountId)}/d1/database/${encodeURIComponent(this.databaseId)}/query`;
  }

  private async runQuery<T>(sql: string, params: unknown[] = []): Promise<{
    results: T[];
    changes: number;
    lastRowId: number;
  }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    try {
      const res = await this.fetchImpl(this.endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiToken}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          sql,
          params: normalizeParams(params),
        }),
        signal: controller.signal,
      });

      const body = (await res.json()) as CloudflareD1ApiResponse<T>;
      if (!res.ok || !body.success) {
        const msg = body.errors?.map((e) => e.message).filter(Boolean).join('; ') || `Cloudflare D1 HTTP ${res.status}`;
        throw new Error(`Cloudflare D1 query error: ${msg}`);
      }
      const firstResult = body.result?.[0];
      return {
        results: firstResult?.results ?? [],
        changes: Number(firstResult?.meta?.changes ?? 0),
        lastRowId: Number(firstResult?.meta?.last_row_id ?? 0),
      };
    } finally {
      clearTimeout(timer);
    }
  }

  async query<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
    const out = await this.runQuery<T>(sql, params);
    return out.results;
  }

  async first<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T | null> {
    const rows = await this.query<T>(sql, params);
    return rows[0] ?? null;
  }

  async execute(sql: string, params: unknown[] = []): Promise<SqlExecuteResult> {
    const out = await this.runQuery(sql, params);
    return { changes: out.changes, lastRowId: out.lastRowId };
  }

  async execRaw(sql: string): Promise<void> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20_000);
    try {
      const res = await this.fetchImpl(this.endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiToken}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ sql }),
        signal: controller.signal,
      });
      const body = (await res.json()) as CloudflareD1ApiResponse<unknown>;
      if (!res.ok || !body.success) {
        const msg = body.errors?.map((e) => e.message).filter(Boolean).join('; ') || `Cloudflare D1 HTTP ${res.status}`;
        throw new Error(`Cloudflare D1 batch DDL error: ${msg}`);
      }
    } finally {
      clearTimeout(timer);
    }
  }

  async batch(statements: Array<{ sql: string; params?: unknown[] }>): Promise<void> {
    for (const stmt of statements) {
      await this.execute(stmt.sql, stmt.params ?? []);
    }
  }
}

export class LocalSqliteD1Client implements D1Client {
  readonly driver = 'local_sqlite' as const;
  private readonly sqlite: DatabaseSync;

  constructor(dbPath = ':memory:') {
    if (dbPath !== ':memory:') {
      const dir = path.dirname(path.resolve(dbPath));
      fs.mkdirSync(dir, { recursive: true });
    }
    this.sqlite = new DatabaseSync(dbPath);
    this.sqlite.exec('PRAGMA foreign_keys = ON;');
    this.sqlite.exec('PRAGMA journal_mode = WAL;');
  }

  isRemoteConfigured(): boolean {
    return false;
  }

  async query<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
    const stmt = this.sqlite.prepare(sql);
    const bound = normalizeParams(params) as SQLInputValue[];
    return stmt.all(...bound) as T[];
  }

  async first<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T | null> {
    const stmt = this.sqlite.prepare(sql);
    const bound = normalizeParams(params) as SQLInputValue[];
    const row = stmt.get(...bound) as T | undefined;
    return row ?? null;
  }

  async execute(sql: string, params: unknown[] = []): Promise<SqlExecuteResult> {
    const stmt = this.sqlite.prepare(sql);
    const bound = normalizeParams(params) as SQLInputValue[];
    const info = stmt.run(...bound);
    return {
      changes: Number(info.changes ?? 0),
      lastRowId: Number(info.lastInsertRowid ?? 0),
    };
  }

  async execRaw(sql: string): Promise<void> {
    this.sqlite.exec(sql);
  }

  async batch(statements: Array<{ sql: string; params?: unknown[] }>): Promise<void> {
    this.sqlite.exec('BEGIN IMMEDIATE;');
    try {
      for (const stmt of statements) {
        const prepared = this.sqlite.prepare(stmt.sql);
        const bound = normalizeParams(stmt.params ?? []) as SQLInputValue[];
        prepared.run(...bound);
      }
      this.sqlite.exec('COMMIT;');
    } catch (err) {
      try {
        this.sqlite.exec('ROLLBACK;');
      } catch {
        /* ignore rollback error */
      }
      throw err;
    }
  }

  close(): void {
    this.sqlite.close();
  }
}

let activeDb: D1Client | null = null;

export function isD1RemoteConfigured(): boolean {
  return Boolean(env.d1.accountId && env.d1.databaseId && env.d1.apiToken);
}

export function createD1Client(): D1Client {
  if (isD1RemoteConfigured()) {
    return new CloudflareD1Client({
      accountId: env.d1.accountId,
      databaseId: env.d1.databaseId,
      apiToken: env.d1.apiToken,
    });
  }
  const defaultLocalPath =
    process.env.NODE_ENV === 'test'
      ? ':memory:'
      : env.d1.localPath || path.resolve(process.cwd(), '.data', 'elyon-voss-local.sqlite');
  return new LocalSqliteD1Client(defaultLocalPath);
}

export function getDb(): D1Client {
  if (!activeDb) {
    activeDb = createD1Client();
  }
  return activeDb;
}

export function setDbForTesting(client: D1Client | null): void {
  activeDb = client;
}
