import { createManagedPromotionTarget } from '../src/server/managed-promotion.js';
import { environments } from '../src/server/builder-promotion.js';

const [config, environment] = process.argv.slice(2);
const id = environments.find(value => value === environment);
if (!config || !id) throw new Error('MANAGED_PROMOTION_CONFIGURATION_AND_ENVIRONMENT_REQUIRED');
const { server, port } = await createManagedPromotionTarget(config, id);
server.listen(port, '127.0.0.1', () => console.info('Managed schema promotion target ready for ' + id));
