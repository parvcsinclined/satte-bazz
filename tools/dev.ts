// For working on the code: game server on 5200 and a page that updates itself on 5199.
import path from 'node:path';
import { createServer } from 'vite';
import { startServer } from '../server/index.ts';
import { Link } from '../server/link.ts';
const root = path.resolve(import.meta.dirname, '..');
await startServer({ root, port: 5200, speed: Number(process.env.SPEED ?? 1), dataDir: process.env.DATA ?? undefined, link: new Link() });
const v = await createServer({ configFile: path.join(root, 'vite.config.ts'), server: { host: true } });
await v.listen();
v.printUrls();
