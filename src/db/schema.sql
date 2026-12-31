-- AutoJobApper schema

-- Approved content library: every bullet/project/skill item extracted from the .tex sources.
-- Source-derived items are approved=1; agent-proposed items start approved=0 (gated).
CREATE TABLE IF NOT EXISTS library_items (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,              -- summary | experience | project | education | skill | bullet | contact
  variant TEXT NOT NULL,           -- send | general
  source_file TEXT NOT NULL,
  title TEXT,                      -- org / project / school name
  subtitle TEXT,                   -- role / tech stack / degree
  dates TEXT,
  location TEXT,
  content TEXT,                    -- bullet text, skill text, or summary text (NULL for groups)
  data TEXT,                       -- JSON: { args, bulletIds, label, name, tech, raw, ... }
  approved INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_library_variant_kind ON library_items (variant, kind);

CREATE TABLE IF NOT EXISTS preferences (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,             -- JSON
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL,
  external_id TEXT,
  dedupe_key TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  company TEXT,
  location TEXT,
  remote INTEGER,
  salary_min INTEGER,
  salary_max INTEGER,
  currency TEXT,
  url TEXT,
  description TEXT,
  posted_at TEXT,
  discovered_at TEXT NOT NULL DEFAULT (datetime('now')),
  status TEXT NOT NULL DEFAULT 'discovered',  -- discovered | shortlisted | skipped | applied
  skip_reason TEXT,
  score INTEGER,
  score_reason TEXT
);
CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs (status);

CREATE TABLE IF NOT EXISTS applications (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES jobs (id),
  base_variant TEXT NOT NULL,
  tex_path TEXT,
  pdf_path TEXT,
  status TEXT NOT NULL DEFAULT 'prepared',    -- prepared | filled | approved | submitted | interview | offer | rejected | ghosted | manual_needed
  submitted_at TEXT,
  notes TEXT,
  form_qa TEXT,                               -- JSON array of {q, a}: the form's questions/fields and the answers filled
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS approvals (
  code TEXT PRIMARY KEY,
  application_id TEXT NOT NULL REFERENCES applications (id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  used INTEGER NOT NULL DEFAULT 0
);