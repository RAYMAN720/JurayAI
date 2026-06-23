const PROFILE_COLUMNS = [
  'age', 'country', 'city', 'nationality', 'education_level', 'current_diploma',
  'target_level', 'field_interest', 'preferred_city', 'start_year', 'italian_level',
  'english_level', 'procedure_status', 'documents_ready', 'profile_notes', 'preferred_language'
];

const DOCUMENT_PATTERNS = [
  { label: 'Passaporto', patterns: ['passaporto', 'passport'] },
  { label: 'Preiscrizione Universitaly', patterns: ['universitaly', 'preiscrizione', 'pre-iscrizione'] },
  { label: 'Assicurazione sanitaria', patterns: ['assicurazione sanitaria', 'polizza sanitaria', 'assicurazione'] },
  { label: 'Dichiarazione di valore', patterns: ['dichiarazione di valore'] },
  { label: 'Certificato CIMEA', patterns: ['cimea'] },
  { label: 'Certificato lingua B2', patterns: ['b2', 'certificato lingua'] },
  { label: 'Fototessera ICAO', patterns: ['fototessera', 'foto tessera', 'icao'] },
  { label: 'Formulario visto D', patterns: ['formulario', 'visto d', 'domanda visto'] },
  { label: 'Garanzie economiche bancarie', patterns: ['estratto conto', 'copertura bancaria', 'garanzia economica', 'mezzi economici'] },
  { label: 'Prova di alloggio', patterns: ['alloggio', 'prenotazione alberghiera', 'residenza', 'affitto'] },
  { label: 'Lettera di presa in carico', patterns: ['presa in carico', 'garante', 'sponsor'] },
  { label: 'Borsa di studio', patterns: ['borsa di studio', 'scholarship'] },
  { label: 'Prenotazione viaggio', patterns: ['prenotazione viaggio', 'biglietto', 'volo'] },
  { label: 'Carta d’identità nazionale', patterns: ['carta identità', 'carta d’identità', 'cni', 'id card'] },
  { label: 'Traduzione e legalizzazione documenti', patterns: ['traduzione', 'legalizzazione', 'legalizzato'] }
];

function clean(value) {
  return String(value || '').trim();
}

