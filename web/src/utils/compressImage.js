/**
 * 物料图片上传前压缩：限制边长与体积，避免 Base64 JSON 触发「请求实体过大」。
 */

const DEFAULT_MAX_EDGE = 1920;
/** 压缩后二进制目标上限（Base64 约再膨胀 33%，仍远低于后端 20MB） */
const DEFAULT_MAX_BYTES = 1.5 * 1024 * 1024;

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('图片无法读取'));
    };
    img.src = url;
  });
}

function canvasToBlob(canvas, type, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) reject(new Error('图片压缩失败'));
        else resolve(blob);
      },
      type,
      quality
    );
  });
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

function drawScaled(img, maxEdge) {
  let { width, height } = img;
  const longest = Math.max(width, height);
  if (longest > maxEdge) {
    const scale = maxEdge / longest;
    width = Math.round(width * scale);
    height = Math.round(height * scale);
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);
  return canvas;
}

/**
 * @param {Blob|File} file
 * @param {{ maxEdge?: number, maxBytes?: number }} [options]
 * @returns {Promise<{ dataUrl: string, fileName: string, mimeType: string, compressed: boolean, bytes: number }>}
 */
export async function compressImageForUpload(file, options = {}) {
  const maxEdge = options.maxEdge ?? DEFAULT_MAX_EDGE;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const originalName = file.name || `paste-${Date.now()}.png`;
  const originalSize = file.size || 0;

  // 已很小且是常见格式时可直接上传，跳过重编码
  if (originalSize > 0 && originalSize <= maxBytes && /^image\/(jpeg|png|webp)$/i.test(file.type)) {
    const dataUrl = await blobToDataUrl(file);
    return {
      dataUrl,
      fileName: originalName,
      mimeType: file.type,
      compressed: false,
      bytes: originalSize,
    };
  }

  const img = await loadImage(file);
  let edge = maxEdge;
  let quality = 0.85;
  let blob = null;

  for (let attempt = 0; attempt < 8; attempt += 1) {
    const canvas = drawScaled(img, edge);
    blob = await canvasToBlob(canvas, 'image/jpeg', quality);
    if (blob.size <= maxBytes) break;
    if (quality > 0.5) {
      quality = Math.max(0.5, quality - 0.1);
    } else {
      edge = Math.round(edge * 0.75);
      quality = 0.75;
    }
  }

  const base = originalName.replace(/\.[^.]+$/, '') || `paste-${Date.now()}`;
  const fileName = `${base}.jpg`;
  const dataUrl = await blobToDataUrl(blob);

  return {
    dataUrl,
    fileName,
    mimeType: 'image/jpeg',
    compressed: true,
    bytes: blob.size,
  };
}
