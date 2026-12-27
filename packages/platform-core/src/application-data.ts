import type { ProtectedRead, ProtectedWrite, ProtectedRecordDelete } from '@ui-platform/dataset-operations';

export type ApplicationDataPath = 'queries' | 'operations' | 'record-eligibility' | 'schema';
export type SchemaIntent = { datasetId: string; fieldIds: string[]; includeTypes?: boolean };
export type RecordEligibilityIntent = { datasetId: string; fieldIds: string[] } &
  ({ operation: 'create' } | { operation: 'update'; recordId: string | number });
export interface ApplicationDataTransport {
  send(path: ApplicationDataPath, intent: ProtectedRead | ProtectedWrite | ProtectedRecordDelete | RecordEligibilityIntent | SchemaIntent): Promise<unknown>;
}
export interface ApplicationDataHttpOptions {
  endpoint?: string;
  credential: () => string | undefined | Promise<string | undefined>;
  fetch?: typeof globalThis.fetch;
}

/** Transport only. The protected host establishes identity and DOE enforces Dataset access. */
export function createHttpApplicationDataTransport(options: ApplicationDataHttpOptions): ApplicationDataTransport {
  const endpoint = (options.endpoint ?? '/api/application-data').replace(/\/$/, '');
  const request = options.fetch ?? globalThis.fetch;
  return {
    async send(path, intent) {
      const credential = await options.credential();
      let response: Response;
      try {
        response = await request(`${endpoint}/${path}`, { method: 'POST',
          ...(path === 'record-eligibility' ? { cache: 'no-store' as const } : {}),
          headers: { 'content-type': 'application/json', ...(credential ? { authorization: `Bearer ${credential}` } : {}) },
          body: JSON.stringify(intent) });
      } catch {
        throw Object.assign(new Error('The data service connection was interrupted. The save outcome is unknown; check the saved records before submitting again.'), { code: 'APPLICATION_DATA_TRANSPORT_UNKNOWN', commitOutcome: 'unknown' });
      }
      if (response.status === 401) throw Object.assign(new Error('Sign in before submitting. Your session may have expired.'), { code: 'APPLICATION_DATA_UNAUTHENTICATED', commitOutcome: 'not-committed' });
      if (response.status >= 500) throw new Error('The data service is unavailable or took too long to respond. The save outcome is unknown; check the saved records before submitting again.');
      if (!response.ok) throw Object.assign(new Error('APPLICATION_DATA_REQUEST_DENIED'), { code: 'APPLICATION_DATA_REQUEST_DENIED', commitOutcome: 'not-committed' });
      const value: unknown = await response.json();
      return value;
    },
  };
}

/** V1 browser-session transport. The trusted UI server supplies the DOE actor; browser code sends no bearer. */
export function createSessionApplicationDataTransport(options: Omit<ApplicationDataHttpOptions, 'credential'> = {}): ApplicationDataTransport {
  return createHttpApplicationDataTransport({ ...options, credential: () => undefined });
}

/** Shared Page/Form/Component Dataset operation path; no Form-specific persistence semantics. */
export class ApplicationDataClient {
  constructor(private readonly transport: ApplicationDataTransport) {}
  recordEligibility(intent: RecordEligibilityIntent): Promise<unknown> { return this.transport.send('record-eligibility', intent); }
  schema(intent: SchemaIntent): Promise<unknown> { return this.transport.send('schema', intent); }
  query(intent: ProtectedRead): Promise<unknown> { return this.transport.send('queries', intent); }
  execute(intent: ProtectedWrite): Promise<unknown> { return this.transport.send('operations', intent); }
  deleteRecordTarget(intent: ProtectedRecordDelete): Promise<unknown> { return this.transport.send('operations', intent); }
  read(datasetId: string, options: Omit<ProtectedRead, 'datasetId' | 'mode'> = {}) { return this.query({ datasetId, ...options, mode: 'read' }); }
  count(datasetId: string, where?: ProtectedRead['where']) { return this.query({ datasetId, ...(where ? { where } : {}), mode: 'count' }); }
  exists(datasetId: string, where?: ProtectedRead['where']) { return this.query({ datasetId, ...(where ? { where } : {}), mode: 'exists' }); }
  create(datasetId: string, records: ProtectedWrite['records']) { return this.execute({ datasetId, operation: 'insert', records }); }
  update(datasetId: string, records: ProtectedWrite['records']) { return this.execute({ datasetId, operation: 'update', records }); }
  delete(datasetId: string, records: ProtectedWrite['records']) { return this.execute({ datasetId, operation: 'delete', records }); }
}

/** Named Visual Artifact adapters reuse the existing Page/Form session transport. */
export function createApplicationDataServices(client = new ApplicationDataClient(createSessionApplicationDataTransport()), options: { endpoint?: string } = {}): Record<string, (input: unknown) => Promise<unknown>> {
  return {
    'dataset.deleteRecord': input => client.deleteRecordTarget(input as ProtectedRecordDelete),
    'dataset.write': input => client.execute(input as ProtectedWrite),
    'dataset.read': input => client.query({ ...(input as ProtectedRead), mode: 'read' }),
    'dataset.gridQuery': input => client.query({ ...((input as { query: ProtectedRead }).query), mode: 'read' }),
    'dataset.schema': input => { const value = input as SchemaIntent; return client.schema({ datasetId: value.datasetId, fieldIds: value.fieldIds, ...(value.includeTypes ? { includeTypes: true } : {}) }); },
    'workflow.run': async input => {
      const response = await fetch(`${(options.endpoint ?? '/api/application-data').replace(/\/$/, '')}/workflows`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) });
      if (response.status === 401) throw Object.assign(new Error('Sign in before running the Workflow. Your session may have expired.'), { code: 'WORKFLOW_REQUEST_DENIED', commitOutcome: 'not-committed' });
      if (response.status >= 500) throw new Error('The Workflow service is unavailable or timed out. The outcome is unknown; check the result before running it again.');
      if (!response.ok) throw Object.assign(new Error('WORKFLOW_REQUEST_DENIED'), { code: 'WORKFLOW_REQUEST_DENIED', commitOutcome: 'not-committed' });
      const result: unknown = await response.json();
      return result;
    },
  };
}
