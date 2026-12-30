// يولّد أيقونات PWA ‏(PNG) من public/icon.svg أثناء البناء،
// حتى لا يحتاج المستودع إلى ملفات ثنائية. تُستدعى تلقائيًا عبر prebuild.
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = path.join(root, 'public', 'icon.svg');
const sizes = [192, 512];

await mkdir(path.join(root, 'public'), { recursive: true });

for (const size of sizes) {
  const output = path.join(root, 'public', `icon-${size}.png`);
  await sharp(source, { density: 300 })
    .resize(size, size)
    .png()
    .toFile(output);
  console.log(`generated public/icon-${size}.png (${size}x${size})`);
}
