const test = require('node:test');
const assert = require('node:assert/strict');
const source = require('../docs/api/openapi.json');
const preview = require('./preview-employment-api.cjs');

test('preview replaces individual operations without mutating the live contract', () => {
  const before = structuredClone(source);
  const target = preview();
  assert.deepEqual(source, before);
  assert.ok(!('x-employment-paths' in target));
  for (const path of new Set([...Object.keys(source.paths), ...Object.keys(source['x-employment-paths'])])) {
    assert.deepEqual(target.paths[path], { ...source.paths[path], ...source['x-employment-paths'][path] });
  }
  assert.ok(source.paths['/api/v2/me/employment-history'].get);
  assert.ok(target.paths['/api/v2/me/employment-history'].get);
});

test('references, operation names and path parameters resolve in the preview', () => {
  const api = preview();
  const resolve = ref => {
    assert.ok(ref.startsWith('#/'));
    const value = ref.slice(2).split('/').reduce((obj, key) => obj?.[key.replaceAll('~1', '/').replaceAll('~0', '~')], api);
    assert.ok(value, ref);
    return value;
  };
  function visit(value) {
    if (!value || typeof value !== 'object') return;
    if (value.$ref) resolve(value.$ref);
    Object.values(value).forEach(visit);
  }
  visit(api);
  const ids = new Set();
  for (const [path, methods] of Object.entries(api.paths)) {
    for (const op of Object.values(methods)) {
      if (!op.responses) continue;
      if (op.operationId) {
        assert.ok(!ids.has(op.operationId), op.operationId);
        ids.add(op.operationId);
      }
      const params = [...(methods.parameters || []), ...(op.parameters || [])].map(p => p.$ref ? resolve(p.$ref) : p);
      const names = params.filter(p => p.in === 'path' && p.required).map(p => p.name);
      assert.deepEqual(names.sort(), [...path.matchAll(/\{([^}]+)\}/g)].map(m => m[1]).sort(), path);
    }
  }
});

test('both directories share the status filter and dismissal can remain pending', () => {
  const { paths, components } = preview();
  const enterprise = '/api/v2/enterprises/{enterpriseId}/employees';
  for (const path of ['/api/v2/me/employees', enterprise]) {
    const params = paths[path].get.parameters.map(p => p.$ref ? components.parameters[p.$ref.split('/').pop()] : p);
    assert.equal(params.find(p => p.name === 'status').schema.$ref, '#/components/schemas/WorkFilter');
    for (const name of ['departmentId', 'positionId']) assert.ok(params.some(p => p.name === name));
  }
  assert.deepEqual(components.schemas.WorkFilter.enum, ['working','connected','pending','expired','revoked','declined','error','suspended','dismissed','all']);
  assert.ok(paths[enterprise + '/{employeeId}/dismissals'].post.responses[202]);
});

test('a stale employee card can be distinguished from a later hire', () => {
  const { paths, components } = preview();
  const card = '/api/v2/enterprises/{enterpriseId}/employees/{employeeId}';
  const correction = paths[card].patch.requestBody.content['application/json'].schema;
  assert.equal(correction.$ref, '#/components/schemas/WorkCorrection');
  assert.ok(components.schemas.WorkCorrection.required.includes('periodId'));
  assert.equal(components.schemas.WorkCorrection.minProperties, 2);
  for (const [path, method] of [['', 'get'], ['', 'post'], ['', 'delete'], ['/refresh', 'post']]) {
    const op = paths[card + '/invitation' + path][method];
    const params = op.parameters.map(p => p.$ref ? components.parameters[p.$ref.split('/').pop()] : p);
    const period = params.find(p => p.name === 'periodId' && p.in === 'query');
    assert.ok(period?.required);
    assert.equal(period.schema.format, 'uuid');
    assert.ok(op.responses[409]);
    if (method !== 'get') {
      for (const name of ['X-CSRF-Token', 'Idempotency-Key']) {
        assert.ok(params.some(p => p.in === 'header' && p.name === name && p.required));
      }
    }
  }
});
