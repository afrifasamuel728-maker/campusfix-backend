/**
 * CampusFix API
 * CSBC 252 Capstone - Ghana Communication Technology University
 *
 * Three-tier architecture:
 *   this Express server (EC2 tier) -> Amazon RDS PostgreSQL (data tier)
 *                                  -> Amazon S3 (object storage tier)
 *
 * Security notes worth knowing (and worth saying in the video):
 *   - Passwords are bcrypt-hashed, never stored or logged in plaintext.
 *   - Authorization is enforced SERVER-SIDE on every admin route. Hiding a
 *     button in the UI protects nothing; the API is the real boundary.
 *   - Uploaded files go to S3, never to local disk. The database stores only
 *     the S3 object key.
 *   - The S3 bucket is PRIVATE. Files are served via short-lived pre-signed
 *     URLs rather than public objects.
 *   - Status changes and their history are written in ONE transaction, so the
 *     audit trail can never drift from the current status.
 *   - All credentials come from environment variables, never from source.
 */

require('dotenv').config();

const express = require('express');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const multer = require('multer');
const { Pool } = require('pg');
const { S3Client, PutObjectCommand, GetObjectCommand } = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');

const app = express();
app.use(cors());
app.use(express.json());

// ---------------------------------------------------------------------------
// Database connection pool (Amazon RDS)
// ---------------------------------------------------------------------------
const pool = new Pool({
  host: process.env.DB_HOST,
  port: process.env.DB_PORT,
  database: process.env.DB_NAME,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  ssl: { rejectUnauthorized: false },
  max: 10
});

// ---------------------------------------------------------------------------
// S3 client. On EC2 this picks up credentials from the attached IAM role,
// so no access keys are ever written to disk.
// ---------------------------------------------------------------------------
const s3 = new S3Client({ region: process.env.AWS_REGION });
const BUCKET = process.env.S3_BUCKET;

// Files are held in memory briefly, then streamed to S3. Nothing touches
// the EC2 filesystem.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 }, // 5 MB
  fileFilter: (req, file, cb) => {
    const ok = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
    if (ok.includes(file.mimetype)) return cb(null, true);
    cb(new Error('Only JPEG, PNG, WEBP or GIF images are allowed'));
  }
});

// ---------------------------------------------------------------------------
// Auth middleware
// ---------------------------------------------------------------------------
function authenticate(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Authentication required' });

  try {
    req.user = jwt.verify(token, process.env.JWT_SECRET);
    next();
  } catch {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
}

function requireAdmin(req, res, next) {
  if (req.user.role !== 'ADMIN') {
    return res.status(403).json({ error: 'Administrator access required' });
  }
  next();
}

// ---------------------------------------------------------------------------
// Health check - also proves the API can reach RDS
// ---------------------------------------------------------------------------
app.get('/api/health', async (req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ status: 'ok', database: 'connected', time: new Date().toISOString() });
  } catch (e) {
    res.status(500).json({ status: 'error', database: 'unreachable' });
  }
});

// ---------------------------------------------------------------------------
// AUTH
// ---------------------------------------------------------------------------

