/** The existing Dataset artifact contract, shared by source controls and service adapters. */
export type { DatasetSchema as AuthoringDatasetSchema } from '@ui-platform/artifacts';
export interface DatasetMigrationPreview {
  fieldId: string;
  fieldKey: string;
  defaultValue: boolean;
  fromVersion: number;
  toVersion: number;
  missingCount: number;
  invalidCount: number;
  previewToken: string;
}
export interface DatasetDevelopmentStatus {
  sourceChecksum: string; sourceValid: boolean; validated: boolean;
  publication?: { version: number; checksum: string };
  applied: boolean; connectedDatasetId?: string; connectedDatasetIds?: string[];
  appliedSchema?: import('@ui-platform/artifacts').DatasetSchema;
  connection: 'disconnected' | 'connecting' | 'ready' | 'unsupported' | 'failed';
  diagnostic?: string;
  capabilities: { fieldTypes: readonly string[]; relationships: boolean; labels: boolean; validationRules: readonly string[] };
}
