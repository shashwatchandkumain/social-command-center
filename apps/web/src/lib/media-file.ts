import { UPLOAD_MIME_TYPES } from '@scc/shared';

export interface PreparedFile {
  file: File;
  poster: Blob | null;
  durationSeconds: number | null;
  width: number | null;
  height: number | null;
  converted: boolean;
}

const POSTER_EDGE = 720;
const toJpeg = (canvas: HTMLCanvasElement, quality: number) => new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', quality));

function draw(source: CanvasImageSource, w: number, h: number, maxEdge: number): HTMLCanvasElement {
  const scale = Math.min(1, maxEdge / Math.max(w, h));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  const c = canvas.getContext('2d')!;
  // JPEG has no transparency, so see-through areas become white instead of black.
  c.fillStyle = '#fff';
  c.fillRect(0, 0, canvas.width, canvas.height);
  c.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/** Reads size and length, makes a small preview picture, and turns PNG and WebP into the JPEG both platforms accept. */
export async function prepareFile(file: File): Promise<PreparedFile> {
  if (UPLOAD_MIME_TYPES[file.type] === 'video') return { file, converted: false, ...(await probeVideo(file)) };

  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) throw new Error(`“${file.name}” could not be opened. The file may be damaged.`);
  const { width, height } = bitmap;
  let output = file;
  if (file.type !== 'image/jpeg') {
    const blob = await toJpeg(draw(bitmap, width, height, Infinity), 0.93);
    if (blob) output = new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg', lastModified: file.lastModified });
  }
  const poster = await toJpeg(draw(bitmap, width, height, POSTER_EDGE), 0.82);
  bitmap.close();
  return { file: output, poster, durationSeconds: null, width, height, converted: output !== file };
}

/** Some valid files, such as MKV, cannot be decoded by the browser. They still upload, without a preview. */
function probeVideo(file: File): Promise<Omit<PreparedFile, 'file' | 'converted'>> {
  return new Promise((resolve) => {
    const video = document.createElement('video');
    const url = URL.createObjectURL(file);
    const info: Omit<PreparedFile, 'file' | 'converted'> = { poster: null, durationSeconds: null, width: null, height: null };
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(url);
      resolve(info);
    };
    const timer = setTimeout(finish, 12_000);
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.onerror = finish;
    video.onloadedmetadata = () => {
      if (Number.isFinite(video.duration) && video.duration > 0) info.durationSeconds = Math.round(video.duration * 1000) / 1000;
      if (video.videoWidth) {
        info.width = video.videoWidth;
        info.height = video.videoHeight;
      }
      // The first frame is often black, so look a little further in.
      video.currentTime = Math.min(1, (info.durationSeconds ?? 0) / 3);
    };
    video.onseeked = async () => {
      if (info.width && info.height) info.poster = await toJpeg(draw(video, info.width, info.height, POSTER_EDGE), 0.82).catch(() => null);
      finish();
    };
    video.src = url;
  });
}

/** Takes the frame on screen as a picture, for use as a cover. */
export async function captureFrame(video: HTMLVideoElement, name: string): Promise<File | null> {
  if (!video.videoWidth) return null;
  const blob = await toJpeg(draw(video, video.videoWidth, video.videoHeight, 1920), 0.92).catch(() => null);
  return blob && new File([blob], name, { type: 'image/jpeg' });
}
