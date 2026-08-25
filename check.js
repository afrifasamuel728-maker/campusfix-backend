require('dotenv').config();
const { Pool } = require('pg');

const pool = new Pool({
  host: process.env.DB_HOST,
  port: process.env.DB_PORT,
  database: process.env.DB_NAME,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  ssl: { rejectUnauthorized: false }
});

(async () => {
  try {
    const r = await pool.query(`
      SELECT table_name, column_name, data_type
      FROM information_schema.columns
      WHERE table_schema='public'
      ORDER BY table_name, ordinal_position
    `);
    if (r.rows.length === 0) {
      console.log('CONNECTED — but no tables yet. Schema not loaded.');
    } else {
      let t = '';
      r.rows.forEach(x => {
        if (x.table_name !== t) { t = x.table_name; console.log('\n== ' + t + ' =='); }
        console.log('  ' + x.column_name + ' : ' + x.data_type);
      });
    }
  } catch (e) {
    console.error('ERROR:', e.message);
  } finally {
    pool.end();
  }
})();