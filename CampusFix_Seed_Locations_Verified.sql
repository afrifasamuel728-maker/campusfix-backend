-- CampusFix - verified GCTU location seed data
-- Run AFTER CampusFix_Reviewed_Schema.sql
-- Verified: 2026-08-07
-- Owner: Herman Bannerman-Hesse (2425401086), Database Engineer
--
-- PURPOSE
--   requests.location_id is NOT NULL and references locations(id).
--   These rows make a fresh database usable without inventing campus names.
--
-- VERIFICATION SOURCES (official GCTU pages)
--   1. Current GCTU Facility Booking System:
--      https://booking.gctu.edu.gh/facilities
--   2. GCTU Student Affairs Office locations:
--      https://site.gctu.edu.gh/student-affairs-office
--   3. Block C rooms and ACS Lab (22 Jul 2025):
--      https://site.gctu.edu.gh/news/acs-led-refurbished-lecture-rooms-commissioned.aspx
--   4. Computing and Technology Hub in C-Block:
--      https://site.gctu.edu.gh/news/gctu-unveils-new-computing-and-technology-hub.aspx
--   5. CITSET Lab in the SGSR Block (2025):
--      https://site.gctu.edu.gh/news/deputy-minister-of-cdti-commissions-60-user-citset-lab-at-gctu.aspx
--   6. Multipurpose Sports Complex at the Tesano main campus:
--      https://site.gctu.edu.gh/news/ultra-modern-sports-complex-commisioned.aspx
--   7. Main Campus Library and 8-storey Lecture Hall/Offices Complex (2026):
--      https://site.gctu.edu.gh/news/gctu-inducts-over-5000-fresh-students-for-2025-2026-academic-year.aspx
--   8. GCTU hostel blocks A, B and C (legacy official housing page), with
--      Hostel Block C also confirmed on the current Student Affairs page:
--      https://site.gctu.edu.gh/uncategorized/housing-and-accomodation.aspx
--
-- SCOPE DECISION
--   This file actively seeds GCTU campus facilities and the GCTU hostel blocks.
--   The older housing page also lists International Students Hostel, Tesano
--   Palace and Abeka Hostel. They are excluded from active seed data because
--   the page dates from 2014 and their current GCTU affiliation/operation could
--   not be confirmed from a recent official source.

BEGIN;

INSERT INTO locations (campus, building, area) VALUES
    -- -------------------------------------------------------------------------
    -- TESANO CAMPUS - MAIN ADMINISTRATIVE BUILDING
    -- -------------------------------------------------------------------------
    ('Tesano Campus', 'Main Administrative Building', 'Student Affairs Office'),
    ('Tesano Campus', 'Main Administrative Building', 'Vice-Chancellor''s Board Room'),
    ('Tesano Campus', 'Main Administrative Building', 'Conference Room A3'),
    ('Tesano Campus', 'Main Administrative Building', 'Eva von Hirsch Auditorium'),
    ('Tesano Campus', 'Main Administrative Building', 'Video Conference Center'),
    ('Tesano Campus', 'Main Administrative Building', 'Computer Lab 1'),
    ('Tesano Campus', 'Main Administrative Building', 'Quadrangle'),

    -- -------------------------------------------------------------------------
    -- TESANO CAMPUS - CLASSROOM BLOCKS
    -- -------------------------------------------------------------------------
    ('Tesano Campus', 'Classroom Block B', 'Centre for Online Teaching and Learning (COLT)'),

    ('Tesano Campus', 'Classroom Block C', 'Room C1a-C1c (Great Hall)'),
    ('Tesano Campus', 'Classroom Block C', 'Lecture Hall C14'),
    ('Tesano Campus', 'Classroom Block C', 'Lecture Hall C15'),
    ('Tesano Campus', 'Classroom Block C', 'Lecture Hall C16'),
    ('Tesano Campus', 'Classroom Block C', 'Lecture Hall C17'),
    ('Tesano Campus', 'Classroom Block C', 'ACS Lab'),
    ('Tesano Campus', 'Classroom Block C', 'Computing and Technology Hub'),

    -- -------------------------------------------------------------------------
    -- TESANO CAMPUS - SCHOOL OF GRADUATE STUDIES AND RESEARCH (SGSR)
    -- -------------------------------------------------------------------------
    ('Tesano Campus', 'School of Graduate Studies and Research Building', 'Room G6'),
    ('Tesano Campus', 'School of Graduate Studies and Research Building', 'PhD Hall 1 (Room G7)'),
    ('Tesano Campus', 'School of Graduate Studies and Research Building', 'PhD Hall 2 (Room G8)'),
    ('Tesano Campus', 'School of Graduate Studies and Research Building', 'Vice-Chancellor''s Conference Room (Room G13)'),
    ('Tesano Campus', 'School of Graduate Studies and Research Building', 'CITSET Lab'),

    -- -------------------------------------------------------------------------
    -- TESANO CAMPUS - OTHER ACADEMIC, SHARED AND OUTDOOR FACILITIES
    -- -------------------------------------------------------------------------
    ('Tesano Campus', 'Main Campus Library', 'Reading and Study Areas'),
    ('Tesano Campus', '8-Storey Lecture Hall and Offices Complex', 'Lecture Halls and Offices'),
    ('Tesano Campus', 'Faculty of Engineering', 'Forecourt'),
    ('Tesano Campus', 'Open Air Theater', NULL),
    ('Tesano Campus', 'Multipurpose Sports Complex', NULL),

    -- -------------------------------------------------------------------------
    -- TESANO CAMPUS - GCTU HOSTEL BLOCKS
    -- Hostel Block C is also a current Student Affairs contact location.
    -- -------------------------------------------------------------------------
    ('Tesano Campus', 'Hostel Block A', 'Rooms'),
    ('Tesano Campus', 'Hostel Block A', 'Washrooms'),
    ('Tesano Campus', 'Hostel Block B', 'Rooms'),
    ('Tesano Campus', 'Hostel Block B', 'Washrooms'),
    ('Tesano Campus', 'Hostel Block C', 'Rooms'),
    ('Tesano Campus', 'Hostel Block C', 'Washrooms'),
    ('Tesano Campus', 'Hostel Block C', 'Student Affairs Office'),

    -- -------------------------------------------------------------------------
    -- ABEKA CAMPUS
    -- -------------------------------------------------------------------------
    ('Abeka Campus', 'Block A', 'Student Affairs Office'),
    ('Abeka Campus', 'Abeka Campus Library', 'Reading and Study Areas')

ON CONFLICT DO NOTHING;

COMMIT;


-- -----------------------------------------------------------------------------
-- ADMINISTRATOR ACCOUNT
-- -----------------------------------------------------------------------------
-- Do not seed a plaintext password or a hand-written password hash.
-- Register through the API so the normal bcrypt logic is used, then promote
-- the selected account once:
--
-- UPDATE users
-- SET role = 'ADMIN'
-- WHERE LOWER(email) = 'admin-email@example.com';


-- -----------------------------------------------------------------------------
-- VERIFICATION
-- -----------------------------------------------------------------------------
-- The insert contains 34 verified location rows. ON CONFLICT DO NOTHING makes
-- the seed safe to run again against the reviewed schema's normalized unique
-- location index.
--
-- SELECT COUNT(*) AS category_count FROM categories;   -- expected: 10
-- SELECT COUNT(*) AS location_count FROM locations;    -- expected: 34 on fresh DB
--
-- SELECT id, campus, building, area
-- FROM locations
-- ORDER BY campus, building, area NULLS FIRST;

