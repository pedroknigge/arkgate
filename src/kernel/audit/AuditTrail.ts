import type {
  AuditQuery,
  AuditRecord,
  AuditRecordInput,
  AuditStore,
  AuditTrail,
  CreateAuditTrailOptions,
} from './types';
import { BoundedLog } from '../boundedLog';
import { nextRuntimeId } from '../runtimeIds';

function createAuditId(): string {
  return nextRuntimeId('audit');
}

function matchesQuery(record: AuditRecord, query: AuditQuery): boolean {
  if (query.type && record.type !== query.type) return false;
  if (query.intent && record.intent !== query.intent) return false;
  if (query.correlationId && record.correlationId !== query.correlationId) return false;
  if (query.subject && record.subject !== query.subject) return false;
  if (query.since && record.timestamp < query.since) return false;
  if (query.until && record.timestamp > query.until) return false;
  return true;
}

/**
 * Reference in-process audit store. **Not production durability** — records do not
 * survive process restarts. For production, inject an `AuditStore` that writes to your
 * durable log/DB (see `docs/production-hardening.md`).
 */
export class InMemoryAuditStore implements AuditStore {
  private readonly records: BoundedLog<AuditRecord>;

  constructor(maxRecords?: number) {
    this.records = new BoundedLog(maxRecords);
  }

  append(record: AuditRecord): void {
    this.records.push(record);
  }

  query(query: AuditQuery = {}): AuditRecord[] {
    const records = this.records.toArray().filter((record) => matchesQuery(record, query));
    if (query.limit === undefined) return records;
    return query.limit > 0 ? records.slice(-query.limit) : [];
  }

  clear(): void {
    this.records.clear();
  }
}

class AuditTrailImpl implements AuditTrail {
  constructor(readonly store: AuditStore) {}

  async record(input: AuditRecordInput): Promise<AuditRecord> {
    const record: AuditRecord = {
      id: createAuditId(),
      timestamp: input.timestamp ?? new Date().toISOString(),
      type: input.type,
      source: input.source,
      actor: input.actor,
      intent: input.intent,
      correlationId: input.correlationId,
      causationId: input.causationId,
      subject: input.subject,
      details: input.details,
    };
    await this.store.append(record);
    return record;
  }

  async query(query?: AuditQuery): Promise<AuditRecord[]> {
    return this.store.query(query);
  }

  async clear(): Promise<void> {
    await this.store.clear();
  }
}

/** The store behind a `createAuditTrail` trail; a consumer-owned trail is its own store. */
export function auditTrailStore(trail: AuditTrail): AuditStore | AuditTrail {
  return trail instanceof AuditTrailImpl ? trail.store : trail;
}

/**
 * Create an audit trail. Defaults to `InMemoryAuditStore` (**not** production durability).
 * Pass `options.store` for a durable backend.
 */
export function createAuditTrail(options: CreateAuditTrailOptions = {}): AuditTrail {
  return new AuditTrailImpl(
    options.store ?? new InMemoryAuditStore(options.maxRecords)
  );
}
