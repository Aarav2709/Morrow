// the cards of a gallery: how wide they are, the picture on each and the shape it has
import { fileList } from './database';
import { walk } from './doc';
import type { CardsDef, DatabaseDef, DocNode, PageMeta } from './model';

export const CARD_SIZE = { min: 120, max: 480, start: 220 };
// how high a picture is for its width
export const CARD_RATIO = { min: 0.25, max: 2, start: 0.6 };

const PICTURE = /\.(png|jpe?g|gif|webp|avif|svg|bmp)$/i;
export const isPicture = (path: string): boolean => PICTURE.test(path);

function pictureInWords(doc: DocNode | undefined): string | null {
  let found: string | null = null;
  if (doc)
    walk(doc, (node) => {
      if (!found && node.type === 'image' && typeof node.attrs?.fileId === 'string')
        found = node.attrs.fileId;
      return !found;
    });
  return found;
}

// the picture on the card of a row, written the way a page's cover is: a gradient or a file of the vault.
// until a place for it is picked it is the first there is in the row's words, its files, or its cover
export function cardPicture(
  cards: CardsDef | undefined,
  page: PageMeta,
  doc: DocNode | undefined,
  database: DatabaseDef,
): string | null {
  const inFiles = (id?: string) =>
    database.properties
      .filter((prop) => prop.type === 'files' && (id === undefined || prop.id === id))
      .flatMap((prop) => fileList(page.properties[prop.id]))
      .find(isPicture) ?? null;
  switch (cards?.image) {
    case 'none':
      return null;
    case 'cover':
      return page.cover;
    case 'content':
      return pictureInWords(doc);
    case 'property':
      // a property deleted since leaves the way it starts
      if (database.properties.some((prop) => prop.id === cards.imageProp)) return inFiles(cards.imageProp);
  }
  return pictureInWords(doc) ?? inFiles() ?? page.cover;
}
