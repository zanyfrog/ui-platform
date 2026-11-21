import path from 'node:path';
import { fileURLToPath } from 'node:url';
import config from './vite.config.js';

export default {
  ...config,
  build: { ...config.build, rollupOptions: { input: path.join(path.dirname(fileURLToPath(import.meta.url)), 'promotion-rehearsal.html') } },
};
