import { existsSync } from 'node:fs';
import { bootstrap, startWorker } from './bootstrap.js';
import { createApp } from './app.js';

const env = process.env;
const { store, platform, prod } = bootstrap(env);
if (!existsSync('public/index.html')) {
  console.error('public/ is missing. Run `npm run build:preview` first (it also builds the server UI).');
  process.exit(1);
}
const port = Number(env.PORT || 8787);
const app = createApp({ platform, store, publicDir: 'public', secureCookies: env.FI_SECURE_COOKIES ? env.FI_SECURE_COOKIES === 'true' : prod });
app.listen(port, env.HOST || '127.0.0.1', () => {
  console.log(`InfuseOS Prospecting on http://${env.HOST || '127.0.0.1'}:${port}`);
  console.log(`paid providers ${platform.config.allowPaidProviders ? 'ENABLED' : 'disabled'} · live CRM ${platform.config.allowLiveCrm ? 'ENABLED' : 'disabled'} · AI wording ${platform.ai ? 'on' : 'off (template)'}`);
});
if (env.FI_INLINE_WORKER !== 'false') startWorker(platform);