app.post('/api/auth/register', async (req, res) => {
  const { full_name, email, password } = req.body;

  if (!full_name || !email || !password) {
    return res.status(400).json({ error: 'full_name, email and password are required' });
  }
  if (password.length < 8) {
    return res.status(400).json({ error: 'Password must be at least 8 characters' });
  }

  try {
    const hash = await bcrypt.hash(password, 10);
    const result = await pool.query(
      `INSERT INTO users (full_name, email, password_hash)
       VALUES ($1, $2, $3)
       RETURNING id, full_name, email, role`,
      [full_name.trim(), email.trim().toLowerCase(), hash]
    );
    res.status(201).json({ user: result.rows[0] });
  } catch (e) {
    if (e.code === '23505') {
      return res.status(409).json({ error: 'An account with that email already exists' });
    }
    console.error(e);
    res.status(500).json({ error: 'Registration failed' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) {
    return res.status(400).json({ error: 'Email and password are required' });
  }

  try {
    const result = await pool.query(
      `SELECT id, full_name, email, password_hash, role, is_active
       FROM users WHERE LOWER(email) = LOWER($1)`,
      [email.trim()]
    );

    const user = result.rows[0];

    // Same generic message whether the email is unknown or the password is
    // wrong - otherwise the endpoint leaks which accounts exist.
    if (!user || !user.is_active) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    const match = await bcrypt.compare(password, user.password_hash);
    if (!match) return res.status(401).json({ error: 'Invalid credentials' });

    const token = jwt.sign(
      { id: user.id, email: user.email, role: user.role, full_name: user.full_name },
      process.env.JWT_SECRET,
      { expiresIn: '8h' }
    );

    res.json({
      token,
      user: { id: user.id, full_name: user.full_name, email: user.email, role: user.role }
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Login failed' });
  }
});

app.get('/api/auth/me', authenticate, (req, res) => {
  res.json({ user: req.user });
});

// ---------------------------------------------------------------------------
// REFERENCE DATA - populates the dropdowns in the frontend
// ---------------------------------------------------------------------------

app.get('/api/categories', authenticate, async (req, res) => {
  const r = await pool.query(
    `SELECT id, code, name, responsible_unit
     FROM categories WHERE is_active = TRUE ORDER BY name`
  );
  res.json(r.rows);
});

app.get('/api/locations', authenticate, async (req, res) => {
  const r = await pool.query(
    `SELECT id, campus, building, area
     FROM locations WHERE is_active = TRUE
     ORDER BY campus, building, area NULLS FIRST`
  );
  res.json(r.rows);
});

// ---------------------------------------------------------------------------
// REQUESTS - CREATE
// ---------------------------------------------------------------------------

app.post('/api/requests', authenticate, async (req, res) => {
  const { category_id, location_id, title, description, location_detail, priority } = req.body;

  if (!category_id || !location_id || !title || !description) {
    return res.status(400).json({
      error: 'category_id, location_id, title and description are required'
    });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const r = await client.query(
      `INSERT INTO requests
         (reporter_id, category_id, location_id, title, description, location_detail, priority)
       VALUES ($1, $2, $3, $4, $5, $6, COALESCE($7, 'MEDIUM'))
       RETURNING *`,
      [req.user.id, category_id, location_id, title.trim(),
       description.trim(), location_detail || null, priority || null]
    );

    const request = r.rows[0];

    // The opening PENDING entry in the audit trail, written in the same
    // transaction as the request itself.
    await client.query(
      `INSERT INTO request_status_history (request_id, changed_by, old_status, new_status, note)
       VALUES ($1, $2, NULL, 'PENDING', 'Request submitted')`,
      [request.id, req.user.id]
    );

    await client.query('COMMIT');
    res.status(201).json(request);
  } catch (e) {
    await client.query('ROLLBACK');
    console.error(e);
    res.status(500).json({ error: 'Could not create request' });
  } finally {
    client.release();
  }
});

// ---------------------------------------------------------------------------
// REQUESTS - READ
// ---------------------------------------------------------------------------

// Reporters see only their own requests. Administrators see everything.
app.get('/api/requests', authenticate, async (req, res) => {
  const { status } = req.query;
  const params = [];
  let sql = `
    SELECT r.id, r.title, r.description, r.status, r.priority,
           r.location_detail, r.created_at, r.updated_at, r.resolved_at,
           c.name AS category, c.code AS category_code,
           l.campus, l.building, l.area,
           u.full_name AS reporter_name,
           (SELECT COUNT(*) FROM attachments a WHERE a.request_id = r.id) AS attachment_count
    FROM requests r
    JOIN categories c ON c.id = r.category_id
    JOIN locations  l ON l.id = r.location_id
    JOIN users      u ON u.id = r.reporter_id
    WHERE r.deleted_at IS NULL`;

  if (req.user.role !== 'ADMIN') {
    params.push(req.user.id);
    sql += ` AND r.reporter_id = $${params.length}`;
  }
  if (status) {
    params.push(status.toUpperCase());
    sql += ` AND r.status = $${params.length}`;
  }

  sql += ' ORDER BY r.created_at DESC';

  try {
    const r = await pool.query(sql, params);
    res.json(r.rows);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Could not fetch requests' });
  }
});

// Single request with its attachments, comments and full status history.
app.get('/api/requests/:id', authenticate, async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT r.*, c.name AS category, l.campus, l.building, l.area,
              u.full_name AS reporter_name
       FROM requests r
       JOIN categories c ON c.id = r.category_id
       JOIN locations  l ON l.id = r.location_id
       JOIN users      u ON u.id = r.reporter_id
       WHERE r.id = $1 AND r.deleted_at IS NULL`,
      [req.params.id]
    );

    const request = r.rows[0];
    if (!request) return res.status(404).json({ error: 'Request not found' });

    // A reporter may only open their own request.
    if (req.user.role !== 'ADMIN' && String(request.reporter_id) !== String(req.user.id)) {
      return res.status(403).json({ error: 'Not permitted' });
    }

    const files = await pool.query(
      `SELECT id, original_filename, mime_type, size_bytes, s3_key, uploaded_at
       FROM attachments WHERE request_id = $1 ORDER BY uploaded_at`,
      [req.params.id]
    );

    // Pre-signed URLs expire in 5 minutes, so the bucket stays private.
    const attachments = await Promise.all(files.rows.map(async f => ({
      id: f.id,
      filename: f.original_filename,
      mime_type: f.mime_type,
      size_bytes: f.size_bytes,
      url: await getSignedUrl(
        s3,
        new GetObjectCommand({ Bucket: BUCKET, Key: f.s3_key }),
        { expiresIn: 300 }
      )
    })));

    // INTERNAL comments are for staff only and must never reach a reporter.
    const commentSql = req.user.role === 'ADMIN'
      ? `SELECT c.id, c.body, c.visibility, c.created_at, u.full_name AS author
         FROM comments c JOIN users u ON u.id = c.author_id
         WHERE c.request_id = $1 ORDER BY c.created_at`
      : `SELECT c.id, c.body, c.visibility, c.created_at, u.full_name AS author
         FROM comments c JOIN users u ON u.id = c.author_id
         WHERE c.request_id = $1 AND c.visibility = 'PUBLIC' ORDER BY c.created_at`;

    const comments = await pool.query(commentSql, [req.params.id]);

    const history = await pool.query(
      `SELECT h.old_status, h.new_status, h.note, h.changed_at, u.full_name AS changed_by
       FROM request_status_history h JOIN users u ON u.id = h.changed_by
       WHERE h.request_id = $1 ORDER BY h.changed_at`,
      [req.params.id]
    );

    res.json({ ...request, attachments, comments: comments.rows, history: history.rows });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Could not fetch request' });
  }
});

// ---------------------------------------------------------------------------
// FILE UPLOAD -> Amazon S3
// ---------------------------------------------------------------------------

app.post('/api/requests/:id/attachments', authenticate, upload.single('photo'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file supplied' });

  try {
    const owner = await pool.query(
      'SELECT reporter_id FROM requests WHERE id = $1 AND deleted_at IS NULL',
      [req.params.id]
    );
    if (!owner.rows[0]) return res.status(404).json({ error: 'Request not found' });

    if (req.user.role !== 'ADMIN' &&
        String(owner.rows[0].reporter_id) !== String(req.user.id)) {
      return res.status(403).json({ error: 'Not permitted' });
    }

    const ext = (req.file.originalname.split('.').pop() || 'jpg').toLowerCase();
    const key = `requests/${req.params.id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;

    await s3.send(new PutObjectCommand({
      Bucket: BUCKET,
      Key: key,
      Body: req.file.buffer,
      ContentType: req.file.mimetype
    }));

    // Only the key is persisted - never the file itself.
    const saved = await pool.query(
      `INSERT INTO attachments
         (request_id, original_filename, mime_type, size_bytes, s3_key, uploaded_by)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, original_filename, uploaded_at`,
      [req.params.id, req.file.originalname, req.file.mimetype,
       req.file.size, key, req.user.id]
    );

    res.status(201).json(saved.rows[0]);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Upload failed: ' + e.message });
  }
});

// ---------------------------------------------------------------------------
// ADMIN - status transitions
// ---------------------------------------------------------------------------

const ALLOWED = ['PENDING', 'ASSIGNED', 'IN_PROGRESS', 'RESOLVED'];

app.patch('/api/requests/:id/status', authenticate, requireAdmin, async (req, res) => {
  const { status, note } = req.body;

  if (!ALLOWED.includes(status)) {
    return res.status(400).json({ error: 'status must be one of ' + ALLOWED.join(', ') });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const current = await client.query(
      'SELECT status FROM requests WHERE id = $1 AND deleted_at IS NULL FOR UPDATE',
      [req.params.id]
    );
    if (!current.rows[0]) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Request not found' });
    }

    const oldStatus = current.rows[0].status;
    if (oldStatus === status) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Request is already ' + status });
    }

    // resolved_at is set when moving to RESOLVED and cleared when reopened,
    // to satisfy the schema's CHECK constraint.
    const updated = await client.query(
      `UPDATE requests
       SET status = $1::VARCHAR(20),
           resolved_at = CASE WHEN $1::VARCHAR(20) = 'RESOLVED' THEN NOW() ELSE NULL END
       WHERE id = $2
       RETURNING *`,
      [status, req.params.id]
    );

    await client.query(
      `INSERT INTO request_status_history (request_id, changed_by, old_status, new_status, note)
       VALUES ($1, $2, $3, $4, $5)`,
      [req.params.id, req.user.id, oldStatus, status, note || null]
    );

    await client.query('COMMIT');
    res.json(updated.rows[0]);
  } catch (e) {
    await client.query('ROLLBACK');
    console.error(e);
    res.status(500).json({ error: e.message });
  } finally {
    client.release();
  }
});

// ---------------------------------------------------------------------------
// COMMENTS
// ---------------------------------------------------------------------------

app.post('/api/requests/:id/comments', authenticate, async (req, res) => {
  const { body, visibility } = req.body;
  if (!body || !body.trim()) return res.status(400).json({ error: 'Comment body is required' });

  // Only administrators may leave INTERNAL notes.
  const vis = (visibility === 'INTERNAL' && req.user.role === 'ADMIN') ? 'INTERNAL' : 'PUBLIC';

  try {
    const r = await pool.query(
      `INSERT INTO comments (request_id, author_id, body, visibility)
       VALUES ($1, $2, $3, $4)
       RETURNING id, body, visibility, created_at`,
      [req.params.id, req.user.id, body.trim(), vis]
    );
    res.status(201).json(r.rows[0]);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Could not add comment' });
  }
});

// ---------------------------------------------------------------------------
// ADMIN - dashboard counts
// ---------------------------------------------------------------------------

app.get('/api/stats', authenticate, requireAdmin, async (req, res) => {
  const r = await pool.query(
    `SELECT status, COUNT(*)::int AS count
     FROM requests WHERE deleted_at IS NULL GROUP BY status`
  );
  const stats = { PENDING: 0, ASSIGNED: 0, IN_PROGRESS: 0, RESOLVED: 0 };
  r.rows.forEach(row => { stats[row.status] = row.count; });
  res.json(stats);
});

// ---------------------------------------------------------------------------
app.use((err, req, res, next) => {
  console.error(err);
  res.status(400).json({ error: err.message });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, '0.0.0.0', () => {
  console.log('CampusFix API listening on port ' + PORT);
});