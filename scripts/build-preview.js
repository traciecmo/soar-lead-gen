// Builds (1) public/ for the server and (2) preview/infuse-prospecting.html, a single self-contained
// page that runs the real service layer in the browser with synthetic data.
import { build } from 'esbuild';
import { mkdirSync, readFileSync, writeFileSync, copyFileSync } from 'node:fs';

mkdirSync('public', { recursive: true });
mkdirSync('preview', { recursive: true });
await build({ entryPoints: ['web/main-server.js'], bundle: true, format: 'esm', target: 'es2022', outfile: 'public/app.js', minify: true, legalComments: 'none' });
copyFileSync('web/styles.css', 'public/styles.css');
copyFileSync('web/index.html', 'public/index.html');

const out = await build({ entryPoints: ['web/main-preview.js'], bundle: true, format: 'iife', target: 'es2022', write: false, minify: true, legalComments: 'none' });
const js = out.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const css = readFileSync('web/styles.css', 'utf8');
const html = `<title>InfuseOS Prospecting</title>
<meta name="claude:viewport-fit-sides" content="cover">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Instrument+Sans:wght@400;500;600&family=Newsreader:opsz,wght@6..72,500;6..72,600&family=IBM+Plex+Mono:wght@400&display=swap">
<style>
${css}
body::before { content: ""; position: fixed; inset: 0 0 auto; height: env(safe-area-inset-top, 0px); z-index: 10; background: var(--bg); }
</style>
<div id="app"><p style="padding:24px">Loading synthetic demo workspace…</p></div>
<script>
${js}
</script>
`;
writeFileSync('preview/infuse-prospecting.html', html);
console.log(`public/ built; preview ${(html.length / 1024).toFixed(0)} KB`);
