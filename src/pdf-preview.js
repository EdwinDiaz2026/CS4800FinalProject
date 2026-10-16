// Render document bytes ourselves; no browser PDF plug-in or embedded frame.
let library;
const viewers = new Set();
export function clearPdfPreviews() {
  for (const dispose of viewers) {
    dispose();
  }
  viewers.clear();
}

async function pdfLibrary() {
  if (!library) {
    library = import('/node_modules/pdfjs-dist/build/pdf.mjs')
      .then(pdf => {
        pdf.GlobalWorkerOptions.workerSrc =
          '/node_modules/pdfjs-dist/build/pdf.worker.mjs';
        return pdf;
      })
      .catch(error => {
        library = null;
        throw error;
      });
  }
  return library;
}

export async function renderPdfPreview(node, blob, name) {
  let disposed = false;
  let loading;
  let documentTask;
  let renderTask;
  let busy = false;
  let pageNumber = 1;
  let zoom = 1;
  let observer;
  let resizeTimer;
  let pendingResize = false;
  const dispose = () => {
    disposed = true;
    observer?.disconnect();
    clearTimeout(resizeTimer);
    renderTask?.cancel();
    if (loading) {
      loading.destroy().catch(() => {});
    }
    viewers.delete(dispose);
  };
  viewers.add(dispose);
  node.textContent = 'Loading PDF…';
  try {
    const pdf = await pdfLibrary();
    const data = new Uint8Array(await blob.arrayBuffer());
    if (disposed || !node.isConnected) {
      dispose();
      return;
    }
    loading = pdf.getDocument({
      data,
      isEvalSupported: false,
      cMapUrl: '/node_modules/pdfjs-dist/cmaps/',
      cMapPacked: true,
      standardFontDataUrl: '/node_modules/pdfjs-dist/standard_fonts/',
      wasmUrl: '/node_modules/pdfjs-dist/wasm/',
    });
    loading.onPassword = () => {
      if (!disposed) {
        node.textContent =
          'This PDF is password-protected. Download it to open with your password.';
      }
      dispose();
    };
    documentTask = await loading.promise;
    if (disposed || !node.isConnected) {
      dispose();
      return;
    }
    const toolbar = document.createElement('div');
    toolbar.className = 'pdf-toolbar';
    const status = document.createElement('span');
    status.setAttribute('aria-live', 'polite');

    function button(label, action) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.className = 'secondary';
      b.onclick = action;
      toolbar.append(b);
      return b;
    }

    const previous = button('←', () => {
      pageNumber--;
      draw();
    });
    previous.setAttribute('aria-label', 'Previous PDF page');
    toolbar.append(status);
    const next = button('→', () => {
      pageNumber++;
      draw();
    });
    next.setAttribute('aria-label', 'Next PDF page');
    const smaller = button('−', () => {
      zoom = Math.max(0.5, zoom - 0.25);
      draw();
    });
    smaller.setAttribute('aria-label', 'Zoom out PDF');
    const larger = button('+', () => {
      zoom = Math.min(2, zoom + 0.25);
      draw();
    });
    larger.setAttribute('aria-label', 'Zoom in PDF');
    const area = document.createElement('div');
    area.className = 'pdf-page-area';
    const canvas = document.createElement('canvas');
    canvas.setAttribute('role', 'img');
    area.append(canvas);
    const textDetails = document.createElement('details');
    textDetails.className = 'pdf-text';
    const summary = document.createElement('summary');
    summary.textContent = 'Page text';
    const text = document.createElement('pre');
    textDetails.append(summary, text);
    node.replaceChildren(toolbar, area, textDetails);

    function update() {
      previous.disabled = busy || pageNumber === 1;
      next.disabled = busy || pageNumber === documentTask.numPages;
      smaller.disabled = busy || zoom <= 0.5;
      larger.disabled = busy || zoom >= 2;
      status.textContent = `Page ${pageNumber} of ${documentTask.numPages} · ${Math.round(zoom * 100)}%`;
    }

    async function draw() {
      busy = true;
      update();
      try {
        const page = await documentTask.getPage(pageNumber);
        if (disposed || !node.isConnected) {
          return;
        }
        const base = page.getViewport({
          scale: 1,
        });
        const width = Math.max(180, Math.min(node.clientWidth || 480, 1200));
        const viewport = page.getViewport({
          scale: (width / base.width) * zoom,
        });
        const ratio = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = Math.ceil(viewport.width * ratio);
        canvas.height = Math.ceil(viewport.height * ratio);
        canvas.style.width = `${viewport.width}px`;
        canvas.style.height = `${viewport.height}px`;
        canvas.setAttribute(
          'aria-label',
          `${name}, page ${pageNumber} of ${documentTask.numPages}. Expand Page text for readable content.`,
        );
        renderTask = page.render({
          canvasContext: canvas.getContext('2d'),
          viewport,
          transform: [ratio, 0, 0, ratio, 0, 0],
          background: '#fff',
        });
        await renderTask.promise;
        const content = await page.getTextContent();
        if (disposed) {
          return;
        }
        text.textContent =
          content.items
            .map(item => item.str + (item.hasEOL ? '\n' : ' '))
            .join('') || 'No selectable text on this page (it may be a scan).';
      } catch (error) {
        if (!disposed) {
          text.textContent =
            'This page could not be rendered. Try another page or download the PDF.';
          textDetails.open = true;
        }
      } finally {
        if (!disposed) {
          busy = false;
          update();
          if (pendingResize) {
            pendingResize = false;
            void draw();
          }
        }
      }
    }

    await draw();
    if (!disposed) {
      let width = node.clientWidth;
      observer = new ResizeObserver(() => {
        if (Math.abs(node.clientWidth - width) < 2) {
          return;
        }
        width = node.clientWidth;
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => {
          if (disposed) {
            return;
          }
          if (busy) {
            pendingResize = true;
          } else {
            void draw();
          }
        }, 120);
      });
      observer.observe(node);
    }
  } catch (error) {
    if (!disposed) {
      node.textContent =
        'Unable to preview this PDF. It may be damaged or unsupported. You can still download it.';
      dispose();
    }
  }
}
