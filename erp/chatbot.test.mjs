import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { catalog, allowedTools, createTools, reader } from '../supabase/functions/erp-chat/tools.js';
import { answer, rateGate, handler } from '../supabase/functions/erp-chat/service.js';
import { providerConfig, modelAdapter } from '../supabase/functions/erp-chat/provider.js';

const today = '2026-12-05',
  viewer = { active: true, role: 'viewer', menu_groups: null };
const signal = new AbortController().signal;
const uuid = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const doc = (n, over = {}) => ({
  id: uuid(n),
  doc_no: 'TEST-' + n,
  doc_date: today,
  printed_year: 2026,
  deleted_at: null,
  company_id: 1,
  issuer: { code: 'SEI' },
  status: 'ready',
  total: 1234.56,
  party: 'บริษัทตัวอย่าง',
  ...over,
});
const fixtures = {
  erp_cost_categories: [{code:'utilities',name:'ค่าน้ำไฟ'}],
  erp_company: [
    { id: 1, code: 'SEI' },
    { id: 2, code: 'BDS' },
  ],
  erp_quotations: [
    doc(1),
    doc(2, { status: 'draft' }),
    doc(3, { deleted_at: today }),
    doc(4, { status: 'cancelled' }),
    doc(5, {
      doc_no: 'TEST-1',
      company_id: 2,
      issuer: { code: 'BDS' },
      total: 200,
      date_label: '๑ ม.ค. ๒๕๖๙',
      doc_date: '2025-11-08',
    }),
  ],
  erp_quotation_items: [
    {
      id: uuid(10),
      quotation_id: uuid(1),
      line_no: 1,
      qty: 1,
      unit_price: 1234.56,
      amount: 1234.56,
      description: 'ตัวอย่าง',
      unit: 'ชุด',
    },
  ],
  erp_purchase_orders: [
    doc(11, {
      status: 'issued',
      currency: 'USD',
      exchange_rate: 35.125,
      total: 10.5,
      purchase_type: 'import',
    }),
    doc(12, { status: 'received', currency: 'THB', total: 20, purchase_type: 'domestic' }),
    doc(13, { status: 'partial', currency: 'EUR', exchange_rate: null, purchase_type: 'import' }),
  ],
  erp_po_items: [{ id: uuid(21), po_id: uuid(11), line_no: 1, unit_price: 10.5, qty: 1, amount: 10.5 }],
  erp_invoices: [
    doc(30, { status: 'partial', subtotal: 100, total: 107, paid_amount: 57, due_date: '2026-11-10' }),
    doc(31, { status: 'issued', subtotal: 200, total: 214, paid_amount: 0, due_date: null }),
    doc(32, { status: 'draft', subtotal: 999 }),
    doc(33, { status: 'void', subtotal: 999 }),
    doc(34, { status: 'paid', doc_date: '2026-12-09', subtotal: 700 }),
  ],
  erp_receipts: [
    { id: uuid(40), invoice_id: uuid(30), doc_no: 'TEST-RC', doc_date: today, amount: 54, wht_amount: 3 },
  ],
  erp_expenses: [
    {
      id: uuid(50),
      doc_no: 'TEST-EX',
      doc_date: '2025-12-31',
      paid: true,
      paid_date: today,
      amount: 10,
      vat_amount: 0.7,
    },
    { id: uuid(51), doc_date: today, amount: 80, paid: false, vat_amount: 5.6 },
  ],
  erp_project_summary: [
    {
      project_id: uuid(60),
      code: 'TEST-PJ',
      name: 'ตัวอย่าง',
      invoiced: 1000,
      po_cost: 100.126,
      import_cost: 25.2,
      expense_cost: 5.11,
      po_missing_cost_count: 0,
    },
  ],
  erp_projects: [{ id: uuid(60), code: 'TEST-PJ', name: 'ตัวอย่าง', status: 'active' }],
  erp_suppliers: [{ id: uuid(62), name: 'ตัวอย่างผู้ขาย', active: true, deleted_at: null, country: 'TH' }],
  erp_customers: [{ id: uuid(63), name: 'ตัวอย่างลูกค้า', active: true, deleted_at: null }],
  erp_cost_reports: [
    { id: uuid(64), job_name: 'ตัวอย่างงาน', cost_date: '05/12/2569', net: 20, company: 'SEI' },
  ],
  tasks: [
    { id: uuid(70), title: 'งานตัวอย่าง', start_date: '2026-12-01', end_date: '2026-12-04', status: 'doing' },
    { id: uuid(71), start_date: '2026-12-01', end_date: '2026-12-05', status: 'todo' },
    { id: uuid(72), start_date: '2026-12-12', end_date: '2026-12-14', status: 'todo' },
    { id: uuid(73), start_date: '2026-12-01', end_date: '2026-12-02', status: 'done' },
  ],
};
// A read-only query double: missing tables/operators fail immediately.
function fakeDb(user = viewer, tables = fixtures) {
  const reads = [];
  return {
    reads,
    auth: {
      getUser: async (jwt) => ({ data: { user: jwt === 'test-session' ? { id: 'test-auth-user' } : null } }),
    },
    from(table) {
      assert.ok(table === 'erp_users' || Object.hasOwn(tables, table), 'unknown table ' + table);
      let rows = table === 'erp_users' ? [{ ...user, auth_user_id: 'test-auth-user' }] : [...tables[table]],
        limit = Infinity,
        sort = null,
        cols;
      const filter = (fn) => {
        rows = rows.filter(fn);
        return q;
      };
      const project = (r) => {
        const out = {};
        for (const token of cols.split(/,(?![^()]*\))/)) {
          const k = token.split(':')[0];
          if (Object.hasOwn(r, k)) out[k] = r[k];
        }
        return out;
      };
      const result = () => ({
        data: (sort ? rows.sort((a, b) => (a[sort] > b[sort] ? 1 : a[sort] < b[sort] ? -1 : 0)) : rows)
          .slice(0, limit)
          .map(project),
        error: null,
        count: rows.length,
      });
      const q = {
        select(s) {
          cols = s;
          reads.push([table, s]);
          return q;
        },
        order(k) {
          sort = k;
          return q;
        },
        limit(n) {
          limit = n;
          return q;
        },
        eq: (k, v) => filter((r) => r[k] === v),
        neq: (k, v) => filter((r) => r[k] !== v),
        is: (k, v) => filter((r) => r[k] === v),
        gt: (k, v) => filter((r) => r[k] > v),
        gte: (k, v) => filter((r) => r[k] >= v),
        lt: (k, v) => filter((r) => r[k] < v),
        lte: (k, v) => filter((r) => r[k] != null && r[k] <= v),
        in: (k, v) => filter((r) => v.includes(r[k])),
        not: (k, op, v) => {
          assert.equal(op, 'in');
          return filter((r) => !v.slice(1, -1).split(',').includes(r[k]));
        },
        abortSignal: (s) => {
          s.throwIfAborted();
          return q;
        },
        maybeSingle: async () => ({ data: result().data[0] || null }),
        then: (ok, err) => Promise.resolve(result()).then(ok, err),
      };
      return q;
    },
  };
}
const make = (user = viewer, db = fakeDb(user)) => createTools({ user, today, read: reader(db, signal) });
const run = (name, args = {}) => make().run(name, args);
test('quoted value uses printed Thai date, excludes draft/cancel/trash, same number in two companies', async () => {
  const r = await run('quotation_totals', { from: '2026-01-01', to: '2026-12-31', group_by: 'company' });
  assert.equal(r.total_baht, 1434.56);
  assert.equal(r.count, 2);
  assert.equal(r.groups[0].name, 'SEI');
  assert.equal((await run('quotation_totals', { to: '2026-01-30' })).total_baht, 200);
  assert.equal((await run('get_quotation', { doc_no: 'TEST-1' })).needs_company, true);
  const one = await run('get_quotation', { doc_no: 'TEST-1', company: 'sei' });
  assert.equal(one.items[0].amount, 1234.56);
  assert.equal((await run('search_quotations', { customer: 'ตัวอย่าง', status: 'draft' })).count, 1);
});
test('PO current wait set, stored rate, half-up rounding and unknown rates', async () => {
  const p = await run('purchase_totals', { status: 'waiting', purchase_type: 'import' });
  assert.deepEqual([p.count, p.total_baht, p.missing_amounts], [2, 368.81, 1]);
  assert.equal((await run('search_purchase_orders', { purchase_type: 'domestic' })).rows[0].total_baht, 20);
  assert.equal((await run('get_purchase_order', { doc_no: 'TEST-11' })).items[0].unit_price, 10.5);
});
test('aging, customer ranking, real cash, missing due and year-to-date', async () => {
  const ag = await run('receivables_aging');
  assert.deepEqual(
    [ag.total_baht, ag.late_baht, ag.buckets[5].baht, ag.customers[0].baht],
    [264, 50, 214, 264],
  );
  const m = (await run('monthly_finance', { year: 2026 })).months.at(-1);
  assert.deepEqual(m, {
    ym: '2026-12',
    invoiced: 300,
    received: 57,
    wht: 3,
    expenses: 80,
    cashIn: 54,
    cashOut: 10.7,
    net: 43.3,
  });
  assert.equal((await run('search_invoices', { status: 'void' })).count, 1);
  assert.equal((await run('search_receipts')).total_baht, 54);
  assert.equal((await run('search_expenses', { basis: 'paid_date' })).total_baht, 10.7);
});
test('project report rounds PO cost to satang, directory/cost and Timeline scopes', async () => {
  assert.equal((await run('project_profit', { project: 'TEST-PJ' })).rows[0].profit, 869.56);
  for (const [name, params] of [
    ['search_projects', { status: 'active' }],
    ['lookup_customers', {}],
    ['lookup_suppliers', {}],
    ['cost_jobs', { company: 'SEI' }],
  ])
    assert.equal((await run(name, params)).count, 1);
  for (const scope of ['late', 'running', 'upcoming', 'done'])
    assert.equal((await run('timeline_tasks', { scope })).count, 1);
});
test('viewer can read only menu tools; count does not query hidden domains; fail closed for missing rights', async () => {
  const user = { ...viewer, menu_groups: ['purchase'] },
    db = fakeDb(user),
    tools = make(user, db);
  assert.deepEqual((await tools.run('document_counts', {})).counts, { purchase: 3 });
  assert.ok(db.reads.every(([t]) => t === 'erp_purchase_orders'));
  await assert.rejects(tools.run('receivables_aging', {}), /not_allowed/);
  assert.equal(allowedTools({ ...viewer, menu_groups: [] }).length, 0);
  assert.equal(allowedTools({ ...viewer, menu_groups: undefined }).length, 0);
  assert.equal(allowedTools({ ...viewer, role: 'admin', menu_groups: [] }).length, catalog.length);
  assert.equal(allowedTools({ ...viewer, active: false }).length, 0);
});
test('bounds and complete totals across pages, explicit refusal above scan budget', async () => {
  const rows = Array.from({ length: 520 }, (_, i) => doc(i, { status: 'ready', total: 1 }));
  const t = make(viewer, fakeDb(viewer, { ...fixtures, erp_quotations: rows }));
  const search = await t.run('search_quotations', {});
  assert.equal(search.count, 520);
  assert.equal(search.rows.length, 50);
  assert.equal((await t.run('quotation_totals', {})).total_baht, 520);
  const huge = make(
    viewer,
    fakeDb(viewer, { ...fixtures, erp_quotations: Array.from({ length: 4001 }, (_, i) => doc(i)) }),
  );
  await assert.rejects(huge.run('quotation_totals', {}), /narrow_range/);
  for (const a of [
    { from: '2026-02-30' },
    { from: '2026-12-08', to: today },
    { text: 'x'.repeat(101) },
    { unknown: 1 },
  ])
    await assert.rejects(t.run('search_quotations', a), /invalid_arguments/);
});
test('different scopes get fixed provider tool schemas; signed references originate from genuine read results', async () => {
  const tools = make();
  let calls = 0;
  const result = await answer({
    tools,
    questions: ['เลขที่ TEST-1'],
    today,
    signal,
    model: async (ctx) => {
      if (calls++ === 0)
        return { calls: [{ name: 'get_quotation', id: '1', args: { doc_no: 'TEST-1', company: 'SEI' } }] };
      assert.equal(JSON.parse(ctx.events.at(-1).results[0].data).items[0].amount, 1234.56);
      return { text: 'วันนี้ ใบ TEST-1 ของ SEI มียอด 1,234.56 บาท', calls: [] };
    },
  });
  assert.equal(result.references[0].path, 'sales/quotations/' + uuid(1));
});
test('tool rounds, active request cost, restricted tools and no fabricated ungrounded answer', async () => {
  const common = { tools: make(), questions: ['ตัวอย่าง'], today, signal };
  let n = 0;
  await assert.rejects(
    answer({
      ...common,
      model: async () => ({ calls: [{ name: 'lookup_suppliers', id: String(n++), args: {} }] }),
    }),
    /answer_limit/,
  );
  assert.equal(n, 7);
  await assert.rejects(
    answer({ ...common, model: async () => ({ calls: [{ name: 'unknown', id: '1', args: {} }] }) }),
    /not_allowed/,
  );
  const noRead = await answer({ ...common, model: async () => ({ text: 'unverified answer' }) });
  assert.doesNotMatch(noRead.answer, /unverified/);
  let clock = 0;
  const gate = rateGate(() => clock);
  for (let i = 0; i < 20; i++) assert.equal(gate('u'), true);
  assert.equal(gate('u'), false);
  assert.equal(gate('v'), true);
  clock = 600000;
  assert.equal(gate('u'), true);
});
test('both provider wire protocols: declaration, tool invocation, tool results and token limits', async () => {
  const env = (k) =>
    ({
      ERP_CHAT_MODEL: 'test-model',
      OPENAI_API_KEY: 'fixture-openai',
      ANTHROPIC_API_KEY: 'fixture-anthropic',
    })[k];
  assert.equal(providerConfig(env).kind, 'anthropic');
  assert.equal(
    providerConfig(() => null),
    null,
  );
  for (const kind of ['openai', 'anthropic']) {
    const config = providerConfig((k) => (kind === 'openai' && k === 'ANTHROPIC_API_KEY' ? null : env(k)));
    let turns = 0;
    const mock = async (_url, opts) => {
      const b = JSON.parse(opts.body);
      assert.equal(b.model, 'test-model');
      assert.ok(!opts.body.includes('fixture-'));
      const anth = kind === 'anthropic';
      assert.equal(anth ? b.max_tokens : b.max_completion_tokens, 900);
      if (turns++ === 0) {
        assert.ok(b.tools.length);
        return Response.json(
          anth
            ? { content: [{ type: 'tool_use', name: 'document_counts', id: '1', input: {} }] }
            : {
                choices: [
                  {
                    message: {
                      tool_calls: [{ id: '1', function: { name: 'document_counts', arguments: '{}' } }],
                    },
                  },
                ],
              },
        );
      }
      const last = b.messages.at(-1);
      assert.equal(anth ? last.content[0].type : last.role, anth ? 'tool_result' : 'tool');
      return Response.json(
        anth
          ? { content: [{ type: 'text', text: 'ข้อมูลในระบบ' }] }
          : { choices: [{ message: { content: 'ข้อมูลในระบบ' } }] },
      );
    };
    assert.equal(
      (
        await answer({
          questions: ['จำนวน'],
          tools: make(),
          today,
          signal,
          model: modelAdapter(config, mock),
        })
      ).answer,
      'ข้อมูลในระบบ',
    );
  }
});
test('real local HTTP request with mocked model: auth, errors, limit, timeout and no-store', async (t) => {
  let user = viewer,
    configured = true,
    hung = false,
    allow = true;
  const handle = handler({
    client: () => fakeDb(user),
    env: (k) => (configured && k === 'OPENAI_API_KEY' ? 'mock' : null),
    timeout: 250,
    gate: () => allow,
    now: () => new Date(today),
    modelFactory:
      () =>
      async ({ events }) => {
        if (hung) return new Promise(() => {});
        if (events.at(-1).role === 'results') return { text: 'จากทะเบียนพบลูกค้า 1 ราย' };
        return { calls: [{ name: 'lookup_customers', args: {}, id: '1' }] };
      },
  });
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const result = await handle(
      new Request('http://localhost/chat', {
        method: req.method,
        headers: req.headers,
        body: req.method === 'POST' ? body : undefined,
      }),
    );
    res.writeHead(result.status, Object.fromEntries(result.headers));
    res.end(await result.text());
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const url = 'http://127.0.0.1:' + server.address().port;
  const ask = (body = { questions: ['ถามทะเบียน'] }, jwt = 'test-session') =>
    fetch(url, { method: 'POST', headers: { authorization: 'Bearer ' + jwt }, body: JSON.stringify(body) });
  const ok = await ask();
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('cache-control'), 'no-store');
  assert.match((await ok.json()).answer, /1 ราย/);
  assert.equal((await ask({}, 'wrong')).status, 401);
  assert.equal((await ask({ questions: Array(9).fill('a') })).status, 400);
  assert.equal((await ask({ questions: ['a'.repeat(1201)] })).status, 400);
  assert.equal((await ask({ questions: ['ก'.repeat(18000)] })).status, 413);
  configured = false;
  assert.equal((await ask()).status, 503);
  configured = true;
  allow = false;
  assert.equal((await ask()).status, 429);
  allow = true;
  user = { ...viewer, active: false };
  assert.equal((await ask()).status, 403);
  user = viewer;
  hung = true;
  assert.equal((await ask()).status, 504);
});

