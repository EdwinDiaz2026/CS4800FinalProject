import {cp, mkdir, rm} from 'node:fs/promises';

// Only browser assets belong in the public deployment, never server sources.
await rm('public', {recursive: true, force: true});
await mkdir('public', {recursive: true});
for (const file of ['welcome.html', 'hosted.html', 'call.html', 'src']) {
  await cp(file, `public/${file}`, {recursive: true});
}
for (const directory of ['build', 'wasm', 'standard_fonts', 'cmaps']) {
  await cp(
    `node_modules/pdfjs-dist/${directory}`,
    `public/node_modules/pdfjs-dist/${directory}`,
    {recursive: true},
  );
}
