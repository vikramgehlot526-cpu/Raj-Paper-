import fs from 'fs';
import path from 'path';
import {
  getArchiveSections,
  getLastSyncedAt,
  initializeArchiveStore,
} from '../server/pairingEngine.ts';
import { getNotificationsPayload } from '../server/notifications.ts';

async function main() {
  const publicDir = path.resolve(process.cwd(), 'public');
  const archivePath = path.resolve(publicDir, 'archive-snapshot.json');
  const notifsPath = path.resolve(publicDir, 'notifications-snapshot.json');

  await initializeArchiveStore();
  const archive = getArchiveSections({ q: '', pairedOnly: false });
  const notifs = getNotificationsPayload(getLastSyncedAt());

  if (archive.counts.totalFiles > 0) {
    if (!fs.existsSync(publicDir)) fs.mkdirSync(publicDir, { recursive: true });
    fs.writeFileSync(archivePath, JSON.stringify(archive), 'utf8');
    fs.writeFileSync(notifsPath, JSON.stringify(notifs), 'utf8');
    console.log(
      `Exported snapshot: ${archive.counts.totalFiles} PDFs (${archive.counts.rpscExams} RPSC + ${archive.counts.rssbExams} RSSB exams), ${notifs.items.length} alerts.`
    );
  } else if (fs.existsSync(archivePath)) {
    console.log('Keeping existing public/archive-snapshot.json (live sync returned 0 items).');
  } else {
    console.warn('No archive items available to export.');
  }
}

main().catch((err) => {
  console.error('Snapshot export failed:', err);
  process.exitCode = 0; // Never break APK build if existing snapshot is present
});
