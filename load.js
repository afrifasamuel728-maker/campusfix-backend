require('dotenv').config();
const fs = require('fs');
const { Pool } = require('pg');

const pool = new Pool({
  host: process.env.DB_HOST,
  port: process.env.DB_PORT,
  database: process.env.DB_NAME,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  ssl: { rejectUnauthorized: false }
});

const files = [
  'CampusFix_Reviewed_Schema.sql',
  'CampusFix_Seed_Locations_Verified.sql'
];

(async () => {
  for (const f of files) {
    try {
      console.log('\n--- Running ' + f + ' ---');
      const sql = fs.readFileSync(f, 'utf8');
      await pool.query(sql);
      console.log('OK: ' + f);
    } catch (e) {
      console.error('FAILED on ' + f + ':\n  ' + e.message);
      pool.end();
      return;
    }
  }

  const t = await pool.query(
    "SELECT table_name FROM information_schema.tables WHERE table_schema='public' ORDER BY table_name"
  );
  console.log('\nTABLES: ' + t.rows.map(r => r.table_name).join(', '));

  for (const tbl of ['categories', 'locations']) {
    try {
      const c = await pool.query('SELECT COUNT(*) FROM ' + tbl);
      console.log(tbl + ': ' + c.rows[0].count + ' rows');
    } catch (e) { /* table may not exist */ }
  }

  pool.end();
})();