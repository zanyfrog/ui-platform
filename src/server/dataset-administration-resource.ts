import type { SecurityResourceRef } from '@ui-platform/i-am/definitions';

/** The existing application-owned resource used by Dataset administration. */
export function datasetAdministrationResource(authorityId: string, applicationId: string): SecurityResourceRef {
  return { authorityId, applicationId, kind: 'artifact', id: 'datasets', parentId: applicationId };
}
