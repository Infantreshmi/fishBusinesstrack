/**
 * Reads text from a bill photo in the browser using Tesseract.js (loaded on first use from a CDN).
 * No bill image leaves the user's browser for OCR. Only the uploaded file is saved to the app server.
 */

const TESSERACT_URL = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';
let loader = null;

function loadTesseract() {
  if (window.Tesseract) return Promise.resolve(window.Tesseract);
  if (!loader) {
    loader = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = TESSERACT_URL;
      script.async = true;
      script.onload = () => (window.Tesseract ? resolve(window.Tesseract) : reject(new Error('OCR did not load')));
      script.onerror = () => {
        loader = null;
        reject(new Error('Could not load the OCR engine. Check your internet connection, or type the bill details in by hand.'));
      };
      document.head.append(script);
    });
  }
  return loader;
}

/** Recognises text in an image or PDF page. onProgress receives a 0..1 number. */
export async function readBillText(file, onProgress = () => {}) {
  const Tesseract = await loadTesseract();
  const worker = await Tesseract.createWorker('eng', 1, {
    logger: (m) => {
      if (m.status === 'recognizing text') onProgress(m.progress ?? 0);
    },
  });
  try {
    const { data } = await worker.recognize(file);
    return data.text ?? '';
  } finally {
    await worker.terminate();
  }
}
