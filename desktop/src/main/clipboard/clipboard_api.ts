import { clipboard, ClipboardItem, nativeImage } from 'electron';

// ClipboardItem resolves formats lazily. A format can disappear before getType
// completes, so allow the remaining representations of the item to be read.
async function readBlob(item: Electron.ClipboardItem, type: string) {
  const data = await item.getType(type).catch((): null => null);
  return data instanceof Blob ? data : null;
}

export async function readClipboardMimeText(
  items: Electron.ClipboardItem[],
  mimeType: string
): Promise<string | null> {
  for (const item of items) {
    const type = item.types.find((name) => name.toLowerCase() === mimeType.toLowerCase());
    if (!type) continue;
    const blob = await readBlob(item, type);
    if (blob) return blob.text();
  }
  return null;
}

export async function readClipboardImage(items: Electron.ClipboardItem[]) {
  for (const item of items) {
    const types = item.types.filter((type) => /^image\//i.test(type));
    // Prefer a lossless bitmap when an app also advertises SVG or JPEG.
    types.sort((a, b) => Number(b === 'image/png') - Number(a === 'image/png'));
    for (const type of types) {
      const blob = await readBlob(item, type);
      if (!blob?.size) continue;
      const image = nativeImage.createFromBuffer(Buffer.from(await blob.arrayBuffer()));
      if (!image.isEmpty()) return image;
    }
  }
  return null;
}

export async function writeClipboardImage(png: Uint8Array) {
  const blob = new Blob([Uint8Array.from(png)], { type: 'image/png' });
  await clipboard.write([new ClipboardItem({ 'image/png': blob })]);
}
