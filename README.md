# CampusFix

CampusFix is a campus maintenance request system built for CSBC 252 (Ghana
Communication Technology University). Students and staff ("reporters") submit
maintenance issues — broken lights, plumbing leaks, faulty AC, damaged
furniture, network faults, and so on — against a specific campus location and
category. Administrators triage each request, assign a priority, attach
evidence photos, leave public or internal comments, and move it through a
fixed lifecycle: `PENDING` → `ASSIGNED` → `IN_PROGRESS` → `RESOLVED`. Every
status change is written to an audit trail (`request_status_history`) in the
same database transaction as the update, so the history can never drift from
the current status.

## Architecture

CampusFix follows a three-tier AWS architecture:

```
Client (browser / API consumer)
        |
        v
  EC2 (application tier)
    - Express API (this repo), managed by pm2
    - IAM instance role: grants the EC2 instance permission to read/write
      the S3 bucket without any access keys stored on disk
    - Application logs and instance metrics are monitored via Amazon
      CloudWatch
        |
        +--------------------------+
        v                          v
  Amazon RDS (PostgreSQL)     Amazon S3 (private bucket)
    - data tier                - object storage tier
    - users, categories,       - attachment photos, referenced from the
      locations, requests,       `attachments` table by S3 key only
      attachments, comments,   - bucket is private; the API generates
      request_status_history     short-lived pre-signed URLs on demand
```

Key points:

- **EC2** hosts the Node/Express API. It never touches the local filesystem
  for uploads — files are held in memory only long enough to stream them to
  S3.
- **RDS PostgreSQL** is the single source of truth for all relational data.
  The schema enforces referential integrity and status/priority validity via
  foreign keys and `CHECK` constraints (see
  [`CampusFix_Reviewed_Schema.sql`](CampusFix_Reviewed_Schema.sql)).
- **S3** stores only uploaded evidence photos. The bucket is private; the API
  authorizes the requester first, then mints a pre-signed, time-limited
  download URL rather than exposing a public object URL.
- **IAM instance role** on the EC2 instance supplies AWS credentials to the
  SDK automatically, so no AWS access keys are ever written to `.env` or
  committed to source control.
- **CloudWatch** is the intended target for application and system-level
  monitoring of the EC2 instance (CPU, memory, and log output), consistent
  with the standard AWS three-tier operational model.

## Setup

1. **Environment variables** — copy the example file and fill in real values
   (database credentials, JWT secret, AWS region, S3 bucket name):

   ```bash
   cp .env.example .env
   ```

2. **Install dependencies:**

   ```bash
   npm install
   ```

3. **Load the database schema and seed data.** `load.js` runs the two SQL
   files against the database configured in `.env`, in order:

   ```bash
   node load.js
   ```

   This executes [`CampusFix_Reviewed_Schema.sql`](CampusFix_Reviewed_Schema.sql)
   (tables, constraints, triggers, starter categories) followed by
   [`CampusFix_Seed_Locations_Verified.sql`](CampusFix_Seed_Locations_Verified.sql)
   (campus locations), then prints the resulting table list and row counts.

4. **Start the API:**

   ```bash
   node server.js
   ```

   The server listens on `PORT` from `.env` (default `3000`) and exposes
   `GET /api/health` to confirm it can reach RDS.

Other scripts in this repo:

- `check.js` — dumps the live database's table/column schema, useful for
  confirming what's actually deployed.
- `promote.js <email>` — promotes an existing user to the `ADMIN` role
  (`node promote.js someone@example.com`).
- `demo.js` — exercises the full API lifecycle (register/login, reference
  data, create a request, list/detail, all three status transitions, stats)
  against `http://localhost:3000`.
- `demo-prod.js` — the same lifecycle test, pointed at the deployed EC2
  server instead of localhost.

## API endpoints

All endpoints are prefixed with `/api`. Endpoints marked **Auth** require a
`Bearer` JWT from `/auth/login`; **Admin** additionally requires the caller's
role to be `ADMIN`.

| Method | Path                          | Auth  | Description                                                        |
|--------|-------------------------------|-------|----------------------------------------------------------------------|
| GET    | `/health`                     | —     | Confirms the API is up and can reach RDS.                            |
| POST   | `/auth/register`              | —     | Creates a new `REPORTER` account (bcrypt-hashed password).           |
| POST   | `/auth/login`                 | —     | Verifies credentials, returns a JWT (8h expiry) and user profile.    |
| GET    | `/auth/me`                    | Auth  | Returns the caller's identity as encoded in their JWT.                |
| GET    | `/categories`                 | Auth  | Lists active maintenance categories.                                  |
| GET    | `/locations`                  | Auth  | Lists active campus/building/area locations.                          |
| POST   | `/requests`                   | Auth  | Creates a new maintenance request (status starts `PENDING`).          |
| GET    | `/requests`                   | Auth  | Lists requests — reporters see only their own; admins see all.        |
| GET    | `/requests/:id`                | Auth  | Full request detail: attachments (pre-signed URLs), comments, status history. |
| POST   | `/requests/:id/attachments`    | Auth  | Uploads an evidence photo (JPEG/PNG/WEBP/GIF, max 5MB) to S3.         |
| PATCH  | `/requests/:id/status`         | Admin | Transitions request status; writes a `request_status_history` row in the same transaction. |
| POST   | `/requests/:id/comments`       | Auth  | Adds a comment; only admins may mark a comment `INTERNAL`.            |
| GET    | `/stats`                      | Admin | Returns a count of requests per status, for the admin dashboard.      |

## Team

| Name                        | ID           | Role                                   |
|------------------------------|--------------|-----------------------------------------|
| Samuel Kofi Afrifa            | 2425401293   | Backend Lead — API and AWS deployment  |
| Clifford Djan                 | 2425400968   | Frontend Developer                      |
| Herman Bannerman-Hesse        | 2425401086   | Database Engineer — schema and ERD      |
| Jessey Obeng Akonnor           | 2425400854   | UI/UX Designer — interface flow and design |
| Aaron Asirifi Boakye           | 2425400618   | Cloud/Security Engineer — AWS configuration |
