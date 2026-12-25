// Builds the in-browser Peerpod server: demo/dist/peerpod-demo-server.js
import * as esbuild from 'esbuild';
import { fileURLToPath } from 'node:url';
import { cpSync, mkdirSync } from 'node:fs';
const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const shim = {
  name: 'peerpod-demo-shims',
  setup(b) {
    const map = {
      pg: './src/shims/pg.ts', express: './src/shims/express.ts', 'node:crypto': './src/shims/crypto.ts',
      'node:fs': './src/shims/misc.ts', 'node:fs/promises': './src/shims/misc.ts', 'node:path': './src/shims/misc.ts',
      'node:util': './src/shims/misc.ts', 'node:http': './src/shims/misc.ts', ws: './src/shims/misc.ts', nodemailer: './src/shims/misc.ts',
    };
    b.onResolve({ filter: /^(pg|express|ws|nodemailer|node:[a-z/]+)$/ }, (a) => (map[a.path] ? { path: here(map[a.path]) } : { path: a.path, external: true }));
    // Swap the WebSocket hub and disk storage for in-browser versions.
    b.onResolve({ filter: /realtime\.ts$/ }, (a) => (a.importer.includes('/server/src') ? { path: here('./src/shims/realtime.ts') } : undefined));
    b.onResolve({ filter: /storage\.ts$/ }, (a) => (a.importer.includes('/server/src') ? { path: here('./src/shims/storage.ts') } : undefined));
  },
};
mkdirSync(here('./dist'), { recursive: true });
await esbuild.build({
  entryPoints: [here('./src/browser-server.ts')],
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  outfile: here('./dist/peerpod-demo-server.js'),
  inject: [here('./src/shims/globals.ts')],
  loader: { '.sql': 'text', '.wasm': 'file', '.data': 'file', '.tar.gz': 'file' },
  nodePaths: [here('../server/node_modules'), here('./node_modules')],
  plugins: [shim],
  minify: true,
  sourcemap: false,
  logLevel: 'warning',
});
// PGlite loads these next to the bundle at runtime.
// pgcrypto is looked up one folder up from the bundle.
import { readFileSync, writeFileSync } from "node:fs";
const bundle = here("./dist/peerpod-demo-server.js");
writeFileSync(bundle, readFileSync(bundle, "utf8").replace(`new URL("../pgcrypto.tar.gz",import.meta.url)`, `new URL("./pgcrypto.tar.gz",import.meta.url)`));
for (const f of ['pglite.wasm', 'initdb.wasm']) cpSync(here(`./node_modules/@electric-sql/pglite/dist/${f}`), here(`./dist/${f}`));
// pglite.data and the pgcrypto bundle ship together in one .zip (some hosts serve only common file types).
import { execFileSync } from 'node:child_process';
execFileSync('python3', ['-c', `import zipfile,sys
z=zipfile.ZipFile(sys.argv[1],'w')
z.write(sys.argv[2],'pglite.data',compress_type=zipfile.ZIP_DEFLATED,compresslevel=9)
z.write(sys.argv[3],'pgcrypto.tar.gz',compress_type=zipfile.ZIP_STORED)
z.close()`, here('./dist/pglite-files.zip'), here('./node_modules/@electric-sql/pglite/dist/pglite.data'), here('./node_modules/@electric-sql/pglite/dist/pgcrypto.tar.gz')]);
console.log('built');
