import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import multer from 'multer';
import path from 'path';
import type { BoardType, UploadDocKind } from './shared/types.ts';
import {
  MAX_PDF_BYTES,
  deleteLocalUpload,
  findLocalUpload,
  getArchiveSections,
  getLastSyncedAt,
  initializeArchiveStore,
  runOfficialArchiveSync,
  sanitizeDownloadName,
  saveLocalUpload,
} from './server/pairingEngine.ts';
import {
  getNotificationsPayload,
  getVapidPublicKey,
  removePushSubscription,
  savePushSubscription,
  sendTestPushNotification,
} from './server/notifications.ts';

const PORT = Number(process.env.PORT) || 3000;
const app = express();

app.use(express.json({ limit: '50kb' }));

app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_PDF_BYTES, files: 1 },
  fileFilter: (_req, file, cb) => {
    const ok =
      (file.originalname || '').toLowerCase().endsWith('.pdf') ||
      file.mimetype === 'application/pdf' ||
      file.mimetype === 'application/octet-stream';
    if (!ok) {
      cb(new Error('Only .pdf files are allowed.'));
      return;
    }
    cb(null, true);
  },
});

// Two sections: RPSC and RSSB, grouped by Exam Name with verified paper code pairings
app.get('/api/archive', (req, res) => {
  const q = String(req.query.q || '');
  const pairedOnly = String(req.query.pairedOnly || '') === '1';
  const payload = getArchiveSections({ q, pairedOnly });
  res.json(payload);
});

app.post('/api/archive/sync', async (_req, res) => {
  try {
    const result = await runOfficialArchiveSync();
    res.json(result);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Sync failed.',
    });
  }
});

// Notifications feed & Web Push endpoints
app.get('/api/notifications', (_req, res) => {
  res.json(getNotificationsPayload(getLastSyncedAt()));
});

app.get('/api/push/public-key', (_req, res) => {
  try {
    res.json({ publicKey: getVapidPublicKey() });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Could not load VAPID key.' });
  }
});

app.post('/api/push/subscribe', (req, res) => {
  try {
    const result = savePushSubscription(req.body?.subscription ?? req.body);
    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Subscription failed.' });
  }
});

app.post('/api/push/unsubscribe', (req, res) => {
  const result = removePushSubscription(req.body?.endpoint);
  res.json(result);
});

app.post('/api/notifications/test', async (req, res) => {
  try {
    const endpoint = typeof req.body?.endpoint === 'string' ? req.body.endpoint : undefined;
    const result = await sendTestPushNotification(endpoint);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Test push failed.' });
  }
});

// Stream ONLY locally uploaded user PDFs (official .gov.in PDFs download directly on client)
app.get('/api/files/:id/pdf', (req, res) => {
  const { id } = req.params;
  if (!/^[a-f0-9]{14}$/i.test(id)) {
    res.status(400).json({ error: 'Invalid PDF ID.' });
    return;
  }

  const found = findLocalUpload(id);
  if (!found) {
    res.status(404).json({ error: 'Uploaded PDF file not found.' });
    return;
  }

  const download = String(req.query.download || '') === '1';
  const fileName = sanitizeDownloadName(
    `${found.item.board}_${found.item.examName}_${found.item.paperCode || ''}_${found.item.paperLabel}_${found.item.year}`,
    `${found.item.board}_${found.item.year}`
  );

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader(
    'Content-Disposition',
    `${download ? 'attachment' : 'inline'}; filename="${fileName}"`
  );
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.sendFile(found.filePath);
});

app.post('/api/files/upload', upload.single('file'), (req, res) => {
  const rawBoard = String(req.body?.board || '').toUpperCase();
  if (rawBoard !== 'RPSC' && rawBoard !== 'RSSB') {
    res.status(400).json({ error: 'Select board: RPSC or RSSB.' });
    return;
  }
  const board: BoardType = rawBoard;
  const examName = typeof req.body?.examName === 'string' ? req.body.examName : '';
  const paperLabel = typeof req.body?.paperLabel === 'string' ? req.body.paperLabel : '';
  const paperCode = typeof req.body?.paperCode === 'string' ? req.body.paperCode : '';
  const year = Number(req.body?.year);
  const rawKind = String(req.body?.docKind || 'final');
  const docKind: UploadDocKind =
    rawKind === 'qp' ? 'qp' : rawKind === 'prov' ? 'prov' : 'final';

  if (!req.file?.buffer) {
    res.status(400).json({ error: 'Please choose a PDF file.' });
    return;
  }

  try {
    const item = saveLocalUpload({
      board,
      examName,
      paperLabel,
      paperCode,
      year,
      docKind,
      buffer: req.file.buffer,
    });
    res.status(201).json({ item });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Upload failed.',
    });
  }
});

app.delete('/api/files/:id', (req, res) => {
  const { id } = req.params;
  if (!/^[a-f0-9]{14}$/i.test(id)) {
    res.status(400).json({ error: 'Invalid ID.' });
    return;
  }
  const removed = deleteLocalUpload(id);
  if (!removed) {
    res.status(404).json({ error: 'Uploaded PDF not found.' });
    return;
  }
  res.json({ ok: true });
});

app.use(
  (
    err: unknown,
    _req: express.Request,
    res: express.Response,
    next: express.NextFunction
  ) => {
    if (err instanceof multer.MulterError) {
      res.status(400).json({
        error:
          err.code === 'LIMIT_FILE_SIZE'
            ? 'PDF must be 20 MB or smaller.'
            : err.message,
      });
      return;
    }
    if (err instanceof Error) {
      res.status(400).json({ error: err.message });
      return;
    }
    next();
  }
);

async function startServer(): Promise<void> {
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexHtml = path.resolve(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build not found.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`RajPaper PDF server running on http://localhost:${PORT}`);
    void initializeArchiveStore();

    // Auto-monitor official RSSB & RPSC feeds every 30 minutes and push alerts on new uploads
    const AUTO_SYNC_MS = 30 * 60 * 1000;
    const timer = setInterval(() => {
      void runOfficialArchiveSync().catch(() => undefined);
    }, AUTO_SYNC_MS);
    timer.unref();
  });
}

startServer().catch((err) => {
  console.error('Server failed to start:', err);
  process.exit(1);
});
