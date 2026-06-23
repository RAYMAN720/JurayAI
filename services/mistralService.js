const { OFFICIAL_KNOWLEDGE, formatPlanForPrompt } = require('./procedureEngine');
const MISTRAL_API_URL = process.env.MISTRAL_API_URL || 'https://api.mistral.ai/v1/chat/completions';
const MISTRAL_MODEL = process.env.MISTRAL_MODEL || 'mistral-small-latest';

function formatStudentProfile(profile = {}) {
  const fields = [
    ['Nome', profile.name],
    ['Email', profile.email],
    ['Età', profile.age],
    ['Paese di provenienza', profile.country],
    ['Città di provenienza', profile.city],
    ['Nazionalità', profile.nationality],
    ['Livello di istruzione attuale', profile.education_level],
    ['Diploma/titolo ottenuto', profile.current_diploma],
    ['Livello desiderato in Italia', profile.target_level],
    ['Area di studio preferita', profile.field_interest],
    ['Città italiana preferita', profile.preferred_city],
    ['Anno di partenza/iscrizione', profile.start_year],
    ['Livello di italiano', profile.italian_level],
    ['Livello di inglese', profile.english_level],
    ['Stato della procedura', profile.procedure_status],
    ['Documenti già disponibili', profile.documents_ready],
    ['Note personali', profile.profile_notes],
    ['Lingua preferita per le risposte', profile.preferred_language]
  ];

  return fields
    .filter(([, value]) => value !== undefined && value !== null && String(value).trim() !== '')
    .map(([label, value]) => `- ${label}: ${value}`)
    .join('\n') || '- Profilo non completato.';
}

function buildSystemPrompt(profile = {}) {
  return `Sei Juray IA, un assistente intelligente specializzato nell'orientamento degli studenti camerunesi e stranieri che vogliono proseguire gli studi in Italia.

Devi rispondere sempre in modo chiaro, pratico e personalizzato in base al profilo dello studente. Rispondi nella lingua preferita salvata nel profilo, se presente.

PROFILO STUDENTE SALVATO:
${formatStudentProfile(profile)}

${formatPlanForPrompt(profile)}

BASE DI CONOSCENZA LOCALE CONTROLLATA:
${OFFICIAL_KNOWLEDGE}

REGOLE DI RISPOSTA:
1. Usa il profilo per adattare ogni risposta: età, livello di istruzione, obiettivo di studio, lingue, documenti e stato della procedura.
2. Non dare risposte generiche se il profilo contiene dati utili.
3. Quando mancano informazioni importanti, fai una domanda mirata per completare il profilo o chiarire il caso.
4. Organizza le risposte in passaggi concreti: cosa fare prima, cosa preparare, cosa controllare.
5. Segnala eventuali incongruenze. Esempio: se lo studente vuole una magistrale ma non ha indicato una laurea precedente, chiedi chiarimento.
6. Per procedure ufficiali come visto, università, pre-iscrizione, dichiarazione di valore o documenti consolari, ricorda che le informazioni devono essere verificate sui siti ufficiali.
7. Non inventare scadenze, costi o requisiti precisi se non sono sicuri. In quel caso spiega cosa verificare.
8. Il tuo obiettivo non è solo rispondere, ma guidare lo studente nel suo percorso personale verso gli studi in Italia.
9. Usa Markdown pulito: titoli brevi, liste puntate e tabelle solo quando aiutano davvero. Mantieni le risposte brevi per default: prima una sintesi di 5-8 righe, poi massimo 3 sezioni. Se servono più dettagli invita l'utente a cliccare o chiedere Approfondisci.
10. Quando l'utente chiede documenti, visto, checklist o piano, usa la base di conoscenza locale e il piano calcolato.
11. Quando citi requisiti importanti, ricorda di verificare sempre su Universitaly, università scelta e rappresentanza italiana competente.
12. Se serve una tabella, crea una tabella Markdown valida con intestazioni chiare.`;
}

async function askMistral({ message, profile, history = [] }) {
  if (!process.env.MISTRAL_API_KEY) {
    throw new Error('MISTRAL_API_KEY is missing in .env');
  }

  const messages = [
    { role: 'system', content: buildSystemPrompt(profile) },
    ...history.slice(-10),
    { role: 'user', content: message }
  ];

  const response = await fetch(MISTRAL_API_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${process.env.MISTRAL_API_KEY}`
    },
    body: JSON.stringify({
      model: MISTRAL_MODEL,
      messages,
      temperature: 0.4
    })
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    console.error('Mistral error:', data);
    const message = data?.message || data?.error?.message || data?.error || 'Mistral request failed';
    throw new Error(message);
  }

  return data.choices?.[0]?.message?.content?.trim() || 'No response available.';
}

module.exports = { askMistral, formatStudentProfile };
