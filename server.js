const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');
const PDFDocument = require('pdfkit');
const { askMistral } = require('./services/mistralService');
const { buildPersonalPlan } = require('./services/procedureEngine');
const { detectProfileUpdates, applyProfileUpdates, addUniqueDocuments } = require('./services/profileUpdater');
require('dotenv').config();

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const APP_NAME = process.env.APP_NAME || 'Juray IA';
const PUBLIC_DIR = __dirname;
const DATA_DIR = path.join(__dirname, 'data');
const DB_PATH = path.join(DATA_DIR, 'app.db');

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new DatabaseSync(DB_PATH);
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    expires_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS chats (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    title TEXT DEFAULT 'Nuova chat',
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    chat_id INTEGER,
    role TEXT NOT NULL CHECK(role IN ('user', 'assistant')),
    content TEXT NOT NULL,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (chat_id) REFERENCES chats(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS message_feedback (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    message_id INTEGER,
    chat_id INTEGER,
    feedback TEXT NOT NULL CHECK(feedback IN ('like', 'dislike')),
    content TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (message_id) REFERENCES messages(id) ON DELETE SET NULL,
    FOREIGN KEY (chat_id) REFERENCES chats(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS pending_profile_updates (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    chat_id INTEGER,
    updates_json TEXT NOT NULL,
    applied_text TEXT NOT NULL,
    status TEXT DEFAULT 'pending' CHECK(status IN ('pending', 'confirmed', 'cancelled')),
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    resolved_at TEXT,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (chat_id) REFERENCES chats(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS profile_update_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    source TEXT DEFAULT 'chat',
    field TEXT NOT NULL,
    old_value TEXT,
    new_value TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );
`);

const SESSION_DURATION_MS = 20 * 60 * 1000;
function nextSessionExpiry() {
  return new Date(Date.now() + SESSION_DURATION_MS).toISOString();
}

function ensureColumn(table, column, definition) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all().map((item) => item.name);
  if (!columns.includes(column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}

[
  ['age', 'INTEGER'],
  ['country', "TEXT DEFAULT 'Camerun'"],
  ['city', 'TEXT'],
  ['nationality', 'TEXT'],
  ['education_level', 'TEXT'],
  ['current_diploma', 'TEXT'],
  ['target_level', 'TEXT'],
  ['field_interest', 'TEXT'],
  ['preferred_city', 'TEXT'],
  ['start_year', 'TEXT'],
  ['italian_level', 'TEXT'],
  ['english_level', 'TEXT'],
  ['procedure_status', 'TEXT'],
  ['documents_ready', 'TEXT'],
  ['profile_notes', 'TEXT'],
  ['preferred_language', "TEXT DEFAULT 'Italiano'"]
].forEach(([column, definition]) => ensureColumn('users', column, definition));
ensureColumn('messages', 'chat_id', 'INTEGER');
ensureColumn('sessions', 'expires_at', 'TEXT');
db.prepare("UPDATE sessions SET expires_at = ? WHERE expires_at IS NULL OR expires_at = ''").run(nextSessionExpiry());

function normalizeEmail(email) { return String(email || '').trim().toLowerCase(); }
function clean(value) { return String(value || '').trim(); }
function nullable(value) { const text = clean(value); return text || null; }
function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}
function verifyPassword(password, storedHash) {
  const [salt, originalHash] = String(storedHash || '').split(':');
  if (!salt || !originalHash) return false;
  const derivedHash = crypto.scryptSync(password, salt, 64);
  const originalBuffer = Buffer.from(originalHash, 'hex');
  return originalBuffer.length === derivedHash.length && crypto.timingSafeEqual(originalBuffer, derivedHash);
}
function createSession(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = nextSessionExpiry();
  db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)').run(token, userId, expiresAt);
  return { token, expiresAt };
}
function getSessionToken(req) {
  const authHeader = req.headers.authorization || '';
  if (authHeader.startsWith('Bearer ')) return authHeader.slice(7).trim();
  return req.headers['x-session-token'] || '';
}
function userSelectSql() {
  return `id, name, email, age, country, city, nationality, education_level, current_diploma,
    target_level, field_interest, preferred_city, start_year, italian_level, english_level,
    procedure_status, documents_ready, profile_notes, preferred_language`;
}
function getUserByToken(token) {
  if (!token) return null;

  const record = db.prepare(`
    SELECT sessions.expires_at AS sessionExpiresAt, ${userSelectSql()}
    FROM sessions
    JOIN users ON users.id = sessions.user_id
    WHERE sessions.token = ?
  `).get(token);

  if (!record) return null;

  if (!record.sessionExpiresAt || new Date(record.sessionExpiresAt).getTime() <= Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    return null;
  }

  const refreshedExpiry = nextSessionExpiry();
  db.prepare('UPDATE sessions SET expires_at = ? WHERE token = ?').run(refreshedExpiry, token);
  record.sessionExpiresAt = refreshedExpiry;

  return record;
}
function requireAuth(req, res, next) {
  const token = getSessionToken(req);
  const user = getUserByToken(token);
  if (!user) return res.status(401).json({ message: 'Sessione scaduta. Effettua di nuovo il login.' });
  req.user = user;
  req.sessionToken = token;
  next();
}

function shortTitle(text) {
  const value = clean(text).replace(/\s+/g, ' ');
  if (!value) return 'Nuova chat';
  return value.length > 44 ? `${value.slice(0, 44)}…` : value;
}

function createChat(userId, title = 'Nuova chat') {
  const result = db.prepare('INSERT INTO chats (user_id, title) VALUES (?, ?)').run(userId, title);
  return db.prepare('SELECT id, title, created_at AS createdAt, updated_at AS updatedAt FROM chats WHERE id = ?').get(result.lastInsertRowid);
}


function applyProfileUpdatesWithLog(userId, updates = {}, source = 'chat') {
  const before = db.prepare(`SELECT ${userSelectSql()} FROM users WHERE id = ?`).get(userId);
  const updated = applyProfileUpdates(db, userId, updates, userSelectSql) || before;
  const entries = Object.entries(updates).filter(([field]) => before && Object.prototype.hasOwnProperty.call(before, field));
  for (const [field, newValue] of entries) {
    const oldValue = before[field] == null ? '' : String(before[field]);
    const nextValue = newValue == null ? '' : String(newValue);
    if (oldValue !== nextValue) {
      db.prepare('INSERT INTO profile_update_log (user_id, source, field, old_value, new_value) VALUES (?, ?, ?, ?, ?)')
        .run(userId, source, field, oldValue, nextValue);
    }
  }
  return updated;
}

function createPendingProfileUpdate(userId, chatId, detected) {
  const result = db.prepare(`
    INSERT INTO pending_profile_updates (user_id, chat_id, updates_json, applied_text)
    VALUES (?, ?, ?, ?)
  `).run(userId, chatId || null, JSON.stringify(detected.updates || {}), JSON.stringify(detected.applied || []));
  return {
    id: result.lastInsertRowid,
    updates: detected.updates || {},
    applied: detected.applied || []
  };
}

function getPendingProfileUpdate(userId, pendingId) {
  const row = db.prepare('SELECT * FROM pending_profile_updates WHERE id = ? AND user_id = ? AND status = ?')
    .get(Number(pendingId), userId, 'pending');
  if (!row) return null;
  return {
    ...row,
    updates: JSON.parse(row.updates_json || '{}'),
    applied: JSON.parse(row.applied_text || '[]')
  };
}

function languageLabel(value) {
  const normalized = clean(value).toLowerCase();
  if (normalized.startsWith('fr')) return 'Francese';
  if (normalized.startsWith('en')) return 'Inglese';
  return 'Italiano';
}

function getUserChats(userId) {
  return db.prepare(`
    SELECT
      chats.id,
      chats.title,
      chats.created_at AS createdAt,
      chats.updated_at AS updatedAt,
      COUNT(messages.id) AS messageCount
    FROM chats
    LEFT JOIN messages ON messages.chat_id = chats.id
    WHERE chats.user_id = ?
    GROUP BY chats.id
    ORDER BY datetime(chats.updated_at) DESC, chats.id DESC
  `).all(userId);
}

function getOrCreateChat(userId, chatId = null) {
  if (chatId) {
    const existing = db.prepare('SELECT id, title, created_at AS createdAt, updated_at AS updatedAt FROM chats WHERE id = ? AND user_id = ?').get(Number(chatId), userId);
    if (existing) return existing;
  }
  const latest = db.prepare('SELECT id, title, created_at AS createdAt, updated_at AS updatedAt FROM chats WHERE user_id = ? ORDER BY datetime(updated_at) DESC, id DESC LIMIT 1').get(userId);
  return latest || createChat(userId);
}

function migrateExistingMessagesToChats() {
  const users = db.prepare('SELECT id FROM users').all();
  for (const user of users) {
    let chat = db.prepare('SELECT id FROM chats WHERE user_id = ? ORDER BY id ASC LIMIT 1').get(user.id);
    if (!chat) chat = createChat(user.id, 'Prima chat');
    db.prepare('UPDATE messages SET chat_id = ? WHERE user_id = ? AND chat_id IS NULL').run(chat.id, user.id);
  }
}
function upsertDemoUser() {
  const email = 'juray@gmail.com';
  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
  if (!existing) {
    db.prepare(`INSERT INTO users (
      name, email, password_hash, age, country, city, nationality, education_level,
      current_diploma, target_level, field_interest, preferred_city, start_year,
      italian_level, english_level, procedure_status, documents_ready, profile_notes
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      'Demo User', email, hashPassword('1234'), 20, 'Camerun', 'Douala', 'Camerunese',
      'Baccalauréat', 'Bac scientifique', 'Laurea triennale', 'Informatica', 'Torino', '2026',
      'A2', 'B1', 'Ricerca università', 'Passaporto', 'Profilo demo per test.'
    );
  }
}
upsertDemoUser();
migrateExistingMessagesToChats();

app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(express.static(PUBLIC_DIR));

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', app: APP_NAME, node: true, provider: 'mistral', model: process.env.MISTRAL_MODEL || 'mistral-small-latest' });
});

app.get('/api/providers', requireAuth, (_req, res) => {
  res.json({ mistral: Boolean(process.env.MISTRAL_API_KEY), defaultProvider: 'mistral', providers: ['mistral'] });
});

app.post('/api/signup', (req, res) => {
  const name = clean(req.body.name);
  const email = normalizeEmail(req.body.email);
  const password = String(req.body.password || '');
  const age = req.body.age ? Number(req.body.age) : null;

  if (name.length < 2) return res.status(400).json({ message: 'Enter a valid name.' });
  if (!email || !email.includes('@')) return res.status(400).json({ message: 'Enter a valid email.' });
  if (password.length < 4) return res.status(400).json({ message: 'Password must contain at least 4 characters.' });
  if (age !== null && (!Number.isInteger(age) || age < 14 || age > 80)) return res.status(400).json({ message: 'Enter a valid age.' });

  const profile = {
    age,
    country: nullable(req.body.country) || 'Camerun',
    city: nullable(req.body.city),
    nationality: nullable(req.body.nationality),
    education_level: nullable(req.body.education_level),
    current_diploma: nullable(req.body.current_diploma),
    target_level: nullable(req.body.target_level),
    field_interest: nullable(req.body.field_interest),
    preferred_city: nullable(req.body.preferred_city),
    start_year: nullable(req.body.start_year),
    italian_level: nullable(req.body.italian_level),
    english_level: nullable(req.body.english_level),
    procedure_status: nullable(req.body.procedure_status),
    documents_ready: nullable(req.body.documents_ready),
    profile_notes: nullable(req.body.profile_notes)
  };

  try {
    const result = db.prepare(`INSERT INTO users (
      name, email, password_hash, age, country, city, nationality, education_level,
      current_diploma, target_level, field_interest, preferred_city, start_year,
      italian_level, english_level, procedure_status, documents_ready, profile_notes
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      name, email, hashPassword(password), profile.age, profile.country, profile.city,
      profile.nationality, profile.education_level, profile.current_diploma, profile.target_level,
      profile.field_interest, profile.preferred_city, profile.start_year, profile.italian_level,
      profile.english_level, profile.procedure_status,
      profile.documents_ready, profile.profile_notes
    );
    const user = db.prepare(`SELECT ${userSelectSql()} FROM users WHERE id = ?`).get(result.lastInsertRowid);
    const sessionData = createSession(user.id);
    res.status(201).json({ message: 'Account created.', user, token: sessionData.token, expiresAt: sessionData.expiresAt });
  } catch (error) {
    if (String(error.message).includes('UNIQUE')) return res.status(409).json({ message: 'Email already registered.' });
    console.error(error);
    res.status(500).json({ message: 'Signup failed.' });
  }
});

app.post('/api/login', (req, res) => {
  const email = normalizeEmail(req.body.email);
  const password = String(req.body.password || '');
  if (!email || !password) return res.status(400).json({ message: 'Email and password are required.' });
  const record = db.prepare(`SELECT ${userSelectSql()}, password_hash FROM users WHERE email = ?`).get(email);
  if (!record || !verifyPassword(password, record.password_hash)) return res.status(401).json({ message: 'Invalid email or password.' });
  const sessionData = createSession(record.id);
  delete record.password_hash;
  res.json({ message: 'Login successful.', token: sessionData.token, expiresAt: sessionData.expiresAt, user: record });
});

app.get('/api/me', requireAuth, (req, res) => {
  const chats = getUserChats(req.user.id);
  const activeChat = getOrCreateChat(req.user.id);
  const messages = db.prepare(`
    SELECT id, chat_id AS chatId, role, content, created_at AS createdAt
    FROM messages
    WHERE user_id = ? AND chat_id = ?
    ORDER BY id ASC
    LIMIT 200
  `).all(req.user.id, activeChat.id);
  res.json({ user: req.user, chats, activeChat, messages, plan: buildPersonalPlan(req.user), expiresAt: req.user.sessionExpiresAt });
});

app.post('/api/logout', requireAuth, (req, res) => {
  db.prepare('DELETE FROM sessions WHERE token = ?').run(req.sessionToken);
  res.json({ message: 'Logged out.' });
});

app.get('/api/chats', requireAuth, (req, res) => {
  const chats = getUserChats(req.user.id);
  res.json({ chats, activeChat: chats[0] || createChat(req.user.id), expiresAt: req.user.sessionExpiresAt });
});

app.post('/api/chats', requireAuth, (req, res) => {
  const title = shortTitle(req.body.title || 'Nuova chat');
  const chat = createChat(req.user.id, title);
  res.status(201).json({ chat, chats: getUserChats(req.user.id), expiresAt: req.user.sessionExpiresAt });
});


app.get('/api/progress', requireAuth, (req, res) => {
  const plan = buildPersonalPlan(req.user);
  res.json({ plan, user: req.user, expiresAt: req.user.sessionExpiresAt });
});

app.post('/api/profile/documents', requireAuth, (req, res) => {
  const documentsReady = clean(req.body.documents_ready);
  applyProfileUpdatesWithLog(req.user.id, { documents_ready: documentsReady }, 'documents-panel');
  const user = db.prepare(`SELECT ${userSelectSql()} FROM users WHERE id = ?`).get(req.user.id);
  const plan = buildPersonalPlan(user);
  res.json({ message: 'Documenti aggiornati.', user, plan, expiresAt: req.user.sessionExpiresAt });
});

app.post('/api/profile/status', requireAuth, (req, res) => {
  const status = clean(req.body.procedure_status);
  applyProfileUpdatesWithLog(req.user.id, { procedure_status: status }, 'status-panel');
  const user = db.prepare(`SELECT ${userSelectSql()} FROM users WHERE id = ?`).get(req.user.id);
  const plan = buildPersonalPlan(user);
  res.json({ message: 'Stato aggiornato.', user, plan, expiresAt: req.user.sessionExpiresAt });
});

app.patch('/api/profile', requireAuth, (req, res) => {
  const allowed = [
    'age', 'country', 'city', 'nationality', 'education_level', 'current_diploma',
    'target_level', 'field_interest', 'preferred_city', 'start_year', 'italian_level',
    'english_level', 'procedure_status', 'documents_ready', 'profile_notes', 'preferred_language'
  ];
  const updates = {};
  for (const field of allowed) {
    if (Object.prototype.hasOwnProperty.call(req.body, field)) {
      updates[field] = field === 'age' && req.body[field] !== '' ? Number(req.body[field]) : nullable(req.body[field]);
    }
  }
  const user = applyProfileUpdatesWithLog(req.user.id, updates, 'manual-profile');
  const plan = buildPersonalPlan(user);
  res.json({ message: 'Profilo aggiornato.', user, plan, expiresAt: req.user.sessionExpiresAt });
});

app.post('/api/checklist/item', requireAuth, (req, res) => {
  const label = clean(req.body.label);
  const done = req.body.done !== false;
  if (!label) return res.status(400).json({ message: 'Checklist item missing.' });

  let documentsReady = clean(req.user.documents_ready);
  if (done) {
    documentsReady = addUniqueDocuments(documentsReady, [label]);
  } else {
    const normalizedLabel = label.toLowerCase();
    documentsReady = documentsReady
      .split(/[,;\n]/)
      .map((item) => item.trim())
      .filter((item) => item && item.toLowerCase() !== normalizedLabel)
      .join(', ');
  }

  applyProfileUpdatesWithLog(req.user.id, { documents_ready: documentsReady }, 'documents-panel');
  const user = db.prepare(`SELECT ${userSelectSql()} FROM users WHERE id = ?`).get(req.user.id);
  const plan = buildPersonalPlan(user);
  res.json({ message: 'Checklist aggiornata.', user, plan, expiresAt: req.user.sessionExpiresAt });
});


app.get('/api/profile/updates', requireAuth, (req, res) => {
  const updates = db.prepare(`
    SELECT id, source, field, old_value AS oldValue, new_value AS newValue, created_at AS createdAt
    FROM profile_update_log
    WHERE user_id = ?
    ORDER BY datetime(created_at) DESC, id DESC
    LIMIT 50
  `).all(req.user.id);
  res.json({ updates, expiresAt: req.user.sessionExpiresAt });
});

app.post('/api/profile/update-proposals/:id/confirm', requireAuth, (req, res) => {
  const pending = getPendingProfileUpdate(req.user.id, req.params.id);
  if (!pending) return res.status(404).json({ message: 'Proposta di modifica non trovata o già risolta.' });

  const user = applyProfileUpdatesWithLog(req.user.id, pending.updates, 'chat-confirmed');
  db.prepare("UPDATE pending_profile_updates SET status = 'confirmed', resolved_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?")
    .run(pending.id, req.user.id);

  res.json({
    message: 'Modifica confermata e profilo aggiornato.',
    user,
    plan: buildPersonalPlan(user),
    applied: pending.applied,
    expiresAt: req.user.sessionExpiresAt
  });
});

app.post('/api/profile/update-proposals/:id/cancel', requireAuth, (req, res) => {
  const pending = getPendingProfileUpdate(req.user.id, req.params.id);
  if (!pending) return res.status(404).json({ message: 'Proposta di modifica non trovata o già risolta.' });

  db.prepare("UPDATE pending_profile_updates SET status = 'cancelled', resolved_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?")
    .run(pending.id, req.user.id);

  res.json({ message: 'Modifica annullata. Il profilo non è stato cambiato.', expiresAt: req.user.sessionExpiresAt });
});

app.get('/api/plan/export', requireAuth, (req, res) => {
  const plan = buildPersonalPlan(req.user);
  const checklistLines = plan.checklist.map((item) => `- [${item.done ? 'x' : ' '}] ${item.label} | Priorità: ${item.priority} | Fase: ${item.phase}`).join('\n');
  const warnings = plan.warnings.length ? plan.warnings.map((warning) => `- ${warning}`).join('\n') : '- Nessuna incongruenza evidente.';
  const content = `# Piano personalizzato Juray IA\n\n## Profilo\n- Nome: ${req.user.name || ''}\n- Email: ${req.user.email || ''}\n- Istruzione: ${req.user.education_level || ''}\n- Titolo: ${req.user.current_diploma || ''}\n- Obiettivo: ${req.user.target_level || ''}\n- Area: ${req.user.field_interest || ''}\n- Italiano: ${req.user.italian_level || ''}\n- Lingua preferita: ${req.user.preferred_language || 'Italiano'}\n- Stato procedura: ${req.user.procedure_status || ''}\n\n## Avanzamento\n${plan.progress}% (${plan.completed}/${plan.total})\n\n## Prossimo passo\n${plan.nextStep.label}\n\n## Checklist\n${checklistLines}\n\n## Attenzioni\n${warnings}\n\n## Fonti da verificare\n- Documento locale: Studio immatricolazione 2026/2027\n- Universitaly studenti stranieri\n- Università scelta\n- Rappresentanza italiana competente\n`;
  res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="juray-piano-personalizzato.md"');
  res.send(content);
});


app.get('/api/plan/export-pdf', requireAuth, (req, res) => {
  const plan = buildPersonalPlan(req.user);
  const doc = new PDFDocument({ margin: 48, size: 'A4' });

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', 'attachment; filename="juray-piano-personalizzato.pdf"');
  doc.pipe(res);

  doc.fontSize(22).text('Juray IA - Piano personalizzato', { underline: false });
  doc.moveDown(0.5);
  doc.fontSize(10).fillColor('#666').text('Documento generato automaticamente. Verificare sempre le informazioni su Universitaly, università scelta e rappresentanza italiana competente.');
  doc.moveDown();

  doc.fillColor('#111').fontSize(15).text('Profilo studente');
  doc.fontSize(11);
  const profileLines = [
    ['Nome', req.user.name],
    ['Email', req.user.email],
    ['Istruzione', req.user.education_level],
    ['Titolo', req.user.current_diploma],
    ['Obiettivo', req.user.target_level],
    ['Area', req.user.field_interest],
    ['Italiano', req.user.italian_level],
    ['Lingua preferita', req.user.preferred_language || 'Italiano'],
    ['Stato procedura', req.user.procedure_status]
  ];
  profileLines.forEach(([label, value]) => doc.text(`${label}: ${value || '-'}`));
  doc.moveDown();

  doc.fontSize(15).text('Avanzamento');
  doc.fontSize(11).text(`${plan.progress}% completato (${plan.completed}/${plan.total})`);
  doc.text(`Prossimo passo: ${plan.nextStep?.label || '-'}`);
  doc.moveDown();

  doc.fontSize(15).text('Checklist');
  doc.fontSize(10);
  plan.checklist.forEach((item, index) => {
    const mark = item.done ? '[x]' : '[ ]';
    doc.text(`${index + 1}. ${mark} ${item.label} - Priorità: ${item.priority || 'Media'} - Fase: ${item.phase || '-'}`);
  });
  doc.moveDown();

  doc.fontSize(15).text('Attenzioni');
  doc.fontSize(10);
  if (plan.warnings?.length) plan.warnings.forEach((warning) => doc.text(`- ${warning}`));
  else doc.text('- Nessuna incongruenza evidente.');
  doc.moveDown();

  doc.fontSize(15).text('Fonti da verificare');
  doc.fontSize(10).text('- Studio immatricolazione 2026/2027');
  doc.text('- Universitaly studenti stranieri');
  doc.text('- Università scelta');
  doc.text('- Rappresentanza italiana competente');

  doc.end();
});

app.get('/api/history', requireAuth, (req, res) => {
  const chat = getOrCreateChat(req.user.id, req.query.chat_id || req.query.chatId);
  const messages = db.prepare(`
    SELECT id, chat_id AS chatId, role, content, created_at AS createdAt
    FROM messages
    WHERE user_id = ? AND chat_id = ?
    ORDER BY id ASC
    LIMIT 200
  `).all(req.user.id, chat.id);
  res.json({ user: req.user, chat, chats: getUserChats(req.user.id), messages, plan: buildPersonalPlan(req.user), expiresAt: req.user.sessionExpiresAt, saved: true, dbPath: DB_PATH });
});

app.delete('/api/chat', requireAuth, (req, res) => {
  const chat = getOrCreateChat(req.user.id, req.query.chat_id || req.body.chat_id);
  db.prepare('DELETE FROM messages WHERE user_id = ? AND chat_id = ?').run(req.user.id, chat.id);
  db.prepare('UPDATE chats SET title = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?').run('Nuova chat', chat.id, req.user.id);
  res.json({ message: 'Chat cleared.', chat_id: chat.id, chats: getUserChats(req.user.id), expiresAt: req.user.sessionExpiresAt });
});

app.post('/api/feedback', requireAuth, (req, res) => {
  const messageId = req.body.message_id ? Number(req.body.message_id) : null;
  const chatId = req.body.chat_id ? Number(req.body.chat_id) : null;
  const feedback = clean(req.body.feedback);

  if (!['like', 'dislike'].includes(feedback)) {
    return res.status(400).json({ message: 'Invalid feedback.' });
  }

  const message = messageId
    ? db.prepare('SELECT id, chat_id AS chatId, content FROM messages WHERE id = ? AND user_id = ?').get(messageId, req.user.id)
    : null;

  db.prepare(`
    INSERT INTO message_feedback (user_id, message_id, chat_id, feedback, content)
    VALUES (?, ?, ?, ?, ?)
  `).run(
    req.user.id,
    message?.id || null,
    message?.chatId || chatId || null,
    feedback,
    message?.content || req.body.content || null
  );

  res.json({ message: 'Feedback saved.', expiresAt: req.user.sessionExpiresAt });
});

app.post('/api/chat', requireAuth, async (req, res) => {
  const message = clean(req.body.message);
  if (!message) return res.status(400).json({ message: 'Message cannot be empty.' });

  const detectedProfileUpdate = detectProfileUpdates(message, req.user);

  const chat = getOrCreateChat(req.user.id, req.body.chat_id || req.body.chatId);
  const pendingProfileUpdate = detectedProfileUpdate.applied.length
    ? createPendingProfileUpdate(req.user.id, chat.id, detectedProfileUpdate)
    : null;
  const freshUser = req.user;
  const profileUpdated = false;

  const existingCount = db.prepare('SELECT COUNT(*) AS total FROM messages WHERE user_id = ? AND chat_id = ?').get(req.user.id, chat.id).total;

  const userResult = db.prepare('INSERT INTO messages (user_id, chat_id, role, content) VALUES (?, ?, ?, ?)').run(req.user.id, chat.id, 'user', message);

  if (existingCount === 0 || chat.title === 'Nuova chat') {
    db.prepare('UPDATE chats SET title = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?').run(shortTitle(message), chat.id, req.user.id);
  } else {
    db.prepare('UPDATE chats SET updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?').run(chat.id, req.user.id);
  }

  try {
    const history = db.prepare(`
      SELECT role, content FROM messages
      WHERE user_id = ? AND chat_id = ?
      ORDER BY id DESC
      LIMIT 10
    `).all(req.user.id, chat.id).reverse().filter((item) => item.content !== message || item.role !== 'user');

    const replyFromMistral = await askMistral({ message, profile: freshUser, history });
    const profileNote = pendingProfileUpdate
      ? `Ho rilevato una possibile modifica del tuo profilo, ma non l'ho ancora salvata. Conferma sotto la risposta se è corretta.

Modifiche proposte:
${pendingProfileUpdate.applied.map((item) => `- ${item}`).join('\n')}

`
      : '';
    const reply = `${profileNote}${replyFromMistral}`;
    const assistantResult = db.prepare('INSERT INTO messages (user_id, chat_id, role, content) VALUES (?, ?, ?, ?)').run(req.user.id, chat.id, 'assistant', reply);
    db.prepare('UPDATE chats SET updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?').run(chat.id, req.user.id);

    res.json({
      reply,
      provider: 'mistral',
      provider_label: 'Mistral API',
      personalized: true,
      profile_used: true,
      profile_updated: profileUpdated,
      profile_updates: detectedProfileUpdate.applied,
      pending_profile_update: pendingProfileUpdate,
      user: freshUser,
      plan: buildPersonalPlan(freshUser),
      chat_id: chat.id,
      user_message_id: userResult.lastInsertRowid,
      message_id: assistantResult.lastInsertRowid,
      chats: getUserChats(req.user.id),
      expiresAt: req.user.sessionExpiresAt
    });
  } catch (error) {
    console.error('Mistral chat error:', error);
    const reply = error.message || 'Server error while contacting Mistral.';
    const assistantResult = db.prepare('INSERT INTO messages (user_id, chat_id, role, content) VALUES (?, ?, ?, ?)').run(req.user.id, chat.id, 'assistant', reply);
    db.prepare('UPDATE chats SET updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?').run(chat.id, req.user.id);
    res.status(502).json({
      reply,
      provider: 'mistral',
      provider_label: 'Mistral API',
      personalized: true,
      profile_used: true,
      profile_updated: profileUpdated,
      profile_updates: detectedProfileUpdate.applied,
      pending_profile_update: pendingProfileUpdate,
      user: freshUser,
      plan: buildPersonalPlan(freshUser),
      chat_id: chat.id,
      message_id: assistantResult.lastInsertRowid,
      chats: getUserChats(req.user.id),
      expiresAt: req.user.sessionExpiresAt
    });
  }
});

app.listen(PORT, () => console.log(`${APP_NAME} running on http://localhost:${PORT} with Mistral only`));
