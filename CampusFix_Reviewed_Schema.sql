-- CampusFix - reviewed PostgreSQL schema
-- CSBC 252 Capstone Project, GCTU
-- Review date: 2026-08-07
--
-- Main design decisions:
--   1. Categories and locations are reference tables, not hard-coded text.
--   2. Priority is assigned/confirmed by an administrator during triage.
--   3. Comments support PUBLIC and INTERNAL visibility.
--   4. Status changes are retained in request_status_history.
--   5. Only an S3 object key is stored; temporary access URLs are generated on demand.
--   6. Users and requests should be deactivated/soft-deleted by the application so
--      maintenance and audit history is not silently erased.

BEGIN;

-- -----------------------------------------------------------------------------
-- USERS
-- -----------------------------------------------------------------------------
CREATE TABLE users (
    id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    full_name       VARCHAR(120) NOT NULL,
    email           VARCHAR(160) NOT NULL,
    password_hash   VARCHAR(255) NOT NULL,
    role            VARCHAR(20)  NOT NULL DEFAULT 'REPORTER',
    is_active       BOOLEAN      NOT NULL DEFAULT TRUE,
    created_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),

    CONSTRAINT users_role_check
        CHECK (role IN ('REPORTER', 'ADMIN'))
);

-- Prevents Herman@gctu.edu.gh and herman@gctu.edu.gh becoming two accounts.
CREATE UNIQUE INDEX uq_users_email_lower ON users ((LOWER(email)));


-- -----------------------------------------------------------------------------
-- CATEGORIES
-- A reference table lets the university add, rename or deactivate categories
-- without changing a database CHECK constraint and redeploying the API.
-- -----------------------------------------------------------------------------
CREATE TABLE categories (
    id                SMALLINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    code              VARCHAR(40)  NOT NULL UNIQUE,
    name              VARCHAR(100) NOT NULL UNIQUE,
    description       VARCHAR(255),
    responsible_unit  VARCHAR(160),
    is_active         BOOLEAN      NOT NULL DEFAULT TRUE,
    created_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);


-- -----------------------------------------------------------------------------
-- LOCATIONS
-- location_detail on requests holds a room number or landmark; this table keeps
-- the campus/building values consistent for reporting and filtering.
-- -----------------------------------------------------------------------------
CREATE TABLE locations (
    id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    campus      VARCHAR(100) NOT NULL,
    building    VARCHAR(120) NOT NULL,
    area        VARCHAR(120),
    is_active   BOOLEAN      NOT NULL DEFAULT TRUE,
    created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX uq_locations_normalized
    ON locations (
        LOWER(campus),
        LOWER(building),
        LOWER(COALESCE(area, ''))
    );


-- -----------------------------------------------------------------------------
-- REQUESTS
-- The API must verify that assignee_id belongs to an ADMIN account.
-- The API should set priority during triage; reporter submissions begin MEDIUM.
-- -----------------------------------------------------------------------------
CREATE TABLE requests (
    id               BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    reporter_id      BIGINT       NOT NULL,
    category_id      SMALLINT     NOT NULL,
    location_id      BIGINT       NOT NULL,
    assignee_id      BIGINT,
    title            VARCHAR(160) NOT NULL,
    description      TEXT         NOT NULL,
    location_detail  VARCHAR(160),
    priority         VARCHAR(10)  NOT NULL DEFAULT 'MEDIUM',
    status           VARCHAR(20)  NOT NULL DEFAULT 'PENDING',
    resolved_at      TIMESTAMPTZ,
    created_at       TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at       TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    deleted_at       TIMESTAMPTZ,

    CONSTRAINT fk_requests_reporter
        FOREIGN KEY (reporter_id) REFERENCES users (id) ON DELETE RESTRICT,

    CONSTRAINT fk_requests_category
        FOREIGN KEY (category_id) REFERENCES categories (id) ON DELETE RESTRICT,

    CONSTRAINT fk_requests_location
        FOREIGN KEY (location_id) REFERENCES locations (id) ON DELETE RESTRICT,

    CONSTRAINT fk_requests_assignee
        FOREIGN KEY (assignee_id) REFERENCES users (id) ON DELETE RESTRICT,

    CONSTRAINT requests_priority_check
        CHECK (priority IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),

    CONSTRAINT requests_status_check
        CHECK (status IN ('PENDING', 'ASSIGNED', 'IN_PROGRESS', 'RESOLVED')),

    CONSTRAINT requests_resolved_at_check
        CHECK (
            (status = 'RESOLVED' AND resolved_at IS NOT NULL)
            OR
            (status <> 'RESOLVED' AND resolved_at IS NULL)
        )
);

CREATE INDEX idx_requests_reporter_created
    ON requests (reporter_id, created_at DESC)
    WHERE deleted_at IS NULL;

CREATE INDEX idx_requests_queue
    ON requests (status, priority, created_at DESC)
    WHERE deleted_at IS NULL;

CREATE INDEX idx_requests_assignee_status
    ON requests (assignee_id, status)
    WHERE deleted_at IS NULL;

CREATE INDEX idx_requests_category_status
    ON requests (category_id, status)
    WHERE deleted_at IS NULL;

CREATE INDEX idx_requests_location
    ON requests (location_id)
    WHERE deleted_at IS NULL;


-- -----------------------------------------------------------------------------
-- ATTACHMENTS
-- The S3 bucket should remain private. Generate a short-lived pre-signed URL
-- when an authorized user views the file; do not store that URL in this table.
-- -----------------------------------------------------------------------------
CREATE TABLE attachments (
    id                 BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    request_id         BIGINT        NOT NULL,
    s3_key             VARCHAR(512)  NOT NULL UNIQUE,
    original_filename  VARCHAR(255)  NOT NULL,
    mime_type          VARCHAR(100)  NOT NULL,
    size_bytes         BIGINT        NOT NULL,
    uploaded_at        TIMESTAMPTZ   NOT NULL DEFAULT NOW(),

    CONSTRAINT fk_attachments_request
        FOREIGN KEY (request_id) REFERENCES requests (id) ON DELETE CASCADE,

    CONSTRAINT attachments_size_check
        CHECK (size_bytes > 0)
);

CREATE INDEX idx_attachments_request
    ON attachments (request_id, uploaded_at);


-- -----------------------------------------------------------------------------
-- COMMENTS
-- PUBLIC comments appear to the reporter and administrators.
-- INTERNAL comments are administrator-only. The API must prevent reporters from
-- creating or reading INTERNAL comments.
-- -----------------------------------------------------------------------------
CREATE TABLE comments (
    id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    request_id  BIGINT       NOT NULL,
    author_id   BIGINT       NOT NULL,
    body        TEXT         NOT NULL,
    visibility  VARCHAR(10)  NOT NULL,
    created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),

    CONSTRAINT fk_comments_request
        FOREIGN KEY (request_id) REFERENCES requests (id) ON DELETE CASCADE,

    CONSTRAINT fk_comments_author
        FOREIGN KEY (author_id) REFERENCES users (id) ON DELETE RESTRICT,

    CONSTRAINT comments_visibility_check
        CHECK (visibility IN ('PUBLIC', 'INTERNAL')),

    CONSTRAINT comments_body_not_blank
        CHECK (LENGTH(BTRIM(body)) > 0)
);

