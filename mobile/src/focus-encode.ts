import encode from '@jsquash/webp/encode.js';
self.onmessage = async ({ data }: { data: ImageData }) => {
  try {
    const bytes = await encode(data, { quality: 85 });
    self.postMessage(new Blob([bytes], { type: 'image/webp' }));
  } catch {
    self.postMessage(null);
  }
};
