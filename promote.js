require('dotenv').config();
const { Pool } = require('pg');
const pool = new Pool({
  host: process.env.DB_HOST, port: process.env.DB_PORT,
  database: process.env.DB_NAME, user: process.env.DB_USER,
  password: process.env.DB_PASSWORD, ssl: { rejectUnauthorized: false }
});
pool.query(
  "UPDATE users SET role='ADMIN' WHERE LOWER(email)=LOWER($1) RETURNING id, email, role",
  [process.argv[2]]
).then(r => { console.log(r.rows[0] || 'no such user'); pool.end(); })
 .catch(e => { console.error(e.message); pool.end(); });