CREATE INDEX idx_comments_request_created
    ON comments (request_id, created_at);


-- -----------------------------------------------------------------------------
-- REQUEST STATUS HISTORY
-- The API must write one row here in the same database transaction as each
-- request status update. old_status is NULL for the initial PENDING event.
-- -----------------------------------------------------------------------------
CREATE TABLE request_status_history (
    id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    request_id  BIGINT       NOT NULL,
    changed_by  BIGINT       NOT NULL,
    old_status  VARCHAR(20),
    new_status  VARCHAR(20)  NOT NULL,
    note        VARCHAR(500),
    changed_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),

    CONSTRAINT fk_status_history_request
        FOREIGN KEY (request_id) REFERENCES requests (id) ON DELETE CASCADE,

    CONSTRAINT fk_status_history_user
        FOREIGN KEY (changed_by) REFERENCES users (id) ON DELETE RESTRICT,

    CONSTRAINT status_history_old_status_check
        CHECK (
            old_status IS NULL OR
            old_status IN ('PENDING', 'ASSIGNED', 'IN_PROGRESS', 'RESOLVED')
        ),

    CONSTRAINT status_history_new_status_check
        CHECK (
            new_status IN ('PENDING', 'ASSIGNED', 'IN_PROGRESS', 'RESOLVED')
        ),

    CONSTRAINT status_history_changed_check
        CHECK (old_status IS NULL OR old_status <> new_status)
);

CREATE INDEX idx_status_history_request_changed
    ON request_status_history (request_id, changed_at);


-- -----------------------------------------------------------------------------
-- UPDATED_AT TRIGGERS
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_users_updated_at
    BEFORE UPDATE ON users
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_categories_updated_at
    BEFORE UPDATE ON categories
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_locations_updated_at
    BEFORE UPDATE ON locations
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_requests_updated_at
    BEFORE UPDATE ON requests
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_comments_updated_at
    BEFORE UPDATE ON comments
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();


-- -----------------------------------------------------------------------------
-- GCTU-APPROPRIATE STARTER CATEGORIES
-- These can be edited or deactivated by an administrator later.
-- -----------------------------------------------------------------------------
INSERT INTO categories (code, name, description, responsible_unit) VALUES
    ('ELECTRICAL_POWER',
     'Electrical and Power',
     'Lighting, sockets, wiring, power supply and related electrical faults.',
     'Property and Maintenance Office'),

    ('PLUMBING_WATER',
     'Plumbing and Water',
     'Leaks, taps, washrooms, pipes, water supply and drainage faults.',
     'Property and Maintenance Office'),

    ('CARPENTRY_FURNITURE',
     'Carpentry and Furniture',
     'Doors, locks, desks, chairs, cabinets and other wooden fittings.',
     'Property and Maintenance Office'),

    ('BUILDING_CIVIL',
     'Building and Civil Works',
     'Walls, ceilings, roofs, windows, painting and structural defects.',
     'Directorate of Works and Physical Development'),

    ('AIR_CONDITIONING',
     'Air Conditioning and Ventilation',
     'Air conditioners, fans and ventilation faults.',
     'Property and Maintenance Office'),

    ('CLEANING_SANITATION',
     'Cleaning and Sanitation',
     'Cleaning, refuse, washroom hygiene and sanitation concerns.',
     'Property and Maintenance Office'),

    ('ICT_NETWORK',
     'ICT and Network',
     'Campus internet, network points, shared ICT equipment and system faults.',
     'Directorate of Information Communication Technology'),

    ('GROUNDS_ROADS_DRAINAGE',
     'Grounds, Roads and Drainage',
     'Gardens, walkways, internal roads, outdoor flooding and open drains.',
     'Directorate of Works and Physical Development'),

    ('SAFETY_SECURITY',
     'Safety and Security',
     'Unsafe facilities, broken access controls and non-emergency security concerns.',
     'Directorate of General Administration and Operations'),

    ('OTHER',
     'Other',
     'A campus maintenance issue that does not match another category.',
     'Property and Maintenance Office');

COMMIT;

