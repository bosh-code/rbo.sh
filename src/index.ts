import { Elysia } from 'elysia';
import { cors } from '@elysia/cors';
import { staticPlugin } from '@elysia/static';
import { initLogger, log } from 'evlog';
import { evlog, useLogger } from 'evlog/elysia';

initLogger({
  env: {
    service: 'rbo.sh',
    environment: 'development'
  }
});

const app = new Elysia()
  .use(evlog({}))
  .use(cors({
    origin: [/.*\.rbo\.sh$/, /.*\.bosher\.co.nz$/, 'http://localhost:3000']
  }))
  .use(await staticPlugin({
    prefix: '/',
    indexHTML: true
  }))
  .listen(3000);

log.info('rbo.sh', `server running at http://${app.server?.hostname}:${app.server?.port}`);