test('separate accounts sharing a display name stay distinct in debt and quotation rankings', async () => {
  const db = fakeDb(viewer, {
    ...fixtures,
    erp_invoices: [
      doc(1, { status: 'issued', customer_id: 'one', paid_amount: 0 }),
      doc(2, { status: 'issued', customer_id: 'two', paid_amount: 0 }),
    ],
    erp_quotations: [doc(3, { customer_id: 'one' }), doc(4, { customer_id: 'two' })],
  });
  const tools = make(viewer, db);
  assert.equal((await tools.run('receivables_aging', {})).customers.length, 2);
  assert.equal((await tools.run('quotation_totals', { group_by: 'customer' })).groups.length, 2);
  const counts = await tools.run('document_counts', { from: today, to: today });
  assert.deepEqual(counts.counts, { quotation: 2, purchase: 3, finance: 2 });
});
test('provider busy errors and final synthesis use the documented protocol without exposing provider text', async () => {
  for (const kind of ['anthropic', 'openai']) {
    const adapter = modelAdapter({ kind, model: 'example', key: 'fixture' }, async (_u, request) => {
      const body = JSON.parse(request.body);
      assert.deepEqual(body.tool_choice, kind === 'anthropic' ? { type: 'none' } : 'none');
      assert.equal(body.tools.length, 1);
      return new Response('provider-specific detail', { status: 429 });
    });
    await assert.rejects(
      adapter({ system: 'test', events: [], tools: catalog.slice(0, 1), finalRound: true, signal }),
      /^Error: provider_busy$/,
    );
  }
});

