// Builds the React UI with esbuild.
//   node scripts/build.js          production build into build/
//   node scripts/build.js --dev    watch + dev server on http://127.0.0.1:3000
const fs = require('fs');
const path = require('path');
const esbuild = require('esbuild');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'build');
const dev = process.argv.includes('--dev');

const options = {
  absWorkingDir: ROOT,
  entryPoints: { main: 'src/index.js' },
  outdir: path.join(OUT, 'static'),
  bundle: true,
  platform: 'browser',
  target: 'chrome120',
  jsx: 'automatic',
  loader: { '.js': 'jsx' },
  minify: !dev,
  sourcemap: dev,
  logLevel: 'info',
  define: { 'process.env.NODE_ENV': JSON.stringify(dev ? 'development' : 'production') },
  // Reload the page after each rebuild while developing.
  banner: dev ? { js: "new EventSource('/esbuild').addEventListener('change', () => location.reload());" } : {}
};

function writeHtml() {
  const html = fs.readFileSync(path.join(ROOT, 'public/index.html'), 'utf-8').replace(
    '</head>',
    '  <link rel="stylesheet" href="./static/main.css" />\n    <script defer src="./static/main.js"></script>\n  </head>'
  );
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, 'index.html'), html);
}

async function main() {
  fs.rmSync(OUT, { recursive: true, force: true });
  writeHtml();
  if (!dev) return esbuild.build(options);
  const context = await esbuild.context(options);
  await context.watch();
  await context.serve({ servedir: OUT, host: '127.0.0.1', port: 3000 });
}

main().catch(err => {
  console.error(err.message);
  process.exit(1);
});
