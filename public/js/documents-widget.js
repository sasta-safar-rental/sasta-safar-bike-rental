function loadImageElement(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('decode failed')); };
    img.src = url;
  });
}

// Decodes any image the browser can read (incl. HEIC on iPhone Safari),
// applies EXIF rotation, downsizes to maxSize px on the long edge and
// re-encodes as JPEG. Phone photos are often 5-10 MB; sending them raw as
// base64 JSON was slow/unreliable and HEIC/WEBP could not be used in PDFs.
async function imageFileToJpegDataUrl(file, maxSize, quality) {
  let source;
  try {
    source = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch (e) {
    try {
      source = await loadImageElement(file);
    } catch (e2) {
      throw new Error(`Could not read "${file.name || 'photo'}". Please upload a JPG or PNG image.`);
    }
  }
  const w = source.width;
  const h = source.height;
  const scale = Math.min(1, maxSize / Math.max(w, h));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff'; // transparent PNGs would otherwise turn black
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  if (source.close) source.close();
  return canvas.toDataURL('image/jpeg', quality);
}

function jpegFileName(name) {
  const base = String(name || 'document').replace(/\.[^.]+$/, '');
  return `${base}.jpg`;
}

async function fetchRentalDocuments(rentalId) {
  const res = await fetch(`/api/rentals/${rentalId}/documents`);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to load documents');
  return data.documents || [];
}

async function uploadRentalDocument(rentalId, file) {
  // 1600px keeps ID/DL scans legible while staying well under the upload limit.
  const dataUrl = await imageFileToJpegDataUrl(file, 1600, 0.85);
  const res = await fetch(`/api/rentals/${rentalId}/documents`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fileName: jpegFileName(file.name), dataUrl }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Failed to upload ${file.name}`);
  return data.document;
}

function renderDocumentsGrid(docs) {
  if (!docs || !docs.length) return '<p class="doc-empty">No documents uploaded yet.</p>';
  return `<div class="doc-grid">${docs.map((doc) => `
    <a class="doc-thumb" href="${escapeHtml(doc.url)}" target="_blank" rel="noopener" title="${escapeHtml(doc.fileName)}">
      <img src="${escapeHtml(doc.url)}" alt="${escapeHtml(doc.fileName)}">
      <span class="doc-thumb-name">${escapeHtml(doc.fileName)}</span>
    </a>
  `).join('')}</div>`;
}
