// CommonJS entrypoint for cPanel Phusion Passenger ("Application startup file: app.cjs").
const fs = require('node:fs');
const path = require('node:path');

const envPath = path.join(__dirname, '.env');
if (typeof process.loadEnvFile === 'function' && fs.existsSync(envPath)) {
  process.loadEnvFile(envPath);
}

import('./dist/server/src/index.js').catch((err) => {
  console.error('Failed to start Peerpod server:', err);
  process.exit(1);
});
