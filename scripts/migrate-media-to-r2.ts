import fs from 'node:fs/promises';
import path from 'node:path';
import { validateAndSanitizeImage } from '../server/services/imageProcessor';
import { r2Storage } from '../server/services/r2Storage';

const UPLOADS_DIR = path.resolve(process.cwd(), 'uploads');
const SAFE_LEGACY_FILENAME = /^[a-zA-Z0-9._-]{1,180}$/;

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const force = process.argv.includes('--force');

  if (!r2Storage.isConfigured()) {
    console.error(
      'Error: Cloudflare R2 is not configured. Missing:',
      r2Storage.getMissingConfigFields().join(', '),
    );
    process.exit(1);
  }

  let files: string[] = [];
  try {
    const entries = await fs.readdir(UPLOADS_DIR, { withFileTypes: true });
    files = entries.filter((e) => e.isFile() && SAFE_LEGACY_FILENAME.test(e.name)).map((e) => e.name);
  } catch {
    console.log('No local uploads/ directory found; nothing to migrate.');
    return;
  }

  console.log(`Found ${files.length} legacy file(s) in uploads/. dryRun=${dryRun}, force=${force}`);
  const mapping: Record<string, string> = {};

  for (const filename of files) {
    const filePath = path.resolve(UPLOADS_DIR, filename);
    const oldUrl = `/media/${filename}`;
    const targetKey = `legacy-media/${filename}`;
    const targetUrl = r2Storage.getPublicUrl(targetKey);

    const exists = await r2Storage.exists(targetKey);
    if (exists && !force) {
      console.log(`[SKIP] ${oldUrl} -> ${targetUrl} (already in R2)`);
      mapping[oldUrl] = targetUrl;
      continue;
    }

    if (dryRun) {
      console.log(`[DRY-RUN] Would upload ${oldUrl} -> ${targetUrl}`);
      mapping[oldUrl] = targetUrl;
      continue;
    }

    const raw = await fs.readFile(filePath);
    const sanitized = await validateAndSanitizeImage(raw);
    const stored = await r2Storage.uploadImage({
      buffer: sanitized.buffer,
      contentType: sanitized.mime,
      ext: sanitized.ext,
      explicitKey: targetKey,
    });
    console.log(`[UPLOADED] ${oldUrl} -> ${stored.url} (${stored.sizeBytes} bytes)`);
    mapping[oldUrl] = stored.url;
  }

  console.log('\nURL mapping (source local files were preserved untouched):');
  console.log(JSON.stringify(mapping, null, 2));
}

main().catch((err) => {
  console.error('Migration script failed:', err);
  process.exit(1);
});
