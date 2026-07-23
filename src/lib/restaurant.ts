import { kv } from "./kv.js";
import {
  DEFAULT_CONFIG,
  DEFAULT_TABLES,
  type OwnerMeta,
  type RestaurantConfig,
  type Table,
} from "./models.js";

const KEY_CONFIG = "config:restaurant";
const KEY_TABLES = "tables:index";
const KEY_TABLE = (id: string) => `table:${id}`;
const KEY_OWNER = "owner:meta";
const KEY_SEEDED = "meta:seeded";
const KEY_REF_SEQ = "meta:refSeq";

async function ensureSeeded(): Promise<void> {
  const seeded = await kv().get<boolean>(KEY_SEEDED);
  if (seeded) return;
  await kv().set(KEY_CONFIG, DEFAULT_CONFIG);
  const ids: string[] = [];
  for (const t of DEFAULT_TABLES) {
    await kv().set(KEY_TABLE(t.id), t);
    ids.push(t.id);
  }
  await kv().set(KEY_TABLES, ids);
  await kv().set(KEY_REF_SEQ, 0);
  await kv().set(KEY_SEEDED, true);
}

export async function getConfig(): Promise<RestaurantConfig> {
  await ensureSeeded();
  const cfg = await kv().get<RestaurantConfig>(KEY_CONFIG);
  return cfg ?? { ...DEFAULT_CONFIG };
}

export async function saveConfig(cfg: RestaurantConfig): Promise<void> {
  await ensureSeeded();
  await kv().set(KEY_CONFIG, cfg);
}

export async function listTables(): Promise<Table[]> {
  await ensureSeeded();
  const ids = (await kv().get<string[]>(KEY_TABLES)) ?? [];
  const tables: Table[] = [];
  for (const id of ids) {
    const t = await kv().get<Table>(KEY_TABLE(id));
    if (t) tables.push(t);
  }
  return tables;
}

export async function getTable(id: string): Promise<Table | undefined> {
  await ensureSeeded();
  return kv().get<Table>(KEY_TABLE(id));
}

export async function saveTable(table: Table): Promise<void> {
  await ensureSeeded();
  await kv().set(KEY_TABLE(table.id), table);
  const ids = (await kv().get<string[]>(KEY_TABLES)) ?? [];
  if (!ids.includes(table.id)) {
    ids.push(table.id);
    await kv().set(KEY_TABLES, ids);
  }
}

export async function removeTable(id: string): Promise<void> {
  await ensureSeeded();
  await kv().del(KEY_TABLE(id));
  const ids = ((await kv().get<string[]>(KEY_TABLES)) ?? []).filter((x) => x !== id);
  await kv().set(KEY_TABLES, ids);
}

export async function nextTableId(): Promise<string> {
  const ids = (await kv().get<string[]>(KEY_TABLES)) ?? [];
  let n = ids.length + 1;
  while (ids.includes(`T${n}`)) n++;
  return `T${n}`;
}

export async function getOwner(): Promise<OwnerMeta | undefined> {
  await ensureSeeded();
  return kv().get<OwnerMeta>(KEY_OWNER);
}

export async function setOwner(meta: OwnerMeta): Promise<void> {
  await ensureSeeded();
  await kv().set(KEY_OWNER, meta);
}

/** Env OWNER_TELEGRAM_ID wins; else stored claim. */
export async function resolveOwnerId(): Promise<number | undefined> {
  const envId =
    typeof process !== "undefined" && process.env.OWNER_TELEGRAM_ID
      ? Number(process.env.OWNER_TELEGRAM_ID)
      : NaN;
  if (Number.isFinite(envId) && envId > 0) return envId;
  const meta = await getOwner();
  return meta?.ownerId;
}

export async function isOwner(userId: number): Promise<boolean> {
  const oid = await resolveOwnerId();
  return oid !== undefined && oid === userId;
}

/** Next 6-char alphanumeric reference (deterministic sequence). */
export async function nextRefCode(): Promise<string> {
  await ensureSeeded();
  const seq = ((await kv().get<number>(KEY_REF_SEQ)) ?? 0) + 1;
  await kv().set(KEY_REF_SEQ, seq);
  // Base36 uppercase, pad to 6 — alphanumeric.
  return seq.toString(36).toUpperCase().padStart(6, "0").slice(-6);
}

export async function totalSeats(): Promise<number> {
  const tables = await listTables();
  return tables.reduce((s, t) => s + t.seats, 0);
}
