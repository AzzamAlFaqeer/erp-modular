import type { Db, Row } from './db.ts';
import type { EventBus } from './events.ts';
import type { FieldDef, Kpi, MenuItem, ServiceMap, ServiceName } from '@erp/contracts';
import type { Router } from './http.ts';

export interface AppContext {
  db: Db;
  bus: EventBus;
  services: {
    register<K extends ServiceName>(name: K, api: ServiceMap[K]): void;
    get<K extends ServiceName>(name: K): ServiceMap[K];
  };
  nextNumber(prefix: string): string;
  today(): string;
}

export interface ActionDef {
  key: string;
  label: { en: string; ar: string };
  method: 'POST';
  path: string; // relative to /api, ":id" is replaced in the client
  when?: { field: string; in: string[] };
  style?: 'primary' | 'danger' | 'default';
  confirm?: boolean;
  /** Ask for one value before calling (e.g. a payment amount); sent in the POST body under `field`. Empty = omit. */
  prompt?: { field: string; label: { en: string; ar: string } };
}

export interface ResourceHooks {
  /** Throw HttpError to reject. `existing` is set on update. */
  validate?(rec: Row, lines: Row[] | undefined, ctx: AppContext, existing?: Row): void;
  /** Fill derived values (totals, snapshots) before the row is written. */
  beforeSave?(rec: Row, lines: Row[] | undefined, ctx: AppContext, existing?: Row): void;
  afterCreate?(rec: Row, ctx: AppContext): void;
  /** Return a message to make a record read-only (e.g. a confirmed order). */
  lockedReason?(existing: Row): string | null;
}

export interface ResourceDef {
  name: string;
  table: string;
  label: { en: string; ar: string };
  fields: FieldDef[];
  searchable?: string[];
  sort?: string;
  numbering?: { field: string; prefix: string };
  lines?: { table: string; fk: string; fields: FieldDef[] };
  noCreate?: boolean;
  noDelete?: boolean;
  /** CSV import is offered for plain resources only; documents with lines are excluded. */
  noImport?: boolean;
  /** If set, only these roles (and admin) may create, change or delete; everyone with module access can read. */
  writeRoles?: string[];
  actions?: ActionDef[];
  hooks?: ResourceHooks;
}

export interface ModuleManifest {
  name: string;
  label: { en: string; ar: string };
  dependsOn: string[];
  /** Roles allowed in addition to admin. */
  roles: string[];
  /** Extra SQL for tables that are not plain resources (ledgers, journals). Run once, in order. */
  migrations?: string[];
  resources: ResourceDef[];
  menu: MenuItem[];
  /** Register the module's public API for other modules (typed by @erp/contracts). */
  services?(ctx: AppContext): void;
  routes?(ctx: AppContext, router: Router): void;
  subscriptions?(ctx: AppContext): void;
  kpis?(ctx: AppContext): Kpi[];
  seed?(ctx: AppContext): void;
}
