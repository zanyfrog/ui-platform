import { createManagedPromotionTarget } from './managed-promotion.js';
import { environments } from './builder-promotion.js';

const [config, environment] = process.argv.slice(2);
const id = environments.find(value => value === environment);
if (!config || !id || process.argv.length !== 4) throw new Error('MANAGED_PROMOTION_CONFIGURATION_AND_ENVIRONMENT_REQUIRED');
const { server, port } = await createManagedPromotionTarget(config, id);
server.listen(port, '127.0.0.1', () => console.info('Managed schema promotion target ready for ' + id));

function shutdown() {
  server.close(error => { if (error) process.exitCode = 1; });
}
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
