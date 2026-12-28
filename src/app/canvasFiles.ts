// the cards that show files on a canvas
import { inRows } from '../core/canvas';
import type { CanvasNode } from '../core/canvas';
import type { FileMeta } from '../core/model';
import { fileUrl } from './platform/attachments';
import { newId } from './platform/files';

interface Size {
  width: number;
  height: number;
}

const LARGEST = 360;
const SMALLEST = 80;
// what is no picture is its name on a card
const NAME: Size = { width: 260, height: 60 };

// a picture's card has its shape. a large one is made to fit among other cards, a tiny one can still be picked
export function cardSize(picture: Size | null): Size {
  if (!picture) return NAME;
  const long = Math.max(picture.width, picture.height);
  const scale = Math.min(LARGEST, Math.max(SMALLEST, long)) / long;
  return {
    width: Math.max(SMALLEST / 2, Math.round(picture.width * scale)),
    height: Math.max(SMALLEST / 2, Math.round(picture.height * scale)),
  };
}

function pictureSize(url: string): Promise<Size | null> {
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => {
      const { naturalWidth: width, naturalHeight: height } = image;
      resolve(width > 0 && height > 0 ? { width, height } : null);
    };
    image.onerror = () => resolve(null);
    image.src = url;
  });
}

// files as cards beside each other. `placeFor` says where they start, by how much room they take and by the first
// of them
export async function fileCards(
  files: FileMeta[],
  placeFor: (room: Size, first: Size) => { x: number; y: number },
): Promise<CanvasNode[]> {
  const sizes = await Promise.all(
    files.map(async (file) => {
      const url = file.type.startsWith('image/') ? await fileUrl(file.id) : null;
      return cardSize(url ? await pictureSize(url) : null);
    }),
  );
  if (!sizes[0]) return [];
  const spots = inRows(sizes, { x: 0, y: 0 });
  const room = {
    width: Math.max(...spots.map((spot, index) => spot.x + sizes[index]!.width)),
    height: Math.max(...spots.map((spot, index) => spot.y + sizes[index]!.height)),
  };
  const start = placeFor(room, sizes[0]);
  return files.map((file, index) => ({
    id: newId().replace(/-/g, '').slice(0, 16),
    type: 'file',
    file: file.id,
    x: Math.round(start.x + spots[index]!.x),
    y: Math.round(start.y + spots[index]!.y),
    ...sizes[index]!,
  }));
}
