const fs = require('node:fs');
const path = require('node:path');

const defaultSources = [
  path.join(__dirname, 'platform/current-plan-platform.drawio'),
  path.join(__dirname, 'services/core/current-plan-core.drawio'),
];

function publicationPaths(source) {
  source = path.resolve(source);
  const xml = fs.readFileSync(source, 'utf8');
  const page = xml.match(/<diagram\b[^>]*?\sname\s*=\s*(?:"([^"]+)"|'([^']+)')/u);
  if (!page) throw new Error('В исходнике нет названия страницы draw.io: ' + source);

  const name = (page[1] ?? page[2])
    .replace(/&(?:quot|apos);/gu, '')
    .replace(/&amp;/gu, ' и ')
    .replace(/\s+·\s+(?:утвержд[её]н|на рассмотрении)(?=\s+·|$)/giu, '')
    .replace(/\s+·\s+редакция \d+$/iu, '')
    .replace(/Легенда UML/iu, 'Легенда архитектурных схем')
    .replace(/\s*\(Core\)/giu, '')
    .replace(/\bWeb BFF\b/giu, 'Веб-бэкенд')
    .replace(/\bWeb\b/giu, 'Веб-интерфейс')
    .replace(/\bCRM\b/giu, 'Управление клиентами')
    .replace(/\bAI\b/giu, 'ИИ')
    .replace(/\bAPI\s+v(\d+)\b/giu, 'АПИ $1')
    .replace(/\bv(\d+)\b/giu, 'версия $1')
    .toLowerCase()
    .replace(/[^\p{L}\d]+/gu, '-')
    .replace(/^-|-$/gu, '');
  if (!/^[а-яё\d]+(?:-[а-яё\d]+)*$/u.test(name) || !/[а-яё]/u.test(name)) {
    throw new Error('Для публикации требуется название страницы на русском языке: ' + source);
  }

  const directory = path.dirname(source);
  const outputs = new Map([['png', path.join(directory, name + '.png')]]);
  if (defaultSources.some((defaultSource) => path.relative(defaultSource, source) === '')) {
    outputs.set('svg', path.join(directory, name + '.svg'));
    outputs.set('pdf', path.resolve(__dirname, '../../output/pdf', name + '.pdf'));
  }
  return outputs;
}

module.exports = { defaultSources, publicationPaths };