test('follow-up carries excerpts only within the same authenticated account and current menu scope', async () => {
  let profile = { ...viewer },
    observed;
  let costCategories = [...fixtures.erp_cost_categories,{code:'salary',name:'เงินเดือน'}];
  const handle = handler({
    client: () => fakeDb(profile,{...fixtures,erp_cost_categories:costCategories}),
    env: (k) => (k === 'OPENAI_API_KEY' ? 'fixture' : null),
    modelFactory:
      () =>
      async ({ events }) => {
        observed = JSON.parse(events[0].text);
        return events.at(-1).role === 'results'
          ? { text: 'พบข้อมูล' }
          : { calls: [{ id: '1', name: 'lookup_customers', args: {} }] };
      },
  });
  const ask = async (body) =>
    (
      await handle(
        new Request('https://example.invalid/chat', {
          method: 'POST',
          headers: { authorization: 'Bearer test-session' },
          body: JSON.stringify(body),
        }),
      )
    ).json();
  const initial = await ask({ questions: ['ลูกค้า'] });
  assert.match(initial.scope, /^[0-9a-f]{64}$/);
  const followup = {
    scope: initial.scope,
    questions: ['ลูกค้า', 'รายแรกคือใคร'],
    earlier_answers: ['ลูกค้าตัวอย่าง'],
  };
  const same = await ask(followup);
  assert.equal(same.reset_history, false);
  assert.deepEqual(observed.earlier_turns, [{ question: 'ลูกค้า', reply_excerpt: 'ลูกค้าตัวอย่าง' }]);
  costCategories = fixtures.erp_cost_categories;
  const revoked = await ask(followup);
  assert.equal(revoked.reset_history, true);
  assert.deepEqual(observed.earlier_turns, []);
  profile = { ...viewer, menu_groups: ['master'] };
  const changed = await ask(followup);
  assert.equal(changed.reset_history, true);
  assert.deepEqual(observed.earlier_turns, []);
});

