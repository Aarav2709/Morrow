// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import type { FileMeta } from '../../core/model';
import { originalOf } from '../crops';
import { areaForRatio, dragArea } from './CropDialog';

describe('cropping a picture', () => {
  it('starts a shape as large as fits, in the middle', () => {
    expect(areaForRatio(null, { width: 400, height: 200 })).toEqual({ x: 0, y: 0, w: 1, h: 1 });
    // a square in a picture twice as wide as tall is half its width
    expect(areaForRatio(1, { width: 400, height: 200 })).toEqual({ x: 0.25, y: 0, w: 0.5, h: 1 });
  });

  it('keeps the frame inside the picture as it is dragged', () => {
    const start = { x: 0.2, y: 0.2, w: 0.5, h: 0.5 };
    expect(dragArea(start, 'move', 0.6, -0.5, null, 1)).toEqual({ x: 0.5, y: 0, w: 0.5, h: 0.5 });
    const wider = dragArea(start, 'e', 0.9, 0, null, 1);
    expect(wider.x + wider.w).toBe(1);
  });

  it('goes back to the picture it was made from, never to another of the same name', () => {
    const file = (id: string, size: number, type = 'image/png'): FileMeta => {
      return { id, name: id.split('/').pop()!, type, size, createdAt: 0 };
    };
    const elsewhere = file('attachments/Garden/image.png', 900);
    const original = file('attachments/Trip/image.png', 500);
    const cropped = file('attachments/Trip/image-cropped.png', 120);
    const crops = [{ name: 'image-cropped.png', size: 120, from: 'image.png', fromSize: 500 }];
    expect(originalOf(cropped, [elsewhere, original, cropped], crops)).toBe(original);
    // still found when the page and its folder moved, but not when only a picture of its name is left
    const moved = file('attachments/Travel/image.png', 500);
    expect(originalOf(cropped, [elsewhere, moved, cropped], crops)).toBe(moved);
    expect(originalOf(cropped, [elsewhere, cropped], crops)).toBeNull();
    const reused = file('attachments/Trip/image.png', 777);
    expect(originalOf(cropped, [elsewhere, reused, cropped], crops)).toBeNull();
  });

  it('takes a crop made before originals were kept to the picture it was saved next to', () => {
    const file = (id: string, type = 'image/png'): FileMeta => {
      return { id, name: id.split('/').pop()!, type, size: 1, createdAt: 0 };
    };
    const elsewhere = file('attachments/Garden/image.png');
    const original = file('attachments/Trip/image.png');
    const cropped = file('attachments/Trip/image-cropped 2.png');
    expect(originalOf(cropped, [elsewhere, original, cropped], [])).toBe(original);
    expect(originalOf(cropped, [elsewhere, cropped], [])).toBeNull();
    expect(originalOf(original, [elsewhere, original, cropped], [])).toBeNull();
  });

  it('holds its shape when a ratio is picked', () => {
    const square = dragArea({ x: 0, y: 0, w: 0.5, h: 0.5 }, 'se', 0.2, 0, 1, 1);
    expect(square.w).toBeCloseTo(0.7);
    expect(square.h).toBeCloseTo(0.7);
  });
});
