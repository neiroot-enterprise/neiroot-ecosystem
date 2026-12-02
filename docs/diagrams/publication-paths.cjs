const path = require('node:path');

const defaultSources = [
  path.join(__dirname, 'platform/действующий-архитектурный-план-платформа.drawio'),
  path.join(__dirname, 'services/core/действующий-архитектурный-план-ядро.drawio'),
];

function publicationPaths(source) {
  source = path.resolve(source);
  const name = path.basename(source, '.drawio');
  if (!/^[а-яё\d]+(?:-[а-яё\d]+)*$/u.test(name) || !/[а-яё]/u.test(name)) {
    throw new Error('Имя исходника draw.io должно быть на русском языке в нижнем регистре с дефисами: ' + source);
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
