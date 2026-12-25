// CommonJS entrypoint for cPanel Phusion Passenger ("Application startup file: app.cjs").
import('./dist/server/src/index.js').catch((err) => {
  console.error('Failed to start Peerpod server:', err);
  process.exit(1);
});
