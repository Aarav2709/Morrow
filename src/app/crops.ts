// which picture each cropped one was made from, kept for the vault in .morrow/crops.json. the name alone
// can't tell, pictures pasted into different pages are all called image.png and a name is free again once its
// file is deleted. a picture is known by its name and its size here, which still find it in a folder that moved
import type { FileId, FileMeta } from '../core/model';
import { dirname } from '../core/vault/paths';
import { desktop } from './platform/desktop';
import { getSession } from './workspace';

export interface Crop {
  name: string;
  size: number;
  from: string;
  fromSize: number;
}

const FILE = '.morrow/crops.json';
const MOST = 5000;

async function readCrops(): Promise<Crop[]> {
  try {
    const list = (JSON.parse((await desktop?.vault?.readText(FILE)) ?? '{}') as { crops?: unknown }).crops;
    if (!Array.isArray(list)) return [];
    return list.filter(
      (item: Partial<Crop> | null): item is Crop =>
        typeof item?.name === 'string' &&
        typeof item.size === 'number' &&
        typeof item.from === 'string' &&
        typeof item.fromSize === 'number',
    );
  } catch {
    return [];
  }
}

export async function rememberCrop(cropped: FileMeta, original: FileMeta): Promise<void> {
  const crop = { name: cropped.name, size: cropped.size, from: original.name, fromSize: original.size };
  const crops = [...(await readCrops()), crop].slice(-MOST);
  await desktop?.vault?.apply([{ op: 'write', path: FILE, text: `${JSON.stringify({ crops }, null, 2)}\n` }]);
}

// the picture a cropped one was made from, when it is still in the vault
export function originalOf(cropped: FileMeta, files: FileMeta[], crops: Crop[]): FileMeta | null {
  const beside = (file: FileMeta) => dirname(file.id) === dirname(cropped.id);
  const known = crops.filter((crop) => crop.name === cropped.name && crop.size === cropped.size).pop();
  if (known) {
    const same = files.filter((file) => file.name === known.from && file.size === known.fromSize);
    return same.find(beside) ?? same[0] ?? null;
  }
  // one cropped before this was kept has only its name to go by, and the folder it was saved in next to its
  // original. a picture of that name anywhere else is another picture
  const base = /^(.*)-cropped(?:[-\s(]*\d+\)?)?\.[^.]+$/i.exec(cropped.name)?.[1];
  if (!base) return null;
  const same = files.filter(
    (file) =>
      file.id !== cropped.id &&
      beside(file) &&
      file.type.startsWith('image/') &&
      file.name.replace(/\.[^.]+$/, '') === base,
  );
  return same.find((file) => file.type === cropped.type) ?? (same.length === 1 ? same[0]! : null);
}

export async function croppedFrom(fileId: FileId): Promise<FileMeta | null> {
  const [files, crops] = await Promise.all([getSession().listFiles(), readCrops()]);
  const cropped = files.find((file) => file.id === fileId);
  return cropped ? originalOf(cropped, files, crops) : null;
}
