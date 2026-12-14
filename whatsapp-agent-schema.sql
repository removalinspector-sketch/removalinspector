CREATE TABLE IF NOT EXISTS wa_contacts (
  phone TEXT PRIMARY KEY,
  display_name TEXT,
  opted_out INTEGER NOT NULL DEFAULT 0 CHECK (opted_out IN (0, 1)),
  needs_human INTEGER NOT NULL DEFAULT 0 CHECK (needs_human IN (0, 1)),
  human_reason TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  last_message_at INTEGER
);
CREATE TABLE IF NOT EXISTS wa_messages (
  wamid TEXT PRIMARY KEY,
  phone TEXT NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('in', 'out')),
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (phone) REFERENCES wa_contacts(phone)
);
CREATE INDEX IF NOT EXISTS idx_wa_messages_phone_created
  ON wa_messages (phone, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_wa_contacts_last_message
  ON wa_contacts (last_message_at DESC);
