// 把 server/ 打成单文件 ESM，生产用 `node dist-server/index.mjs` 启动，不需要 tsx。
import { build } from 'esbuild';

await build({
  entryPoints: ['server/index.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  outfile: 'dist-server/index.mjs',
  sourcemap: true,
  logLevel: 'info',
  // hono / @hono/node-server 里有 CJS 的 require('node:...')，ESM 产物需要这个垫片。
  banner: {
    js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);",
  },
});
