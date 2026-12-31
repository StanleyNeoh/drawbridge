export function createCanvas(width: number, height: number) {
  if (width <= 0 || height <= 0 || width * height > 64 * 1024 * 1024) throw new Error("Image exceeds canvas limits.");
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return Object.assign(canvas, {
    toBuffer: (format: string) => new Promise<Buffer>((resolve, reject) =>
      canvas.toBlob(blob => {
        if (!blob) return reject(new Error("Could not encode the image."));
        blob.arrayBuffer().then(bytes => resolve(Buffer.from(bytes)), reject);
      }, format)),
  });
}

export async function loadImage(bytes: Uint8Array) {
  const image = new Image();
  const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)]));
  try {
    image.src = url;
    await image.decode();
    return image;
  } finally { URL.revokeObjectURL(url); }
}