/* ============================================================ bidding (งานประมูล) — one block */
const bid = (n, over = {}) => ({
  id: uuid(900 + n), fiscal_year_label: '70', fiscal_year: 70, dept_code: 'DGR', dept_name: '', job_title: 'งานทดสอบ ' + n, product: 'กล้อง',
  quantity: 1, unit_price: 100, total: 100, winner: 'SEI', runner_up: '', result: 'won', bid_date: null, project_id: null, deleted_at: null, ...over,
});
fixtures.erp_bids = [
  bid(1, { total: 1000000.1 }),
  bid(2, { total: 2000000.2, winner: 'SH', dept_code: 'RID', product: 'โดรน', project_id: uuid(60) }),
  bid(3, { total: 300.3, fiscal_year_label: '70 / งบกองทุน 69', winner: 'ACME', runner_up: 'BDS', result: 'lost' }),
  bid(4, { total: 50, fiscal_year_label: '71', fiscal_year: 71, winner: '', result: 'not_joined', product: '' }),
  bid(5, { total: 999, deleted_at: today }),
];
test('bidding: search is largest first, trash is left out, year number covers every budget of that year', async () => {
  const all = await run('search_bids');
  assert.deepEqual([all.count, all.total_baht, all.rows.map((r) => r.total_baht)], [4, 3000350.6, [2000000.2, 1000000.1, 300.3, 50]]);
  assert.deepEqual(all.rows[0], {
    fiscal_year_label: '70', dept_code: 'RID', dept_name: '', job_title: 'งานทดสอบ 2', product: 'โดรน', quantity: 1, unit_price: 100,
    winner: 'SH', runner_up: '', result: 'เราชนะ', bid_date: null, total_baht: 2000000.2, has_project: true,
  });
  assert.equal((await run('search_bids', { year: '70' })).count, 3);
  assert.equal((await run('search_bids', { year: 'ปีงบ 70' })).count, 3);
  assert.equal((await run('search_bids', { year: '70 / งบกองทุน 69' })).count, 1);
  assert.equal((await run('search_bids', { dept: 'rid' })).count, 1);
  assert.equal((await run('search_bids', { winner: 'sei' })).count, 1);
  assert.equal((await run('search_bids', { result: 'lost' })).rows[0].result, 'เราแพ้');
  assert.equal((await run('search_bids', { text: 'โดรน' })).count, 1);
  assert.equal((await run('search_bids', { product: 'กล้อง', text: 'ทดสอบ 3' })).count, 1);
});
test('bidding: summary groups with exact totals, results and win rate', async () => {
  const s = await run('bid_summary');
  assert.deepEqual([s.count, s.total_baht, s.group_by, s.results, s.win_rate_percent], [4, 3000350.6, 'winner', { won: 2, lost: 1, not_joined: 1 }, 66.7]);
  assert.deepEqual(s.groups.map((g) => [g.name, g.count, g.baht]), [['SH', 1, 2000000.2], ['SEI', 1, 1000000.1], ['ACME', 1, 300.3], ['ไม่ระบุผู้ชนะ', 1, 50]]);
  const y = await run('bid_summary', { group_by: 'year' });
  assert.deepEqual(y.groups.map((g) => [g.name, g.count, g.baht]), [['70', 2, 3000000.3], ['70 / งบกองทุน 69', 1, 300.3], ['71', 1, 50]]);
  assert.deepEqual((await run('bid_summary', { group_by: 'dept', year: '70' })).groups.map((g) => [g.name, g.baht]), [['RID', 2000000.2], ['DGR', 1000300.4]]);
  assert.deepEqual((await run('bid_summary', { group_by: 'result', winner: 'ACME' })).groups, [{ name: 'เราแพ้', count: 1, baht: 300.3, missing: 0 }]);
  assert.equal((await run('bid_summary', { group_by: 'product' })).groups.at(-1).name, 'ไม่ระบุสินค้า');
  assert.equal((await run('bid_summary', { result: 'not_joined' })).win_rate_percent, null);
});
test('bidding: only the projects menu group, read-only, links open the job, bad arguments are refused', async () => {
  const names = (u) => allowedTools(u).map((t) => t.name);
  assert.ok(['search_bids', 'bid_summary'].every((n) => names({ ...viewer, menu_groups: ['projects'] }).includes(n)));
  assert.ok(!names({ ...viewer, menu_groups: ['finance', 'quotation', 'purchase'] }).some((n) => /bid/.test(n)));
  assert.ok(!names({ ...viewer, menu_hidden: ['bids/analysis'] }).some((n) => /bid/.test(n)));
  assert.ok(names({ ...viewer, menu_hidden: ['projects/list'] }).includes('bid_summary'));
  const hidden = { ...viewer, menu_groups: ['finance'] }, db = fakeDb(hidden);
  await assert.rejects(make(hidden, db).run('search_bids', {}), /not_allowed/);
  await assert.rejects(make(hidden, db).run('bid_summary', {}), /not_allowed/);
  assert.equal(db.reads.length, 0);
  const tools = make();
  await tools.run('search_bids', { text: 'ทดสอบ 1' });
  assert.deepEqual([...tools.refs.values()], [{ path: 'bids/list/' + uuid(901), label: 'งานทดสอบ 1', company: '' }]);
  await assert.rejects(run('search_bids', { result: 'maybe' }), /invalid_arguments/);
  await assert.rejects(run('bid_summary', { group_by: 'month' }), /invalid_arguments/);
  await assert.rejects(run('search_bids', { from: '2026-01-01' }), /invalid_arguments/);
  for (const t of catalog.filter((t) => /bid/.test(t.name))) assert.equal(t.group, 'projects');
});
/* ============================================================ end bidding */