function normalize(value) {
  return clean(value)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[’']/g, ' ')
    .replace(/\s+/g, ' ');
}

function hasNegationNear(text, pattern) {
  const index = text.indexOf(pattern);
  if (index < 0) return false;
  const before = text.slice(Math.max(0, index - 18), index);
  return /\b(non|senza|manca|mi manca|non ho)\b/.test(before);
}

function addUniqueDocuments(existing, additions) {
  const parts = clean(existing)
    .split(/[,;\n]/)
    .map((item) => item.trim())
    .filter(Boolean);
  const seen = new Set(parts.map((item) => normalize(item)));
  additions.forEach((item) => {
    const key = normalize(item);
    if (key && !seen.has(key)) {
      seen.add(key);
      parts.push(item);
    }
  });
  return parts.join(', ');
}

function detectLevel(text, language) {
  const pattern = language === 'italian'
    ? /(?:italiano|lingua italiana|italiana)[^a-z0-9]*(a1|a2|b1|b2|c1|c2)\b/i
    : /(?:inglese|english|lingua inglese)[^a-z0-9]*(a1|a2|b1|b2|c1|c2)\b/i;
  const match = text.match(pattern) || text.match(new RegExp(`\\b(a1|a2|b1|b2|c1|c2)\\b.*${language === 'italian' ? 'italiano|italiana' : 'inglese|english'}`, 'i'));
  return match ? match[1].toUpperCase() : null;
}

function detectProfileUpdates(message, profile = {}) {
  const original = clean(message);
  const text = normalize(original);
  const updates = {};
  const applied = [];

  const ageMatch = text.match(/(?:ho|eta|età|anni)\D{0,12}(\d{2})\s*(?:anni)?/);
  if (ageMatch) {
    const age = Number(ageMatch[1]);
    if (Number.isInteger(age) && age >= 14 && age <= 80) {
      updates.age = age;
      applied.push(`età: ${age}`);
    }
  }

  const italian = detectLevel(original, 'italian');
  if (italian) {
    updates.italian_level = italian;
    applied.push(`livello di italiano: ${italian}`);
  }
  const english = detectLevel(original, 'english');
  if (english) {
    updates.english_level = english;
    applied.push(`livello di inglese: ${english}`);
  }

  const startYear = text.match(/\b(2026|2027|2028|2029|2030)\b/);
  if (startYear && /(partenza|iscrizione|immatricolazione|iniziare|inizio|anno)/.test(text)) {
    updates.start_year = startYear[1];
    applied.push(`anno previsto: ${startYear[1]}`);
  }

  if (/(voglio|vorrei|obiettivo|fare|iscrivermi|studiare)/.test(text)) {
    const desiredContext = text.match(/(?:voglio|vorrei|obiettivo|fare|iscrivermi|studiare)[^.?!;]{0,60}/)?.[0] || text;
    if (/\b(dottorato|phd)\b/.test(desiredContext)) {
      updates.target_level = 'Dottorato';
      applied.push('livello desiderato: Dottorato');
    } else if (/\b(laurea magistrale|magistrale|master degree)\b/.test(desiredContext)) {
      updates.target_level = 'Laurea magistrale';
      applied.push('livello desiderato: Laurea magistrale');
    } else if (/\b(master)\b/.test(desiredContext)) {
      updates.target_level = 'Master';
      applied.push('livello desiderato: Master');
    } else if (/\b(laurea triennale|triennale|bachelor)\b/.test(desiredContext)) {
      updates.target_level = 'Laurea triennale';
      applied.push('livello desiderato: Laurea triennale');
    }
  }

  if (/\b(ho|possiedo|ottenuto|conseguito)\b[^.?!;]{0,25}\b(baccalaureat|baccalauréat|bac)\b/.test(text) || /livello di istruzione[^.?!;]{0,25}\b(baccalaureat|baccalauréat|bac)\b/.test(text)) {
    updates.education_level = 'Baccalauréat';
    updates.current_diploma = updates.current_diploma || 'Baccalauréat';
    applied.push('istruzione attuale: Baccalauréat');
  } else if (/\b(ho|possiedo)\b[^.?!;]{0,12}\b(laurea triennale|licence|bachelor)\b/.test(text) || /\b(ottenuto|conseguito)\b[^.?!;]{0,18}\b(laurea triennale|licence|bachelor)\b/.test(text)) {
    updates.education_level = 'Laurea triennale';
    updates.current_diploma = updates.current_diploma || 'Laurea triennale';
    applied.push('istruzione attuale: Laurea triennale');
  } else if (/\b(ho|possiedo)\b[^.?!;]{0,12}\b(laurea magistrale|master 2|master degree)\b/.test(text) || /\b(ottenuto|conseguito)\b[^.?!;]{0,18}\b(laurea magistrale|master 2|master degree)\b/.test(text)) {
    updates.education_level = 'Laurea magistrale';
    updates.current_diploma = updates.current_diploma || 'Laurea magistrale';
    applied.push('istruzione attuale: Laurea magistrale');
  }

  const fields = [
    'informatica', 'computer science', 'ingegneria', 'economia', 'medicina', 'infermieristica',
    'giurisprudenza', 'management', 'data science', 'intelligenza artificiale', 'matematica'
  ];
  const foundField = fields.find((field) => text.includes(field));
  if (foundField && /(studiare|fare|corso|area|interesse|interessato|voglio|vorrei)/.test(text)) {
    updates.field_interest = foundField.replace(/\b\w/g, (char) => char.toUpperCase());
    applied.push(`area di studio: ${updates.field_interest}`);
  }

  const cities = ['torino', 'milano', 'roma', 'bologna', 'padova', 'firenze', 'pavia', 'pisa', 'vercelli', 'genova', 'napoli', 'parma'];
  const foundCity = cities.find((city) => new RegExp(`\\b${city}\\b`).test(text));
  if (foundCity && /(citta|città|preferita|andare|studiare|universita|università|vivo|sono a)/.test(text)) {
    updates.preferred_city = foundCity.charAt(0).toUpperCase() + foundCity.slice(1);
    applied.push(`città preferita: ${updates.preferred_city}`);
  }

  if (/sto cercando informazioni|cerco informazioni|inizio da zero/.test(text)) {
    updates.procedure_status = 'Sto cercando informazioni';
    applied.push('stato procedura: Sto cercando informazioni');
  } else if (/ho scelto (il corso|l universita|l'universita|universita|università)/.test(text)) {
    updates.procedure_status = 'Ho scelto il corso/università';
    applied.push('stato procedura: Ho scelto il corso/università');
  } else if (/preparando i documenti|sto preparando documenti|documenti/.test(text) && /(sto|preparando|fase)/.test(text)) {
    updates.procedure_status = 'Sto preparando i documenti';
    applied.push('stato procedura: Sto preparando i documenti');
  } else if (/visto/.test(text) && /(richiedendo|preparando|domanda|appuntamento|fase)/.test(text)) {
    updates.procedure_status = 'Sto preparando il visto';
    applied.push('stato procedura: Sto preparando il visto');
  }

  const documentAdditions = [];
  const positiveDocumentContext = /(ho|possiedo|ottenuto|pronto|pronta|disponibile|disponibili|gia|già|caricato|fatto|completato)/.test(text);
  if (positiveDocumentContext) {
    for (const doc of DOCUMENT_PATTERNS) {
      const found = doc.patterns.some((pattern) => text.includes(normalize(pattern)) && !hasNegationNear(text, normalize(pattern)));
      if (found) documentAdditions.push(doc.label);
    }
  }

  if (documentAdditions.length) {
    updates.documents_ready = addUniqueDocuments(profile.documents_ready, documentAdditions);
    applied.push(`documenti aggiornati: ${documentAdditions.join(', ')}`);
  }

  return { updates, applied };
}

function applyProfileUpdates(db, userId, updates = {}, userSelectSql) {
  const entries = Object.entries(updates).filter(([key]) => PROFILE_COLUMNS.includes(key));
  if (!entries.length) return null;
  const setSql = entries.map(([key]) => `${key} = ?`).join(', ');
  const values = entries.map(([, value]) => value);
  db.prepare(`UPDATE users SET ${setSql} WHERE id = ?`).run(...values, userId);
  return db.prepare(`SELECT ${userSelectSql()} FROM users WHERE id = ?`).get(userId);
}

module.exports = {
  detectProfileUpdates,
  applyProfileUpdates,
  addUniqueDocuments,
  DOCUMENT_PATTERNS
};
