import { expect, it } from 'vitest';
import { datasetAdministrationResource } from '../src/server/dataset-administration-resource.js';
import { roleAdministrationState } from '../src/server/role-administration.js';

it('exposes the existing Dataset administration resource without a prior grant and excludes foreign resources', () => {
  const own = datasetAdministrationResource('v1-development-authority', 'app');
  const foreign = datasetAdministrationResource('v1-development-authority', 'other');
  const config = { resourceAuthorityId: 'v1-development-authority', systemResourceId: 'platform', platformAdministratorPermissionId: 'platform.admin', applicationAdministratorPermissionId: 'app.admin', deploymentId: 'test', recoveryCapabilityId: 'none', bootstrapCapabilityId: 'none' };
  const result = roleAdministrationState([], 'app', 'actor', 1, config, undefined, [
    { name: 'Dataset administration', resource: own }, { name: 'Foreign', resource: foreign },
  ]);
  expect(result.resources).toEqual([{ name: 'Dataset administration', resource: own }]);
  expect(result.roles).toEqual([]);
});
