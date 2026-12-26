import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const STAFF = '22222222-2222-4222-8222-222222222222';
const OTHER = '33333333-3333-4333-8333-333333333333';
const SUSPENDED = '44444444-4444-4444-8444-444444444444';
const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');

test('Minh Triết quotation search RPCs (list_quotations, search_quotation_customers)', async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    create role anon; create role authenticated;
    create schema auth; create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    grant usage on schema auth to authenticated;
    create table public.profiles(id uuid primary key, role text, status text, full_name text, username text, email text);
    insert into auth.users values ('${STAFF}'),('${OTHER}'),('${SUSPENDED}');
    insert into public.profiles values
      ('${STAFF}','user','active','Staff','staff','staff@test.invalid'),
      ('${OTHER}','user','active','Other','other','other@test.invalid'),
      ('${SUSPENDED}','user','suspended','Gone','gone','gone@test.invalid');
    create function public.is_admin() returns boolean language sql stable security definer as $$ select exists(select 1 from public.profiles where id=auth.uid() and role='admin' and status='active') $$;
    create function public.is_active_user() returns boolean language sql stable security definer as $$ select exists(select 1 from public.profiles where id=auth.uid() and status='active') $$;
  `);

  const management = await read('../supabase_quotation_management.sql');
  const v2 = await read('../supabase_quotation_v2.sql');
  const migration = await read('../supabase/migrations/20261219000000_quotation_v2_search_enhancements.sql');
  const minhTamMigration = await read('../supabase/migrations/20261226000000_quotation_minh_tam.sql');
  await db.exec(management);
  await db.exec(v2);
  // Re-running both files must be safe.
  await db.exec(v2);
  await db.exec(migration);
  await db.exec(migration);
  await db.exec(minhTamMigration);
  await db.exec(minhTamMigration);

  await db.exec(`
    insert into public.quotations(id,quotation_no,quotation_date,customer_name,contact_name,phone,tax_code,total,prepared_by,prepared_by_name,status,created_at) values
      ('a0000000-0000-4000-8000-000000000001','BG-20261219-0001','2026-12-19','Công ty Ánh Dương','Chị Lan','0901.234.567','0312345678',2500000,'${STAFF}','Staff','draft',now() - interval '3 hours'),
      ('a0000000-0000-4000-8000-000000000002','BG-20261219-0002','2026-12-19','bình minh','Anh Hùng','028 3821 7486',null,1000000,'${OTHER}','Other','sent',now() - interval '2 hours'),
      ('a0000000-0000-4000-8000-000000000003','BG-20261219-0003','2026-12-19','Cơ khí Zeta','Anh Tú','0912-226-000',null,300000,'${STAFF}','Staff','confirmed',now() - interval '1 hours');
    insert into public.quotation_items(quotation_id,position,product_code,product_name,description,brand,quantity,unit,unit_price) values
      ('a0000000-0000-4000-8000-000000000001',1,'06112A60K0','Máy khoan bê tông GBH 2-26','Công suất 830W','Bosch',1,'Cái',2500000),
      ('a0000000-0000-4000-8000-000000000002',1,'DHP453Z','Máy khoan pin','Thân máy, không pin','Makita',1,'Cái',1000000),
      ('a0000000-0000-4000-8000-000000000003',1,null,'Mũi khoan sắt','Bộ 13 mũi','Irwin',1,'Bộ',300000);
    insert into public.quotation_customers(name,contact_name,phone,tax_code,created_by,updated_at) values
      ('Công ty Ánh Dương','Chị Lan','0901.234.567','0312345678','${STAFF}',now() - interval '5 days'),
      ('Bình Minh','Anh Hùng','028 3821 7486',null,'${STAFF}',now() - interval '1 days'),
      ('Cơ khí Zeta','Anh Tú','0912-226-000',null,'${STAFF}',now() - interval '3 days'),
      ('Khách đã xóa','','0999999999',null,'${STAFF}',now());
    update public.quotation_customers set deleted_at = now() where name = 'Khách đã xóa';
  `);
  for (let index = 1; index <= 9; index += 1) {
    await db.query(
      "insert into public.quotation_customers(name,created_by,updated_at) values ($1,$2,now() - ($3 || ' days')::interval)",
      [`Khách cũ ${index}`, STAFF, String(10 + index)],
    );
  }

  const login = async (uid, role = 'authenticated') => {
    await db.exec('reset role');
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [uid]);
    await db.exec(`set role ${role}`);
  };
  const list = async ({ search = null, sort = 'created_at', desc = true, status = null, mine = false, companyCode = 'minh_triet' } = {}) => (await db.query(
    'select * from public.list_quotations($1,$2,null,null,$3,$4,$5,50,0,$6)',
    [search, status, mine, sort, desc, companyCode],
  )).rows;
  const numbers = (rows) => rows.map((row) => row.quotation_no);
  const customers = async (search) => (await db.query('select * from public.search_quotation_customers($1)', [search])).rows;
  const rejects = (fn, code) => assert.rejects(fn, (error) => error.code === code);

  await t.test('anonymous and suspended users are rejected with 42501', async () => {
    await login('', 'anon');
    await rejects(() => list(), '42501');
    await rejects(() => customers(''), '42501');
    await login(SUSPENDED);
    await rejects(() => list(), '42501');
    await rejects(() => customers('bình'), '42501');
  });

  await login(STAFF);

  await t.test('list_quotations finds quotations by product name, code, description and brand', async () => {
    assert.deepEqual(numbers(await list({ search: 'GBH 2-26' })), ['BG-20261219-0001']);
    assert.deepEqual(numbers(await list({ search: 'dhp453z' })), ['BG-20261219-0002']);
    assert.deepEqual(numbers(await list({ search: 'bộ 13 mũi' })), ['BG-20261219-0003']);
    assert.deepEqual(numbers(await list({ search: 'MAKITA' })), ['BG-20261219-0002']);
    // Header fields still match, and every row carries the full count.
    const byCustomer = await list({ search: 'ánh dương' });
    assert.deepEqual(numbers(byCustomer), ['BG-20261219-0001']);
    assert.equal(Number(byCustomer[0].total_count), 1);
    assert.equal((await list({ search: 'không có gì khớp' })).length, 0);
  });

  await t.test('list_quotations matches phones without separators, only for phone-like input', async () => {
    assert.deepEqual(numbers(await list({ search: '0901234567' })), ['BG-20261219-0001']);
    assert.deepEqual(numbers(await list({ search: '0901 234 567' })), ['BG-20261219-0001']);
    assert.deepEqual(numbers(await list({ search: '02838217486' })), ['BG-20261219-0002']);
    assert.deepEqual(numbers(await list({ search: '0912226' })), ['BG-20261219-0003']);
    // 'GBH 2-26' has the digits 226 but is not a phone: Zeta (0912-226-000) must not match.
    assert.ok(!numbers(await list({ search: 'GBH 2-26' })).includes('BG-20261219-0003'));
    // Fewer than 3 digits never matches the separator-free phone ('45' is inside 0901234567).
    assert.equal((await list({ search: '4 5' })).length, 0);
  });

  await t.test('list_quotations sorts by customer_name (case-insensitive) both ways', async () => {
    assert.deepEqual(
      (await list({ sort: 'customer_name', desc: false })).map((row) => row.customer_name),
      ['bình minh', 'Công ty Ánh Dương', 'Cơ khí Zeta'],
    );
    assert.deepEqual(
      (await list({ sort: 'customer_name', desc: true })).map((row) => row.customer_name),
      ['Cơ khí Zeta', 'Công ty Ánh Dương', 'bình minh'],
    );
    // Unknown sort keys fall back to created_at desc; existing filters still apply.
    assert.deepEqual(numbers(await list({ sort: 'bogus' })), ['BG-20261219-0003', 'BG-20261219-0002', 'BG-20261219-0001']);
    assert.deepEqual(numbers(await list({ status: 'sent' })), ['BG-20261219-0002']);
    assert.deepEqual(numbers(await list({ mine: true, search: 'khoan' })).sort(), ['BG-20261219-0001', 'BG-20261219-0003']);
  });

  await t.test('search_quotation_customers returns the 8 most recent customers for an empty search', async () => {
    for (const empty of ['', '   ', null]) {
      const rows = await customers(empty);
      assert.equal(rows.length, 8);
      assert.deepEqual(rows.slice(0, 3).map((row) => row.name), ['Bình Minh', 'Cơ khí Zeta', 'Công ty Ánh Dương']);
      assert.ok(!rows.some((row) => row.name === 'Khách đã xóa'));
    }
  });

  await t.test('search_quotation_customers filters from one character and by normalized phone', async () => {
    const single = await customers('z');
    assert.deepEqual(single.map((row) => row.name), ['Cơ khí Zeta']);
    const startsFirst = await customers('c');
    assert.equal(startsFirst[0].name, 'Cơ khí Zeta');
    assert.ok(startsFirst.some((row) => row.name === 'Công ty Ánh Dương'));
    assert.deepEqual((await customers('0901')).map((row) => row.name), ['Công ty Ánh Dương']);
    assert.deepEqual((await customers('0901234567')).map((row) => row.name), ['Công ty Ánh Dương']);
    assert.deepEqual((await customers('0312345678')).map((row) => row.name), ['Công ty Ánh Dương']);
    assert.equal((await customers('0999999999')).length, 0);
    const columns = Object.keys((await customers('zeta'))[0]).sort();
    assert.deepEqual(columns, ['address', 'contact_name', 'email', 'id', 'name', 'phone', 'tax_code']);
  });

  await t.test('Minh Tâm numbering, isolation, shared customers and immutable company_code', async () => {
    const save = async (payload) => (await db.query(
      'select public.save_quotation_v2($1::jsonb, null) as result',
      [JSON.stringify(payload)],
    )).rows[0].result;

    const basePayload = {
      company_code: 'minh_tam',
      quotation_date: '2026-12-26',
      customer_name: 'Công ty Dũng Minh Long',
      phone: '0908 456 789',
      tax_code: '0801433485',
      vat_mode: 'included',
      status: 'draft',
      items: [{ position: 1, product_name: 'Máy khoan từ DCA AJC16', quantity: 1, unit: 'Bộ', unit_price: 5210000, vat_rate: 8 }],
    };

    const mt1 = await save(basePayload);
    const mt2 = await save({ ...basePayload, status: 'sent' });
    const triet1 = await save({ ...basePayload, company_code: 'minh_triet' });

    assert.equal(mt1.company_code, 'minh_tam');
    assert.equal(mt1.quotation_no, 'BGMT-20261226-0001');
    assert.equal(mt2.quotation_no, 'BGMT-20261226-0002');
    assert.equal(triet1.company_code, 'minh_triet');
    assert.equal(triet1.quotation_no, 'BG-20261226-0001');

    // Customer created from Minh Tâm is shared with Minh Triết.
    assert.equal(mt1.customer_id, triet1.customer_id);
    const foundCustomer = await customers('Dũng Minh Long');
    assert.equal(foundCustomer.length, 1);

    // Updating a Minh Tâm quotation cannot flip its company_code or number.
    const updated = await save({ ...basePayload, id: mt1.id, company_code: 'minh_triet', quotation_no: 'BG-20261226-9999' });
    assert.equal(updated.company_code, 'minh_tam');
    assert.equal(updated.quotation_no, 'BGMT-20261226-0001');

    // Lists and stats are strictly isolated by company_code.
    assert.deepEqual(numbers(await list({ companyCode: 'minh_tam' })), ['BGMT-20261226-0002', 'BGMT-20261226-0001']);
    assert.ok(!numbers(await list()).includes('BGMT-20261226-0001'));
    const mtStats = (await db.query("select public.quotation_stats(false, 'minh_tam') as result")).rows[0].result;
    const trietStats = (await db.query("select public.quotation_stats(false, 'minh_triet') as result")).rows[0].result;
    assert.equal(Number(mtStats.total), 2);
    assert.equal(Number(mtStats.draft), 1);
    assert.equal(Number(mtStats.sent), 1);
    assert.equal(Number(trietStats.total), 4);
  });
});
