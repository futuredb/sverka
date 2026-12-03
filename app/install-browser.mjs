import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
const root=path.dirname(fileURLToPath(import.meta.url));
const r=spawnSync(process.execPath,[path.join(root,'node_modules/playwright/cli.js'),'install',...(process.argv.length>2?process.argv.slice(2):['chromium','webkit'])],{
  stdio:'inherit',env:{...process.env,PLAYWRIGHT_BROWSERS_PATH:path.join(root,'.browsers')}
});
process.exit(r.status ?? 1);
