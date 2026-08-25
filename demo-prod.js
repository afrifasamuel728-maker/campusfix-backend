const { execSync } = require('child_process');

const BASE = 'http://13.53.134.214:3000/api';
const EMAIL = `prodtest+${Date.now()}@gctu.edu.gh`;
const PASSWORD = 'password123';
const FULL_NAME = 'Prod Test Admin';

async function call(path, method = 'GET', body = null, token = null) {
  const opts = { method, headers: { 'Content-Type': 'application/json' } };
  if (token) opts.headers.Authorization = 'Bearer ' + token;
  if (body) opts.body = JSON.stringify(body);
  const res = await fetch(BASE + path, opts);
  return { status: res.status, data: await res.json() };
}

(async () => {
  console.log('\n=== 0. REGISTER + PROMOTE ===');
  const reg = await call('/auth/register', 'POST', {
    full_name: FULL_NAME, email: EMAIL, password: PASSWORD
  });
  console.log('Registered:', reg.data.user ? reg.data.user.email : reg.data.error);

  execSync(`node promote.js "${EMAIL}"`, { stdio: 'inherit' });

  console.log('\n=== 1. LOGIN ===');
  const login = await call('/auth/login', 'POST', { email: EMAIL, password: PASSWORD });
  const token = login.data.token;
  console.log('Logged in as:', login.data.user.full_name, '| role:', login.data.user.role);

  console.log('\n=== 2. REFERENCE DATA ===');
  const cats = await call('/categories', 'GET', null, token);
  const locs = await call('/locations', 'GET', null, token);
  console.log('Categories:', cats.data.length, '| Locations:', locs.data.length);
  console.log('Using category:', cats.data[0].name, '| location:', locs.data[0].building);

  console.log('\n=== 3. CREATE REQUEST ===');
  const created = await call('/requests', 'POST', {
    category_id: cats.data[0].id,
    location_id: locs.data[0].id,
    title: 'Faulty light in corridor',
    description: 'The corridor light on the second floor has stopped working.',
    location_detail: 'Second floor corridor',
    priority: 'HIGH'
  }, token);
  const id = created.data.id;
  console.log('Created request #' + id, '| status:', created.data.status);

  console.log('\n=== 4. LIST REQUESTS ===');
  const list = await call('/requests', 'GET', null, token);
  console.log('Total visible requests:', list.data.length);
  list.data.forEach(r => console.log('  #' + r.id, '[' + r.status + ']', r.title, '-', r.building));

  console.log('\n=== 5. UPDATE STATUS (admin only) ===');
  for (const s of ['ASSIGNED', 'IN_PROGRESS', 'RESOLVED']) {
    const u = await call('/requests/' + id + '/status', 'PATCH',
      { status: s, note: 'Moved to ' + s }, token);
    console.log('  ->', u.data.status || u.data.error);
  }

  console.log('\n=== 6. FULL DETAIL WITH AUDIT TRAIL ===');
  const detail = await call('/requests/' + id, 'GET', null, token);
  console.log('Status:', detail.data.status, '| Resolved at:', detail.data.resolved_at);
  console.log('Status history:');
  detail.data.history.forEach(h =>
    console.log('  ', (h.old_status || 'NEW'), '->', h.new_status, 'by', h.changed_by));

  console.log('\n=== 7. ADMIN STATS ===');
  const stats = await call('/stats', 'GET', null, token);
  console.log(stats.data);

  console.log('\nAll operations completed.\n');
})();
