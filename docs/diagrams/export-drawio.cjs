// Run from any directory. With no file arguments, refresh both architecture diagrams.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const version = '29.6.6';
const release = 'https://github.com/jgraph/drawio-desktop/releases/tag/v' + version;
const architecturePDFs = new Map([
  ['architecture.drawio', 'neiroot-saas-architecture.pdf'],
  ['core-architecture.drawio', 'neiroot-core-architecture.pdf'],
]);

function findEditor() {
  if (process.env.DRAWIO_BIN) return process.env.DRAWIO_BIN;
  if (process.platform === 'win32') {
    const locations = [
      process.env.ProgramFiles, process.env['ProgramFiles(x86)'],
      path.join(os.homedir(), 'AppData', 'Local', 'Programs'),
    ];
    for (const location of locations.filter(Boolean)) {
      const executable = path.join(location, 'draw.io', 'draw.io.exe');
      if (fs.existsSync(executable)) return executable;
    }
    return 'draw.io.exe';
  }
  if (process.platform === 'darwin') {
    for (const dir of ['/Applications', path.join(os.homedir(), 'Applications')]) {
      const executable = path.join(dir, 'draw.io.app/Contents/MacOS/draw.io');
      if (fs.existsSync(executable)) return executable;
    }
  }
  return 'drawio';
}

function runEditor(executable, args, profile, timeout) {
  return execFileSync(executable, [...args, '--user-data-dir=' + profile], {
    encoding: 'utf8', windowsHide: true, timeout,
    env: { ...process.env, DRAWIO_DISABLE_UPDATE: 'true' },
  });
}

function checkEditor(executable, profile) {
  let output;
  try {
    output = runEditor(executable, ['--version'], profile, 30000).trim();
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    throw new Error('draw.io Desktop не найден. Нужна версия ' + version + '. ' + release);
  }
  if (!output.split(/\r?\n/).includes(version)) {
    throw new Error('Версия draw.io Desktop: ' + (output || 'не определена') +
      '. Нужна версия ' + version + '. ' + release);
  }
}

// Desktop 29.6.6 exports SVG with a transparent canvas even when the page has a fill.
// Ask Desktop to decode the file so compressed and uncompressed editor saves work alike.
function restoreSvgBackground(executable, profile, source, temp, svgFile) {
  const xml = path.join(temp, 'model.xml');
  runEditor(executable, ['--export', '--format', 'xml', '--uncompressed', '--output', xml, source], profile, 120000);
  const model = fs.readFileSync(xml, 'utf8');
  const color = /<mxGraphModel\b[^>]*\bbackground="(#[0-9a-f]{6})"/i.exec(model)?.[1];
  if (color) {
    const svg = fs.readFileSync(svgFile, 'utf8');
    const background = '<rect width="100%" height="100%" fill="' + color + '"/>';
    fs.writeFileSync(svgFile, svg.replace(/<svg\b[^>]*>/, tag => tag + background));
  }
}

function exportDiagram(executable, source, profile) {
  if (path.extname(source) !== '.drawio' || !fs.statSync(source).isFile()) {
    throw new Error('Ожидался файл .drawio: ' + source);
  }
  const stem = source.slice(0, -'.drawio'.length);
  const outputs = new Map([['png', stem + '.png']]);
  const pdf = path.dirname(source) === __dirname && architecturePDFs.get(path.basename(source));
  if (pdf) {
    outputs.set('svg', stem + '.svg');
    outputs.set('pdf', path.resolve(__dirname, '../../output/pdf', pdf));
  }
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'neiroot-drawio-'));
  try {
    for (const format of outputs.keys()) {
      const file = path.join(temp, 'export.' + format);
      const args = ['--export', '--format', format, '--border', '16', '--output', file];
      if (format === 'pdf') args.push('--crop');
      if (format === 'svg') args.push('--svg-theme', 'light');
      runEditor(executable, [...args, source], profile, 120000);
      if (format === 'svg') restoreSvgBackground(executable, profile, source, temp, file);
      if (!fs.statSync(file).size) throw new Error('Пустой экспорт: ' + file);
    }
    for (const [format, destination] of outputs) {
      fs.mkdirSync(path.dirname(destination), { recursive: true });
      fs.copyFileSync(path.join(temp, 'export.' + format), destination);
      console.log(path.relative(process.cwd(), destination));
    }
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'neiroot-drawio-profile-'));
try {
  const executable = findEditor();
  checkEditor(executable, profile);
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--check') {
    console.log('draw.io Desktop ' + version);
  } else {
    const sources = args.length ? args : [...architecturePDFs.keys()].map(name => path.join(__dirname, name));
    for (const source of sources) exportDiagram(executable, path.resolve(source), profile);
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  fs.rmSync(profile, { recursive: true, force: true, maxRetries: 4 });
}
