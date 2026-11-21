import { DatabaseSync } from 'node:sqlite';
import type { PortablePromotionApproval, PortablePromotionIntent } from '@ui-platform/dataset-operations';

export type PromotionRequest = {
  id: string;
  idempotencyKey: string;
  routeRevision: string;
  target: { environmentId: string; appId: string; datasetId: string };
  ownerId: string;
  expiresAt: number;
  intent: PortablePromotionIntent;
  impact: { missingCount: number; invalidCount: number; requiredUpdates: number };
  from: { publicationId: string; checksum: string; generation: number };
  targetChecksum: string;
  migrationId: string;
  policyRevision: string;
  recordDigest: string;
  previewDigest: string;
  token: string;
  state: 'pending-approval' | 'approved' | 'stale' | 'rejected' | 'applied' | 'recovery-required';
  approval?: PortablePromotionApproval;
  recovery?: { phase?: string; outcome: string; operationId: string };
};

type Event = { state: PromotionRequest['state']; actorId: string; at: number; detail: string };
type Row = { payload: string };

export class PromotionRequests {
  constructor(private readonly file: string) {}

  private open() {
    const db = new DatabaseSync(this.file);
    try {
      db.exec(`PRAGMA busy_timeout=0; PRAGMA synchronous=FULL;
        CREATE TABLE IF NOT EXISTS promotion_requests (
          id TEXT PRIMARY KEY, owner TEXT NOT NULL, client_key TEXT NOT NULL,
          payload TEXT NOT NULL, UNIQUE(owner, client_key));
        CREATE TABLE IF NOT EXISTS promotion_request_events (
          sequence INTEGER PRIMARY KEY, request_id TEXT NOT NULL, event TEXT NOT NULL);
        CREATE INDEX IF NOT EXISTS promotion_event_request ON promotion_request_events (request_id, sequence);`);
      return db;
    } catch (error) { db.close(); throw error; }
  }

  get(id: string) {
    const db = this.open();
    try {
      const row = db.prepare('SELECT payload FROM promotion_requests WHERE id=?').get(id) as Row | undefined;
      return row && JSON.parse(row.payload) as PromotionRequest;
    } finally { db.close(); }
  }

  byKey(ownerId: string, key: string) {
    const db = this.open();
    try {
      const row = db.prepare('SELECT payload FROM promotion_requests WHERE owner=? AND client_key=?').get(ownerId, key) as Row | undefined;
      return row && JSON.parse(row.payload) as PromotionRequest;
    } finally { db.close(); }
  }

  interrupted(): PromotionRequest[] {
    const db = this.open();
    try {
      return db.prepare("SELECT payload FROM promotion_requests WHERE json_extract(payload, '$.state')='recovery-required'").all()
        .map(row => JSON.parse(String(row.payload)));
    } finally { db.close(); }
  }

  owned(actorId: string): PromotionRequest[] {
    const db = this.open();
    try {
      return db.prepare('SELECT payload FROM promotion_requests WHERE owner=? ORDER BY rowid DESC LIMIT 100').all(actorId)
        .map(row => JSON.parse(String(row.payload)));
    } finally { db.close(); }
  }

  history(id: string): Event[] {
    const db = this.open();
    try {
      return db.prepare('SELECT event FROM promotion_request_events WHERE request_id=? ORDER BY sequence').all(id)
        .map(row => JSON.parse(String(row.event)));
    } finally { db.close(); }
  }

  save(request: PromotionRequest, actorId: string, detail: string) {
    const db = this.open();
    try {
      db.exec('BEGIN IMMEDIATE');
      db.prepare(`INSERT INTO promotion_requests (id, owner, client_key, payload) VALUES (?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET payload=excluded.payload`).run(request.id, request.ownerId, request.idempotencyKey, JSON.stringify(request));
      const event: Event = { state: request.state, actorId, at: Date.now(), detail };
      db.prepare('INSERT INTO promotion_request_events (request_id, event) VALUES (?,?)').run(request.id, JSON.stringify(event));
      db.exec('COMMIT');
    } finally { db.close(); }
    return request;
  }
}
