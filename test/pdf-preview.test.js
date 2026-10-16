import test from 'node:test';
import assert from 'node:assert/strict';
import {getDocument} from 'pdfjs-dist/legacy/build/pdf.mjs';
import {createCanvas} from '@napi-rs/canvas';

function samplePdf() {
  const stream = 'BT /F1 18 Tf 20 100 Td (PDF preview works) Tj ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R 6 0 R] /Count 2 >>',
    [
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 240 160] /Resources ',
      '<< /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    ].join(''),
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    [
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 240 160] /Resources ',
      '<< /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    ].join(''),
  ];
  let doc = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((object, index) => {
    offsets.push(doc.length);
    doc += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = doc.length;
  doc +=
    'xref\n0 7\n0000000000 65535 f \n' +
    offsets
      .slice(1)
      .map(n => `${String(n).padStart(10, '0')} 00000 n \n`)
      .join('');
  doc += `trailer\n<< /Size 7 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new TextEncoder().encode(doc);
}

test('PDF renderer loads multiple pages, extracts text, and draws pixels', async () => {
  const task = getDocument({
    data: samplePdf(),
    isEvalSupported: false,
    standardFontDataUrl: new URL(
      '../node_modules/pdfjs-dist/standard_fonts/',
      import.meta.url,
    ).pathname,
  });
  try {
    const pdf = await task.promise;
    assert.equal(pdf.numPages, 2);
    for (const number of [1, 2]) {
      const page = await pdf.getPage(number);
      const content = await page.getTextContent();
      assert.ok(content.items.some(item => item.str === 'PDF preview works'));
      const viewport = page.getViewport({
        scale: 1,
      });
      const canvas = createCanvas(viewport.width, viewport.height);
      const context = canvas.getContext('2d');
      await page.render({
        canvasContext: context,
        viewport,
      }).promise;
      const pixels = context.getImageData(
        0,
        0,
        canvas.width,
        canvas.height,
      ).data;
      assert.ok(
        pixels.some((value, index) => index % 4 !== 3 && value < 100),
        'Text should produce dark pixels',
      );
    }
  } finally {
    await task.destroy();
  }
});
test('invalid PDF fails cleanly', async () => {
  const task = getDocument({
    data: new TextEncoder().encode('not a PDF'),
    isEvalSupported: false,
  });
  try {
    await assert.rejects(task.promise);
  } finally {
    await task.destroy();
  }
});
