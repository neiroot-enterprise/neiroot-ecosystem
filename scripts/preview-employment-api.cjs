// Build the proposed contract without advertising unimplemented routes in paths.
const source = require('../docs/api/openapi.json');

function preview({ 'x-employment-paths': changes, ...api } = source) {
  const paths = { ...api.paths };
  for (const [path, methods] of Object.entries(changes)) {
    paths[path] = { ...paths[path], ...methods };
  }
  return { ...api, info: { ...api.info, title: 'Neiroot — проект API сотрудников (этап 2)' }, paths };
}

if (require.main === module) process.stdout.write(JSON.stringify(preview(), null, 2) + '\n');
module.exports = preview;
