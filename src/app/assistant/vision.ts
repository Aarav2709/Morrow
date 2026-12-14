// the pictures on a page, for an assistant allowed to see them. each is made smaller first, models
// only look at about 1568 pixels on the long side, and a smaller file is quicker to send
import { fileIdsInDoc } from '../../core/doc';
import type { PageId } from '../../core/model';
import type { AssistantImage } from '../platform/desktop';
import { getSession, getState } from '../workspace';

const MAX_SIDE = 1568;
// pictures from one page, past that the rest are left for the assistant to ask about
export const MAX_PICTURES = 4;
const DRAWABLE = /^image\/(png|jpeg|gif|webp|bmp|avif)$/;

export interface PagePictures {
  ids: string[];
  images: AssistantImage[];
}

// the pictures on a page not sent before, in the order they are on it
export async function picturesOn(pageId: PageId, sent: ReadonlySet<string>): Promise<PagePictures> {
  const page = getState().pages[pageId];
  const doc = getState().docs[pageId];
  const found: PagePictures = { ids: [], images: [] };
  if (!page || page.encrypted || !doc || getSession().unreadable.has(pageId)) return found;
  for (const id of fileIdsInDoc(doc)) {
    if (found.images.length >= MAX_PICTURES) break;
    if (sent.has(id)) continue;
    const file = await getSession()
      .getFile(id)
      .catch(() => null);
    if (!file || !DRAWABLE.test(file.meta.type)) continue;
    const image = await smaller(file.data, file.meta.type).catch(() => null);
    if (!image) continue;
    found.ids.push(id);
    found.images.push(image);
  }
  return found;
}

async function smaller(data: ArrayBuffer, type: string): Promise<AssistantImage | null> {
  const bitmap = await createImageBitmap(new Blob([data], { type }));
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height, 1));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext('2d');
  if (!context) return null;
  // see-through parts are shown on white, the way they look on a page
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
  if (!blob) return null;
  const url = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('unreadable'));
    reader.readAsDataURL(blob);
  });
  const comma = url.indexOf(',');
  return comma > 0 ? { mediaType: 'image/jpeg', data: url.slice(comma + 1) } : null;
}
