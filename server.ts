import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { store } from './src/db/store.js';
import { createRouter } from './src/routes/index.js';
import { startTelegramBot, stopTelegramBot } from './src/services/telegram.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = fs.existsSync(path.join(__dirname, 'views'))
  ? __dirname
  : path.resolve(__dirname, '..');

const PORT = Number(process.env.PORT || 3000);
const HOST = '0.0.0.0';

const app = express();
app.set('trust proxy', 1);

app.use(cors());
app.use(
  rateLimit({
    windowMs: 60 * 1000,
    max: 100,
    standardHeaders: true,
    legacyHeaders: false,
  })
);

// Preserve rawBody for webhook signature verification
app.use(
  express.json({
    verify: (req, _res, buf) => {
      (req as Request & { rawBody?: Buffer }).rawBody = buf;
    },
  })
);
app.use(
  express.urlencoded({
    extended: true,
    verify: (req, _res, buf) => {
      (req as Request & { rawBody?: Buffer }).rawBody = buf;
    },
  })
);

app.use((_req: Request, res: Response, next) => {
  res.setHeader('Server', 'neo146-infogate');
  next();
});

const staticDir = path.join(projectRoot, 'static');
app.use('/static', express.static(staticDir));
app.get('/favicon.ico', (_req: Request, res: Response) => {
  res.sendFile(path.join(staticDir, 'favicon.ico'));
});
app.get('/logo.png', (_req: Request, res: Response) => {
  res.sendFile(path.join(staticDir, 'logo.png'));
});

const viewsDir = path.join(projectRoot, 'views');
app.use('/', createRouter(viewsDir));

// Periodic privacy-focused cleanup job (every 1 hour)
const cleanupInterval = setInterval(
  () => {
    store.purgeOldMessageData();
  },
  60 * 60 * 1000
);

startTelegramBot();

const server = app.listen(PORT, HOST, () => {
  console.log(`neo146 server listening on http://${HOST}:${PORT}`);
});

function shutdown() {
  console.log('Завершение работы сервера...');
  clearInterval(cleanupInterval);
  stopTelegramBot();
  server.close(() => {
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
