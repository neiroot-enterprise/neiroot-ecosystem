// Проверочная модель требований 10.7. Не используется приложением или сервером.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const cases = require('../docs/api/individual-permissions.cases.json');
const draft = require('../docs/api/individual-permissions.preview.json');
const api = require('../docs/api/openapi.json');

const matrix = fs.readFileSync(path.join(__dirname, '../docs/work/employee-access-matrix.md'), 'utf8');
const ids = new Set([...matrix.matchAll(/^\| (10\.\d+[а-я]?) ·/gm)].map(m => m[1]));
const level = { manager: 1, admin: 2, owner: 3 };
const covers = (root, target) => root === '*' || root === target || target.startsWith(root + '/');
const depth = root => root === '*' ? 0 : root.split('/').length;

// One normal work action, for one employee and one resolved target path.
// Bases and effective contract scopes are already filtered by enterprise and action.
function decision({target, rules, period = 'p1', active = true, role = false, bases = [], contracts = []}) {
  const applies = root => covers(root, target);
  const matches = rules.filter(([tenant, p, , root]) =>
    active && tenant === 'A' && p === period && applies(root));
  matches.sort((a,b) => level[b[2]] - level[a[2]] || depth(b[3]) - depth(a[3]));
  const effect = matches[0]?.[4];
  const independent = contracts.some(applies);
  const work = active && (effect ? effect === 'allow' : role || bases.some(applies));
  return { allowed: independent || work, warning: independent && effect === 'deny' };
}

for (const [i,c] of cases.entries()) {
  test(c.id + ' / ' + (i+1) + ' / ' + c.target, () => {
    assert(ids.has(c.id));
    const expected = {allowed:c.expected, warning:c.warning ?? false};
    for (const rules of [c.rules, [...c.rules].reverse()]) {
      assert.deepEqual(decision({...c, rules}), expected);
    }
  });
}

test('D86: восстановление доступа по снятию запрета проверяется во всех ветвях', () => {
  const paths = ['sales','sales/retail','sales/wholesale'];
  const parent = ['A','p1','manager','sales','allow'];
  const deny = ['A','p1','manager','sales/wholesale','deny'];
  function safe(before, after, editor) {
    return paths.every(target =>
      decision({target,rules:before}).allowed || !decision({target,rules:after}).allowed ||
      decision({target,rules:editor}).allowed);
  }
  assert(!safe([parent,deny],[parent],[parent,deny]));
  assert(safe([parent,deny],[parent],[parent]));
  assert(safe([deny],[],[]));
});

test('D87: назначение на уровне предприятия, отличие явного запрета от отсутствия права', () => {
  // При прочих выполненных условиях назначения. Не применяется к прямой выдаче D86.
  const allowed = (prohibited, additions) => !additions.some(([action,root]) =>
    prohibited.some(([blocked,scope]) => blocked === action && (covers(scope,root) || covers(root,scope))));
  assert(allowed([], [['dismiss','*']]));
  assert(!allowed([['dismiss','*']], [['hire','*'],['dismiss','*']]));
  assert(allowed([['move_departments','sales']], [['move_departments','logistics']]));
  assert(!allowed([['move_departments','sales/retail']], [['move_departments','sales']]));
});

test('D79: совмещение, перевод и независимая область', () => {
  const current = [['sales','placement'],['logistics','independent'],['*','enterprise']];
  const remaining = placements => current.filter(([root,binding]) =>
    binding !== 'placement' || placements.some(p => covers(root,p))).map(([root])=>root);
  assert.deepEqual(remaining(['sales/retail','buying']), ['sales','logistics','*']);
  assert.deepEqual(remaining(['sales/wholesale']), ['sales','logistics','*']);
  assert.deepEqual(remaining(['buying']), ['logistics','*']);
});

test('D75, D84, D85: скрытые записи не влияют на счётчики и сброс', () => {
  const entries = [['sales','manager'],['sales/retail','manager'],['sales','admin'],
    ['sales','owner'],['sales/wholesale','manager'],['finance','manager']];
  const visible = entries.filter(([root])=>covers('sales',root));
  const removable = visible.filter(([,author])=>level[author] <= level.manager);
  assert.deepEqual([removable.length,visible.length-removable.length],[3,2]);
  assert.deepEqual(entries.filter(x=>!removable.includes(x)),[entries[2],entries[3],entries[5]]);
});

test('D80: фильтрация истории до пагинации, отзыв полномочия и одинаковое время', () => {
  const events = [
    ['A','anna','finance',3], ['A','anna','sales/new',2], ['B','anna','sales',5],
    ['A','boris','sales',4], ['A','anna','sales',1], ['A','anna','*',6],
  ];
  // All timestamps are equal; keyset order uses the event id as tie breaker.
  const page = (roots, before = Infinity) => {
    const rows = events.filter(([t,employee,root,id])=>t==='A' && employee==='anna' &&
      roots.some(r=>covers(r,root)) && id<before).map(e=>e[3]).sort((a,b)=>b-a);
    return [rows[0], rows.length>1 ? rows[0] : undefined];
  };
  assert.deepEqual(page(['sales']),[2,2]);
  assert.deepEqual(page(['sales'],2),[1,undefined]);
  assert.deepEqual(page([],2),[undefined,undefined]);
  assert.deepEqual(page(['sales/new']),[2,undefined]);
});

test('Предварительный API: пути изолированы, ссылки разрешаются, изменения защищены', () => {
  const preview = structuredClone(api);
  const proposals = draft['x-employment-paths'];
  for (const [name, schema] of Object.entries(draft.components.schemas)) {
    assert(!Object.hasOwn(preview.components.schemas,name),name);
    preview.components.schemas[name]=schema;
  }
  for(const [route, methods] of Object.entries(proposals)) {
    assert(!api.paths[route] && !api['x-employment-paths'][route],route);
    for(const [verb,op] of Object.entries(methods)){
      if(verb!=='post')continue;
      assert(op.parameters.some(p=>p.$ref?.endsWith('/WorkHeaderXCSRFToken')));
      if(!route.endsWith('/preview'))assert(op.parameters.some(p=>p.$ref?.endsWith('/WorkHeaderIdempotencyKey')));
    }
  }
  JSON.stringify(draft,(k,v)=>{
    if(k==='$ref')assert(v.split('/').slice(1).reduce((a,b)=>a?.[b],preview),v);
    return v;
  });
  const event=preview.components.schemas.IndividualEvent;
  for(const key of ['previous','current','periodId','operationId','scope','actor','occurredAt'])assert(event.required.includes(key));
  assert(event.properties.kind.enum.includes('assignment_end'));
});
