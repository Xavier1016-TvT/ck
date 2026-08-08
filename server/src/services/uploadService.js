import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { AppError } from '../utils/AppError.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const uploadsRoot = path.resolve(__dirname, '../../uploads');

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

/**
 * 保存 base64 文件到 uploads/{subdir}/
 * @returns 相对路径（相对 server 根），如 uploads/bom/xxx.xlsx
 */
export function saveBase64File(subdir, fileName, base64Data) {
  if (!base64Data) return null;
  const safeName = String(fileName || 'file.bin')
    .replace(/[\\/:*?"<>|]/g, '_')
    .slice(0, 120);
  const stamp = Date.now();
  const dir = path.join(uploadsRoot, subdir);
  ensureDir(dir);
  const finalName = `${stamp}_${safeName}`;
  const abs = path.join(dir, finalName);

  let raw = String(base64Data);
  const comma = raw.indexOf(',');
  if (raw.startsWith('data:') && comma >= 0) raw = raw.slice(comma + 1);

  try {
    fs.writeFileSync(abs, Buffer.from(raw, 'base64'));
  } catch {
    throw new AppError('文件保存失败', 500);
  }
  return path.join('uploads', subdir, finalName).replace(/\\/g, '/');
}

export function resolveUploadAbs(relPath) {
  if (!relPath) return null;
  const abs = path.resolve(
    path.join(__dirname, '../..'),
    String(relPath).replace(/^[/\\]+/, '')
  );
  if (!abs.startsWith(uploadsRoot)) return null;
  return abs;
}
