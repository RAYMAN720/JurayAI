const OFFICIAL_KNOWLEDGE = `
Base informativa locale: Studio immatricolazione 2026/2027.
- La domanda di visto per immatricolazione universitaria richiede una preiscrizione regolare su Universitaly.
- Occorre leggere la circolare procedure 2026/2027 su Universitaly studenti stranieri.
- Documenti indicati: formulario visto nazionale D compilato e firmato; fototessera recente conforme ICAO; passaporto con validità residua di almeno 3 mesi dalla scadenza del visto e copie pagine; carta d'identità nazionale o permesso di soggiorno se altra nazionalità; copertura bancaria 783,06 euro mensili per 13 mesi, pari a 10.179,85 euro; prove economico-finanziarie personali/genitori/garante; prova di alloggio o prenotazione alberghiera iniziale; lettera di presa in carico se non si hanno mezzi propri; dichiarazione di valore o certificato CIMEA; certificato lingua italiana B2 o certificato lingua del corso se in inglese; certificato preiscrizione Universitaly; documenti della borsa di studio se vincitore; assicurazione sanitaria adeguata per cure e ricoveri; prenotazione di viaggio.
- Le garanzie economiche devono passare da banche inserite nei circuiti finanziari internazionali; micro-finanze/tontines non sono accettate.
- Documenti camerunesi: devono essere legalizzati dalle Autorità del Camerun e dall'Ambasciata d'Italia a Yaoundé quando pertinenti.
- La documentazione completa non garantisce automaticamente il rilascio del visto; il servizio visti può chiedere documenti aggiuntivi e verificare autenticità.
`;

const REQUIRED_DOCUMENTS = [
  { key: 'universitaly', label: 'Preiscrizione Universitaly', phase: 'Iscrizione', priority: 'Alta' },
  { key: 'passport', label: 'Passaporto valido', phase: 'Documenti personali', priority: 'Alta' },
  { key: 'id_card', label: 'Carta d’identità nazionale / permesso se altra nazionalità', phase: 'Documenti personali', priority: 'Media' },
  { key: 'photo', label: 'Fototessera recente conforme ICAO', phase: 'Visto', priority: 'Media' },
  { key: 'visa_form', label: 'Formulario visto nazionale D compilato e firmato', phase: 'Visto', priority: 'Alta' },
  { key: 'financial_proof', label: 'Garanzie economiche tramite circuito bancario internazionale', phase: 'Visto', priority: 'Alta' },
  { key: 'accommodation', label: 'Prova di alloggio o prenotazione iniziale', phase: 'Partenza', priority: 'Alta' },
  { key: 'sponsor_letter', label: 'Lettera di presa in carico se necessaria', phase: 'Visto', priority: 'Media' },
  { key: 'dov_cimea', label: 'Dichiarazione di valore o certificato CIMEA', phase: 'Titolo di studio', priority: 'Alta' },
  { key: 'language_certificate', label: 'Certificato lingua B2 italiano o lingua del corso', phase: 'Requisiti accademici', priority: 'Alta' },
  { key: 'scholarship', label: 'Documenti borsa di studio se vincitore', phase: 'Finanze', priority: 'Media' },
  { key: 'health_insurance', label: 'Assicurazione sanitaria per cure e ricoveri', phase: 'Visto / soggiorno', priority: 'Alta' },
  { key: 'travel_booking', label: 'Prenotazione di viaggio', phase: 'Partenza', priority: 'Bassa' }
];

function lowerProfileText(profile = {}) {
  return Object.values(profile).filter(Boolean).join(' ').toLowerCase();
}

function hasDocument(profile = {}, aliases = []) {
  const text = lowerProfileText({ documents_ready: profile.documents_ready || '' });
  return aliases.some((alias) => text.includes(alias.toLowerCase()));
}

function generateChecklist(profile = {}) {
  const education = String(profile.education_level || '').toLowerCase();
  const target = String(profile.target_level || '').toLowerCase();
  const status = String(profile.procedure_status || '').toLowerCase();

  const aliases = {
    universitaly: ['universitaly', 'preiscrizione', 'pre-iscrizione'],
    passport: ['passaporto', 'passport'],
    id_card: ['carta identità', 'carta d’identità', 'id card', 'permesso'],
    photo: ['fototessera', 'foto'],
    visa_form: ['formulario', 'visto d', 'domanda visto'],
    financial_proof: ['banca', 'estratto conto', 'copertura bancaria', 'garanzia economica', 'mezzi economici'],
    accommodation: ['alloggio', 'prenotazione alberghiera', 'residenza', 'affitto'],
    sponsor_letter: ['presa in carico', 'garante', 'sponsor'],
    dov_cimea: ['dichiarazione di valore', 'cimea'],
    language_certificate: ['b2', 'certificato lingua', 'ielts', 'toefl', 'celi'],
    scholarship: ['borsa', 'scholarship'],
    health_insurance: ['assicurazione', 'polizza sanitaria'],
    travel_booking: ['biglietto', 'prenotazione viaggio', 'volo']
  };

  const items = REQUIRED_DOCUMENTS.map((doc) => {
    let done = hasDocument(profile, aliases[doc.key] || [doc.label]);
    if (doc.key === 'universitaly' && /domanda|preparando|visto|ottenuto/.test(status)) done = true;
    if (doc.key === 'visa_form' && /visto|ottenuto/.test(status)) done = true;
    return { ...doc, done, status: done ? 'Completato' : 'Da fare' };
  });

  const strategicSteps = [
    { key: 'choose_course', label: 'Scegliere corso e università compatibili', phase: 'Orientamento', priority: 'Alta', done: /scelt|domanda|document|visto|ottenuto/.test(status) },
    { key: 'check_requirements', label: 'Verificare requisiti di ammissione e lingua', phase: 'Orientamento', priority: 'Alta', done: hasDocument(profile, ['certificato lingua', 'b2']) || /domanda|document|visto|ottenuto/.test(status) },
    { key: 'legalization', label: 'Preparare traduzione/legalizzazione del titolo', phase: 'Titolo di studio', priority: 'Alta', done: hasDocument(profile, ['legalizzazione', 'traduzione', 'dichiarazione di valore', 'cimea']) }
  ];

  return [...strategicSteps.map((step) => ({ ...step, status: step.done ? 'Completato' : 'Da fare' })), ...items];
}

