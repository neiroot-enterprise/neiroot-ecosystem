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
function individualEffect({target, rules, period = 'p1', active = true}) {
  const applies = root => covers(root, target);
  const matches = rules.filter(([tenant, p, , root]) =>
    active && tenant === 'A' && p === period && applies(root));
  matches.sort((a,b) => level[b[2]] - level[a[2]] || depth(b[3]) - depth(a[3]));
  return matches[0]?.[4];
}

function workAllowed(facts) {
  const {target, active = true, role = false, bases = []} = facts;
  const effect = individualEffect(facts);
  return active && (effect ? effect === 'allow' : role || bases.some(root => covers(root, target)));
}

function decision(facts) {
  const {target, contracts = []} = facts;
  const applies = root => covers(root, target);
  const effect = individualEffect(facts);
  const independent = contracts.some(applies);
  return { allowed: independent || workAllowed(facts), warning: independent && effect === 'deny' };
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
    return !gainsOutsideEditor({rules:before}, after, {rules:editor}, paths).length;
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

// Cross-check one action at three scope levels, including overlaps with contracts.
// The oracle scans from the target outwards within each author level, without sorting.
test('D75, D77, D81, D88: все сочетания трёх уровней области, автора и основания', () => {
  const roots = ['*', 'sales', 'sales/retail'];
  function options(root) {
    return [null, ...Object.keys(level).flatMap(author =>
      ['allow', 'deny'].map(effect => ['A', 'p1', author, root, effect]))];
  }
  let checked = 0;
  for (const company of options(roots[0])) {
    for (const branch of options(roots[1])) {
      for (const local of options(roots[2])) {
        const rules = [local, branch, company].filter(Boolean);
        const first = ['owner', 'admin', 'manager'].map(l => rules.find(r => r[2] === l)).find(Boolean);
        for (const role of [false, true]) {
          for (const contract of [false, true]) {
            const expected = {
              allowed: contract || (first ? first[4] === 'allow' : role),
              warning: contract && first?.[4] === 'deny',
            };
            for (const order of [rules, [...rules].reverse()]) {
              const facts = {target: roots[2], rules: order, role, contracts: contract ? ['sales'] : []};
              assert.deepEqual(decision(facts), expected, JSON.stringify(facts));
              checked++;
            }
          }
        }
      }
    }
  }
  assert.equal(checked, 2744);
});

const salesPaths = ['sales', 'sales/retail', 'sales/retail/east', 'sales/wholesale'];

// The caller has already checked D74–D76, D78 and scope visibility.
// Compare the whole branch, including descendants with no explicit rule of their own.
function gainsOutsideEditor(facts, after, editor, targets = salesPaths) {
  return targets.filter(target =>
    !workAllowed({...facts, target}) &&
    workAllowed({...facts, target, rules: after}) &&
    !workAllowed({...editor, target}));
}

test('D90: снятие запрета возвращает только применимое право, D86 проверяет потомков', () => {
  const exception = ['A', 'p1', 'manager', 'sales/retail', 'allow'];
  const inherited = ['A', 'p1', 'admin', 'sales', 'deny'];
  const expired = ['A', 'p0', 'manager', 'sales/wholesale', 'allow'];
  const foreign = ['B', 'p1', 'owner', 'sales', 'allow'];
  const after = [exception, expired, foreign];
  const facts = {rules: [...after, inherited]};
  assert.deepEqual(salesPaths.map(target => decision({...facts, target}).allowed),
    [false, false, false, false]);
  assert.deepEqual(gainsOutsideEditor(facts, after, {rules: [], bases: ['sales/wholesale']}),
    ['sales/retail', 'sales/retail/east']);
  assert.deepEqual(gainsOutsideEditor(facts, after, {rules: [], bases: ['sales/retail']}), []);
  assert.deepEqual(salesPaths.map(target => decision({rules: after, target}).allowed),
    [false, true, true, false]);
  assert(!decision({rules: after, target: 'sales/retail', active: false}).allowed);
});

test('D77, D83, D88, D90: перенос, смена редакции и снятие ограничения', () => {
  // Paths are projections of stable department IDs, refreshed after each move.
  const path = new Map([[1, 'sales'], [2, 'logistics/retail']]);
  const stored = [[1, 'owner', 'deny'], [2, 'manager', 'allow']];
  const read = (contracts, rows = stored) => decision({
    target: path.get(2) + '/east', contracts,
    rules: rows.map(([id, author, effect]) => ['A', 'p1', author, path.get(id), effect]),
  });
  assert(read([]).allowed);
  path.set(2, 'sales/retail');
  assert.deepEqual(read(['sales/retail']), {allowed: true, warning: true});
  assert.deepEqual(read(['sales/wholesale']), {allowed: false, warning: false});
  assert(read([], [stored[1]]).allowed);
  assert.deepEqual(stored[1], [2, 'manager', 'allow']);
});

// Only pre-authorized visible rows may enter candidates. Other rows still affect access.
function resetPlan(facts, candidates, editor) {
  const remaining = removed => facts.rules.filter(r => !removed.includes(r));
  const unsafe = removed => gainsOutsideEditor(facts, remaining(removed), editor);
  let removed = candidates.filter(r => !unsafe([r]).length);
  while (removed.length) {
    const blocked = unsafe(removed);
    if (!blocked.length) break;
    const safe = removed.filter(r => r[4] !== 'deny' || !blocked.some(t => covers(r[3], t)));
    assert(safe.length < removed.length, 'нельзя подтвердить безопасность сброса');
    removed = safe;
  }
  return {removed, rules: remaining(removed)};
}

test('D85, D86, D91: по одному допустимо, совместно нельзя, порядок не влияет', () => {
  const parent = ['A', 'p1', 'manager', 'sales', 'deny'];
  const child = ['A', 'p1', 'manager', 'sales/retail', 'deny'];
  const other = ['A', 'p1', 'manager', 'sales/wholesale', 'allow'];
  const hidden = ['A', 'p1', 'admin', 'buying', 'deny'];
  const editor = {rules: [], bases: ['sales/wholesale']};
  const visible = [parent, child, other];
  const facts = {rules: [...visible, hidden], bases: ['sales/retail']};
  for (const single of visible) assert.deepEqual(resetPlan(facts, [single], editor).removed, [single]);
  for (const order of [visible, [child, other, parent], [other, parent, child], [...visible].reverse()]) {
    const plan = resetPlan(facts, order, editor);
    assert.deepEqual(plan.removed, [other]);
    assert.deepEqual(plan.rules, [parent, child, hidden]);
    assert.deepEqual([plan.removed.length, visible.length - plan.removed.length], [1, 2]);
  }
  assert.deepEqual(resetPlan(facts, [parent, child], editor).removed, []);
  assert.deepEqual(resetPlan(facts, visible, {rules: [], bases: ['sales']}).rules, [hidden]);
  assert.deepEqual(resetPlan({...facts, bases: []}, visible, editor).rules, [hidden]);
});

// D92: model one enterprise recovery. A separately archived department stays dormant.
function recover(snapshot, mode, facts) {
  assert(['resume', 'basic'].includes(mode));
  const history = [...snapshot.history];
  const rows = [];
  for (const row of snapshot.rows) {
    if (row.tenant !== facts.tenant) {
      rows.push(row);
      continue;
    }
    const delegation = row.binding === 'delegation';
    const valid = facts.periods.includes(row.period) &&
      (delegation ? facts.managers.includes(row.assignment) :
        row.binding !== 'placement' || facts.placements.some(p => covers(row.root, p)));
    if (mode === 'basic' || !valid) {
      history.push({id: row.id, actor: 'system', previous: row.effect, current: 'none',
        kind: delegation ? 'delegate' : mode === 'basic' ? 'restore_reset' : 'assignment_end'});
    } else {
      rows.push({...row, active: !facts.archived.some(root => covers(root, row.root))});
    }
  }
  return {rows, history};
}

const archive = {
  rows: [
    ['a', 'enterprise', '*', 'deny'],
    ['b', 'independent', 'buying', 'allow'],
    ['c', 'placement', 'sales', 'deny'],
    ['d', 'placement', 'sales/retail', 'allow'],
    ['e', 'delegation', 'sales', 'delegated', 'm1'],
    ['f', 'delegation', 'sales', 'delegated', 'old'],
    ['g', 'independent', 'sales', 'allow', null, 'p0'],
    ['h', 'placement', 'lost', 'allow'],
    ['i', 'enterprise', '*', 'deny', null, 'p1', 'B'],
  ].map(([id, binding, root, effect, assignment, period='p1', tenant='A']) =>
    ({id, binding, root, effect, assignment, period, tenant, active: false})),
  history: [{id: 'prior'}],
};
const recoveryFacts = {tenant:'A', periods:['p1'], managers:['m1'],
  placements:['sales/retail'], archived:['sales/retail']};

test('D79, D82, D92: прежние права зависят от периода, привязки и назначения руководителя', () => {
  const result = recover(archive, 'resume', recoveryFacts);
  assert.deepEqual(result.rows.filter(r => r.active).map(r => r.id), ['a','b','c','e']);
  assert.deepEqual(result.rows.filter(r => !r.active).map(r => r.id), ['d','i']);
  assert.deepEqual(result.history.map(r => r.id), ['prior','f','g','h']);
  assert.deepEqual(result.rows.at(-1), archive.rows.at(-1));
  assert.equal(archive.history.length, 1);
});

test('D92: базовое восстановление необратимо для приостановленных правил и делегирования', () => {
  const result = recover(archive, 'basic', recoveryFacts);
  assert.deepEqual(result.rows, [archive.rows.at(-1)]);
  assert.deepEqual(result.history.map(r => r.id), ['prior','a','b','c','d','e','f','g','h']);
  const kinds = draft.components.schemas.IndividualEvent.properties.kind.enum;
  for (const event of result.history.slice(1)) {
    assert(kinds.includes(event.kind));
    assert.equal(event.kind, event.previous === 'delegated' ? 'delegate' : 'restore_reset');
    assert.equal(event.current, 'none');
  }
  assert.deepEqual(recover(result,'resume',{...recoveryFacts,archived:[]}), result);
  assert.throws(() => recover(archive, undefined, recoveryFacts));
});

// Operation visibility is evaluated before employee, period and cursor filters.
function historyPage(events, {paths, roots, employee='anna', period='p1', before=Infinity, limit=1}) {
  const tenantEvents = events.filter(e => e.tenant === 'A');
  const visible = e => paths.has(e.department) && roots.some(r => covers(r, paths.get(e.department)));
  const partial = new Set(tenantEvents.filter(e => !visible(e)).map(e => e.operation));
  return tenantEvents.filter(e => visible(e) && e.employee === employee &&
      e.period === period && e.id < before)
    .sort((a,b) => b.id-a.id).slice(0,limit)
    .map(e => partial.has(e.operation) ? {id:e.id} : {id:e.id, reason:e.reason});
}

const journal = [
  [5,'A','sales'], [4,'A','retail'], [3,'A','logistics','p0'],
  [2,'B','private'], [1,'A','archived','p1','other'],
].map(([id,tenant,department,period='p1',operation='shared']) =>
  ({id,tenant,department,period,operation,employee:'anna',reason:'общая причина'}));
const reader = {roots:['sales'], paths:new Map([
  ['sales','sales'], ['retail','sales/retail'], ['logistics','logistics'],
])};

test('D80, D93: скрытая часть за пределами страницы и периода скрывает общую причину', () => {
  assert.deepEqual(historyPage(journal,reader), [{id:5}]);
  assert.deepEqual(historyPage(journal,{...reader,before:5}), [{id:4}]);
  const samePeriod = journal.map(e => ({...e, period: 'p1'}));
  assert.deepEqual(historyPage(samePeriod, reader), [{id:5}]);
  assert.deepEqual(historyPage(samePeriod, {...reader, before:5}), [{id:4}]);
  const full = {...reader,roots:['sales','logistics']};
  assert.deepEqual(historyPage(journal,full), [{id:5,reason:'общая причина'}]);
  assert.deepEqual(historyPage(journal,{...full,before:5}), [{id:4,reason:'общая причина'}]);
  assert.deepEqual(historyPage(journal,{...reader,roots:[]}), []);
});

test('D83, D84, D93: архивный отдел требует подтверждённого пути при каждом чтении', () => {
  const request = {...reader,before:4,paths:new Map(reader.paths)};
  assert.deepEqual(historyPage(journal, request), []);
  request.paths.set('archived','sales/old');
  assert.deepEqual(historyPage(journal, request), [{id:1,reason:'общая причина'}]);
  request.paths.set('archived','logistics/old');
  assert.deepEqual(historyPage(journal, request), []);
});

test('D81, D87: разрешённое вложенное исключение меняет границу явного запрета', () => {
  const rules = [
    ['A', 'p1', 'owner', 'sales', 'deny'],
    ['A', 'p1', 'owner', 'sales/retail', 'allow'],
    ['A', 'p1', 'manager', 'sales/wholesale', 'allow'],
  ];
  // For one proposed added permission, after normalization by action.
  const blocked = root => salesPaths.some(target =>
    covers(root, target) && individualEffect({target, rules}) === 'deny');
  assert(!blocked('sales/retail'));
  assert(blocked('sales/wholesale'));
  assert(blocked('sales'));
  assert(!blocked('buying'));
});

test('D77, D86, D95: контракт получателя не скрывает возврат рабочего доступа', () => {
  const target = 'sales/retail';
  const facts = {target, bases: [target], contracts: [target],
    rules: [['A', 'p1', 'admin', target, 'deny']]};
  const removed = {...facts, rules: []};
  assert(decision(facts).allowed && decision(removed).allowed);
  assert(!decision({...facts, contracts: []}).allowed);
  assert(decision({...removed, contracts: []}).allowed);
  const editor = {rules: [], contracts: [target]};
  assert.deepEqual(gainsOutsideEditor(facts, [], editor), [target, target + '/east']);
  assert.deepEqual(resetPlan(facts, facts.rules, editor).removed, []);
  assert.deepEqual(resetPlan(facts, facts.rules, {...editor, bases:[target]}).removed, facts.rules);
  assert.deepEqual(resetPlan({...facts, bases:[]}, facts.rules, editor).removed, facts.rules);
});

// D94. One employee, one enterprise and one open period, already resolved by Core.
// Missing confirmation is different from the owner's explicit empty selection.
function promote(state, {actor, keep, version}) {
  if (actor !== 'owner') throw Error('forbidden');
  if (version !== state.version) throw Error('stale');
  const review = state.rules.filter(r => r.effect === 'deny' && r.level !== 'owner');
  if (review.length && !keep) throw Error('review required');
  if (keep?.some(id => !review.some(r => r.id === id))) throw Error('unknown rule');
  const events = [];
  const rules = state.rules.flatMap(r => {
    if (!review.includes(r)) return [r];
    const retained = keep.includes(r.id);
    events.push({kind:'role_change', id:r.id, previous:'deny', current:retained ? 'deny' : 'none',
      previousLevel:r.level, level:actor});
    return retained ? [{...r, level:actor}] : [];
  });
  return {role:'admin', version:state.version + 1, rules, events:[...state.events, ...events]};
}

const userBeforePromotion = {
  role:'user', version:4, events:[{kind:'edit', id:1, author:'original'}],
  rules:[
    {id:1, level:'manager', effect:'deny'},
    {id:2, level:'admin', effect:'deny'},
    {id:3, level:'owner', effect:'deny'},
    {id:4, level:'manager', effect:'allow'},
  ],
};

test('D78, D80, D94: владелец подтверждает часть запретов, прежняя история остаётся', () => {
  const before = structuredClone(userBeforePromotion);
  const result = promote(before, {actor:'owner', keep:[1], version:4});
  assert.equal(result.role, 'admin');
  assert.deepEqual(result.rules, [{id:1, level:'owner', effect:'deny'}, ...before.rules.slice(2)]);
  assert.deepEqual(result.events, [
    ...before.events,
    {kind:'role_change', id:1, previous:'deny', current:'deny', previousLevel:'manager', level:'owner'},
    {kind:'role_change', id:2, previous:'deny', current:'none', previousLevel:'admin', level:'owner'},
  ]);
  assert.deepEqual(before, userBeforePromotion);
  assert(draft.components.schemas.IndividualEvent.properties.kind.enum.includes('role_change'));
});

test('D94: нет подтверждения, чужой запрет или устаревший выбор не меняют роль', () => {
  const before = structuredClone(userBeforePromotion);
  const command = {actor:'owner', version:4};
  assert.throws(() => promote(before, command), /review required/);
  assert.throws(() => promote(before, {...command, keep:[9]}), /unknown rule/);
  assert.throws(() => promote(before, {...command, keep:[1], version:3}), /stale/);
  assert.throws(() => promote(before, {...command, keep:[], actor:'admin'}), /forbidden/);
  assert.deepEqual(before, userBeforePromotion);
  assert.deepEqual(promote(before, {...command, keep:[]}).rules, before.rules.slice(2));
  assert.deepEqual(promote({...before, rules:before.rules.slice(2)}, command).events, before.events);
});

test('D86, D96: право действовать по контракту не позволяет выдать его в другой ветви', () => {
  const editor = {rules:[], bases:['sales/retail'], contracts:['sales']};
  const canGrant = (actor, root) => {
    const targets = salesPaths.filter(t => covers(root, t));
    return targets.length > 0 && targets.every(target => workAllowed({...actor, target}));
  };
  assert(decision({...editor, target:'sales/wholesale'}).allowed);
  assert(!canGrant(editor, 'sales/wholesale'));
  assert(!canGrant(editor, 'sales'));
  assert(canGrant(editor, 'sales/retail'));
  const limited = {...editor, role:true, rules:[['A','p1','owner','sales/retail/east','deny']]};
  assert(!canGrant(limited, 'sales/retail'));
  assert(canGrant(limited, 'sales/wholesale'));
});

test('D74, D89, D97: собственная карточка остаётся доступна для разрешённого чтения', () => {
  // Identity is resolved from verified accounts, never from a client-supplied employee ID.
  const access = (actor, target, authorized) => ({
    ...authorized,
    canEdit: authorized.canEdit && actor !== target,
    canReset: authorized.canReset && actor !== target,
    canApplyDraft: authorized.canApplyDraft && actor !== target,
  });
  // Preview and commit use the same guard, with independently refreshed facts.
  function authorize(actor, target, rights, command) {
    const allowed = access(actor, target, rights);
    const field = {allow:'canEdit', deny:'canEdit', remove:'canEdit', reset:'canReset', rehire:'canApplyDraft'}[command];
    if (!field || !allowed[field]) throw Error('forbidden');
  }
  const granted = {canEdit:true, canReset:true, canApplyDraft:true, canReadHistory:true};
  for (const command of ['allow','deny','remove','reset','rehire']) {
    assert.throws(() => authorize('anna','anna',granted,command), /forbidden/);
    assert.doesNotThrow(() => authorize('anna','boris',granted,command));
  }
  assert.deepEqual(access('anna','anna',granted),
    {canEdit:false, canReset:false, canApplyDraft:false, canReadHistory:true});
  assert.deepEqual(access('anna','boris',granted), granted);
  assert(!access('anna','boris',{...granted,canEdit:false}).canEdit);
  assert(!access('anna','anna',{...granted,canReadHistory:false}).canReadHistory);
});
