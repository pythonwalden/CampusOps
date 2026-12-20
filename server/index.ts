// 最小入口：先验证工具链（tsx / esbuild / node 启动），后续任务会替换为真实应用工厂。
import { serve } from '@hono/node-server';
import { Hono } from 'hono';

const app = new Hono();
app.get('/api/health', (c) => c.json({ ok: true }));

const port = Number(process.env.PORT ?? 3000);
serve({ fetch: app.fetch, port, hostname: '127.0.0.1' }, (info) => {
  console.log(`campusops listening on http://127.0.0.1:${info.port}`);
});