function detectInconsistencies(profile = {}) {
  const warnings = [];
  const education = String(profile.education_level || '').toLowerCase();
  const target = String(profile.target_level || '').toLowerCase();
  const italian = String(profile.italian_level || '').toLowerCase();
  const english = String(profile.english_level || '').toLowerCase();
  const documents = String(profile.documents_ready || '').toLowerCase();

  if (target.includes('magistrale') && !/(laurea|licence|bachelor|triennale)/.test(education + ' ' + documents)) {
    warnings.push('Hai indicato un obiettivo di laurea magistrale, ma dal profilo non risulta chiaramente una laurea precedente. Serve verificare il titolo di accesso.');
  }
  if (target.includes('dottorato') && !/(magistrale|master|laurea magistrale)/.test(education + ' ' + documents)) {
    warnings.push('Per il dottorato normalmente serve un titolo di secondo ciclo: dal profilo non risulta ancora chiaro.');
  }
  if (!italian || ['nessuno', 'a1', 'a2', 'b1'].includes(italian)) {
    warnings.push('Il documento di studio immatricolazione richiede un certificato di italiano B2, oppure certificato della lingua del corso se il corso è in inglese.');
  }
  if (!documents.includes('passaporto')) {
    warnings.push('Nel profilo non risulta il passaporto: è un documento prioritario per la procedura di visto.');
  }
  if (!documents.includes('universitaly') && !documents.includes('preiscrizione')) {
    warnings.push('Non risulta ancora la preiscrizione Universitaly, necessaria prima della domanda di visto per immatricolazione universitaria.');
  }
  if (!documents.includes('assicurazione') && String(profile.procedure_status || '').toLowerCase().includes('visto')) {
    warnings.push('Se stai preparando il visto, devi prevedere anche una copertura assicurativa sanitaria adeguata.');
  }
  return warnings;
}

function getNextStep(profile = {}, checklist = generateChecklist(profile)) {
  const firstHigh = checklist.find((item) => !item.done && item.priority === 'Alta');
  const firstAny = checklist.find((item) => !item.done);
  return firstHigh || firstAny || { label: 'Procedura principale completata: verifica finale con università e autorità competenti.', priority: 'Bassa', phase: 'Verifica finale' };
}

function buildPersonalPlan(profile = {}) {
  const checklist = generateChecklist(profile);
  const warnings = detectInconsistencies(profile);
  const nextStep = getNextStep(profile, checklist);
  const completed = checklist.filter((item) => item.done).length;
  const progress = Math.round((completed / checklist.length) * 100);

  return {
    progress,
    completed,
    total: checklist.length,
    nextStep,
    warnings,
    checklist,
    phases: [
      '1. Definire corso e università',
      '2. Verificare requisiti accademici e linguistici',
      '3. Preparare titolo di studio, traduzioni, legalizzazioni, CIMEA/Dichiarazione di valore',
      '4. Effettuare preiscrizione Universitaly',
      '5. Preparare domanda di visto studio e garanzie economiche',
      '6. Organizzare assicurazione, alloggio e viaggio',
      '7. Arrivo in Italia e pratiche di soggiorno'
    ]
  };
}

function formatPlanForPrompt(profile = {}) {
  const plan = buildPersonalPlan(profile);
  const missing = plan.checklist.filter((item) => !item.done).slice(0, 8).map((item) => `- ${item.label} (${item.priority})`).join('\n');
  const warnings = plan.warnings.map((warning) => `- ${warning}`).join('\n') || '- Nessuna incongruenza evidente.';
  return `
STATO PROCEDURA CALCOLATO:
- Progresso stimato: ${plan.progress}% (${plan.completed}/${plan.total} elementi)
- Prossimo passo: ${plan.nextStep.label}
- Fase: ${plan.nextStep.phase}

DOCUMENTI/PASSAGGI MANCANTI PIÙ IMPORTANTI:
${missing || '- Nessun elemento mancante rilevato.'}

INCONGRUENZE O ATTENZIONI:
${warnings}
`;
}

module.exports = {
  OFFICIAL_KNOWLEDGE,
  REQUIRED_DOCUMENTS,
  generateChecklist,
  detectInconsistencies,
  getNextStep,
  buildPersonalPlan,
  formatPlanForPrompt
};
