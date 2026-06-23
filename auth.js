const SESSION_DURATION_MS = 20 * 60 * 1000;

const session = {
  save(payload) {
    const expiresAt = payload.expiresAt || new Date(Date.now() + SESSION_DURATION_MS).toISOString();
    localStorage.setItem('juray_session', JSON.stringify({ ...payload, expiresAt }));
  },
  get() {
    try {
      const data = JSON.parse(localStorage.getItem('juray_session'));
      if (!data) return null;
      if (data.expiresAt && new Date(data.expiresAt).getTime() <= Date.now()) {
        this.clear();
        return null;
      }
      return data;
    } catch {
      return null;
    }
  },
  clear() {
    localStorage.removeItem('juray_session');
    localStorage.removeItem('juray_current_chat_id');
  },
  token() { return this.get()?.token || ''; }
};

async function apiFetch(url, options = {}) {
  const headers = new Headers(options.headers || {});
  headers.set('Content-Type', 'application/json');
  const token = session.token();
  if (token) headers.set('Authorization', `Bearer ${token}`);

  const response = await fetch(url, { ...options, headers });
  const data = await response.json().catch(() => ({}));

  if (response.status === 401) {
    session.clear();
    if (!window.location.pathname.endsWith('/login.html')) window.location.replace('login.html');
    throw new Error(data.message || 'Sessione scaduta. Effettua di nuovo il login.');
  }

  if (data.expiresAt) {
    const current = session.get();
    if (current?.token) session.save({ ...current, expiresAt: data.expiresAt });
  }

  if (!response.ok) throw new Error(data.message || data.reply || 'Request failed');
  return data;
}

function bindPasswordToggle(buttonId, inputId) {
  const button = document.getElementById(buttonId);
  const input = document.getElementById(inputId);
  if (!button || !input) return;
  button.addEventListener('click', () => {
    const hidden = input.type === 'password';
    input.type = hidden ? 'text' : 'password';
    button.textContent = hidden ? 'Nascondi' : 'Mostra';
    button.setAttribute('aria-label', hidden ? 'Hide password' : 'Show password');
  });
}

function setStatus(id, message = '', type = '') {
  const box = document.getElementById(id);
  if (!box) return;
  box.textContent = message;
  box.className = type ? `status ${type}` : 'status';
}

function escapeHtml(value) {
  return String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function providerName(provider) {
  return provider === 'mistral' ? 'Mistral API' : (provider || 'Mistral API');
}

function playSendSound() {
  try {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return;
    const context = new AudioContext();
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = 'sine';
    oscillator.frequency.setValueAtTime(660, context.currentTime);
    oscillator.frequency.exponentialRampToValueAtTime(880, context.currentTime + 0.08);
    gain.gain.setValueAtTime(0.0001, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.08, context.currentTime + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + 0.12);
    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.start();
    oscillator.stop(context.currentTime + 0.13);
    setTimeout(() => context.close(), 180);
  } catch {}
}

function setUser(user) {
  document.querySelectorAll('[data-user-name]').forEach((node) => node.textContent = user.name);
  document.querySelectorAll('[data-user-email]').forEach((node) => node.textContent = user.email);
}

async function requireCurrentUser() {
  const current = session.get();
  if (!current?.token) {
    window.location.replace('login.html');
    return null;
  }
  try {
    const data = await apiFetch('/api/me');
    session.save({ token: current.token, user: data.user, expiresAt: data.expiresAt || current.expiresAt });
    return data;
  } catch {
    session.clear();
    window.location.replace('login.html');
    return null;
  }
}


async function redirectAuthenticatedVisitor() {
  const publicPages = ['/', '/index.html', '/login.html', '/signup.html', '/docs.html'];
  const path = window.location.pathname;
  const isPublicPage = publicPages.some((page) => path === page || path.endsWith(page));

  if (!isPublicPage) return false;

  const current = session.get();
  if (!current?.token) return false;

  try {
    const data = await apiFetch('/api/me');
    session.save({ token: current.token, user: data.user, expiresAt: data.expiresAt || current.expiresAt });
    window.location.replace('chat.html');
    return true;
  } catch {
    session.clear();
    return false;
  }
}

async function logout() {
  try { await apiFetch('/api/logout', { method: 'POST' }); } catch {}
  session.clear();
  window.location.replace('login.html');
}

window.addEventListener('DOMContentLoaded', async () => {
  if (await redirectAuthenticatedVisitor()) return;

  bindPasswordToggle('togglePassword', 'password');
  bindPasswordToggle('toggleConfirmPassword', 'confirmPassword');

  const logoutButton = document.getElementById('logoutBtn');
  if (logoutButton) logoutButton.addEventListener('click', logout);
  const mobileLogoutButton = document.getElementById('mobileLogoutBtn');
  if (mobileLogoutButton) mobileLogoutButton.addEventListener('click', logout);

  const loginForm = document.getElementById('loginForm');
  if (loginForm) {
    loginForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      const email = document.getElementById('email').value.trim();
      const password = document.getElementById('password').value;
      const submit = loginForm.querySelector('button[type="submit"]');
      setStatus('loginStatus');
      submit.disabled = true;
      submit.textContent = 'Accesso...';
      try {
        const data = await apiFetch('/api/login', { method: 'POST', body: JSON.stringify({ email, password }) });
        session.save({ token: data.token, user: data.user, expiresAt: data.expiresAt });
        window.location.replace('chat.html');
      } catch (error) {
        setStatus('loginStatus', error.message, 'error');
      } finally {
        submit.disabled = false;
        submit.textContent = 'Accedi';
      }
    });
  }

  const signupForm = document.getElementById('signupForm');
  if (signupForm) {
    signupForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      const name = document.getElementById('name').value.trim();
      const email = document.getElementById('email').value.trim();
      const password = document.getElementById('password').value;
      const confirm = document.getElementById('confirmPassword').value;
      const submit = signupForm.querySelector('button[type="submit"]');
      setStatus('signupStatus');
      if (password !== confirm) {
        setStatus('signupStatus', 'Le password non coincidono.', 'error');
        return;
      }
      submit.disabled = true;
      submit.textContent = 'Creazione...';
      try {
        const profileFields = [
          'age', 'country', 'city', 'nationality', 'education_level', 'current_diploma',
          'target_level', 'field_interest', 'preferred_city', 'start_year', 'italian_level',
          'english_level', 'procedure_status', 'documents_ready', 'profile_notes'
        ];
        const payload = { name, email, password };
        profileFields.forEach((field) => {
          const element = document.getElementById(field);
          if (element) payload[field] = element.value.trim();
        });
        const data = await apiFetch('/api/signup', { method: 'POST', body: JSON.stringify(payload) });
        session.save({ token: data.token, user: data.user, expiresAt: data.expiresAt });
        window.location.replace('chat.html');
      } catch (error) {
        setStatus('signupStatus', error.message, 'error');
      } finally {
        submit.disabled = false;
        submit.textContent = 'Crea account';
      }
    });
  }

  const welcomePage = document.querySelector('[data-page="welcome"]');
  if (welcomePage) {
    const data = await requireCurrentUser();
    if (!data) return;
    setUser(data.user);
    const count = document.getElementById('messageCount');
    if (count) count.textContent = String(data.messages.length);
  }

  const chatPage = document.querySelector('[data-page="chat"]');
  if (chatPage) {
    const data = await requireCurrentUser();
    if (!data) return;
    setUser(data.user);

    const list = document.getElementById('messages');
    const form = document.getElementById('chatForm');
    const input = document.getElementById('userInput');
    const button = form.querySelector('button');
    const badge = document.getElementById('providerBadge');
    const historyStatus = document.getElementById('historyStatus');
    const newChatBtn = document.getElementById('newChatBtn');
    const chatList = document.getElementById('chatList');
    const closeChatBtn = document.getElementById('closeChatBtn');
    const switchUserBtn = document.getElementById('switchUserBtn');
    const progressCircle = document.getElementById('progressCircle');
    const nextStepText = document.getElementById('nextStepText');
    const checklistBox = document.getElementById('checklistBox');
    const warningsBox = document.getElementById('warningsBox');
    const planBtn = document.getElementById('planBtn');
    const checkDocsBtn = document.getElementById('checkDocsBtn');
    const checkCoherenceBtn = document.getElementById('checkCoherenceBtn');
    const exportPlanBtn = document.getElementById('exportPlanBtn');
    const exportPdfBtn = document.getElementById('exportPdfBtn');
    const faqBtn = document.getElementById('faqBtn');
    const profileLogBtn = document.getElementById('profileLogBtn');
    const languageSelect = document.getElementById('languageSelect');

    let currentChatId = localStorage.getItem('juray_current_chat_id') || '';
    let currentPlan = null;

    const safeMarkdown = (text) => {
      if (window.marked) {
        marked.setOptions({ breaks: true, gfm: true });
        return marked.parse(String(text || ''));
      }
      return `<p>${escapeHtml(text)}</p>`;
    };

    const renderChatList = (chats = []) => {
      if (!chatList) return;
      chatList.innerHTML = '';

      if (!chats.length) {
        const empty = document.createElement('p');
        empty.className = 'sidebar-empty';
        empty.textContent = 'Nessuna chat recente';
        chatList.appendChild(empty);
        return;
      }

      chats.forEach((chat) => {
        const item = document.createElement('button');
        item.type = 'button';
        item.className = `sidebar-item chat-history-item ${String(chat.id) === String(currentChatId) ? 'active' : ''}`;
        item.dataset.chatId = chat.id;
        item.innerHTML = `
          <span class="chat-title">${escapeHtml(chat.title || 'Nuova chat')}</span>
          <span class="chat-meta">${chat.messageCount || 0} messaggi</span>`;
        item.addEventListener('click', async () => {
          currentChatId = String(chat.id);
          localStorage.setItem('juray_current_chat_id', currentChatId);
          await refreshHistory(currentChatId);
        });
        chatList.appendChild(item);
      });
    };

    const renderProgress = (plan) => {
      if (!plan) return;
      currentPlan = plan;
      if (progressCircle) progressCircle.textContent = `${plan.progress || 0}%`;
      if (nextStepText) {
        nextStepText.textContent = plan.nextStep
          ? `Prossimo passo: ${plan.nextStep.label}`
          : 'Prossimo passo non disponibile.';
      }
      if (checklistBox) {
        const items = (plan.checklist || []).slice(0, 18);
        checklistBox.innerHTML = items.map((item) => `
          <button class="checklist-row checklist-toggle ${item.done ? 'done' : ''}" type="button" data-label="${escapeHtml(item.label)}" ${item.done ? 'disabled' : ''}>
            <span>${item.done ? '✅' : '⬜'}</span>
            <div>
              <strong>${escapeHtml(item.label)}</strong>
              <small>${escapeHtml(item.phase || '')} · Priorità ${escapeHtml(item.priority || 'Media')}${item.done ? ' · Completato' : ' · Clicca per segnare completato'}</small>
            </div>
          </button>`).join('');

        checklistBox.querySelectorAll('.checklist-toggle:not(:disabled)').forEach((row) => {
          row.addEventListener('click', async () => {
            row.disabled = true;
            try {
              const result = await apiFetch('/api/checklist/item', {
                method: 'POST',
                body: JSON.stringify({ label: row.dataset.label, done: true })
              });
              if (result.user) {
                session.save({ ...session.get(), user: result.user, expiresAt: result.expiresAt });
                setUser(result.user);
              }
              renderProgress(result.plan);
              if (historyStatus) historyStatus.textContent = 'Checklist aggiornata e profilo sincronizzato.';
            } catch (error) {
              row.disabled = false;
              if (historyStatus) historyStatus.textContent = error.message;
            }
          });
        });
      }
      const current = session.get();
      if (languageSelect && current?.user?.preferred_language) {
        languageSelect.value = current.user.preferred_language;
      }
      if (warningsBox) {
        const warnings = plan.warnings || [];
        warningsBox.innerHTML = warnings.length
          ? `<strong>Attenzioni rilevate</strong>${warnings.map((warning) => `<p>⚠️ ${escapeHtml(warning)}</p>`).join('')}`
          : '<strong>Attenzioni rilevate</strong><p>✅ Nessuna incongruenza evidente nel profilo.</p>';
      }
    };

    const loadProgress = async () => {
      try {
        const data = await apiFetch('/api/progress');
        renderProgress(data.plan);
      } catch (error) {
        if (nextStepText) nextStepText.textContent = 'Impossibile caricare il percorso.';
      }
    };

    const sendQuickPrompt = (prompt) => {
      input.value = prompt;
      input.focus();
    };

    const downloadPersonalPlan = async () => {
      if (!exportPlanBtn) return;
      exportPlanBtn.disabled = true;
      const oldText = exportPlanBtn.textContent;
      exportPlanBtn.textContent = 'Preparazione...';
      try {
        const response = await fetch('/api/plan/export', {
          headers: { Authorization: `Bearer ${session.token()}` }
        });
        if (response.status === 401) {
          session.clear();
          window.location.replace('login.html');
          return;
        }
        if (!response.ok) throw new Error('Download non riuscito.');
        const blob = await response.blob();
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = 'juray-piano-personalizzato.md';
        document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(url);
        exportPlanBtn.textContent = 'Scaricato';
        setTimeout(() => { exportPlanBtn.textContent = oldText; }, 1400);
      } catch (error) {
        if (historyStatus) historyStatus.textContent = error.message;
        exportPlanBtn.textContent = oldText;
      } finally {
        exportPlanBtn.disabled = false;
      }
    };


    const downloadPersonalPlanPdf = async () => {
      if (!exportPdfBtn) return;
      exportPdfBtn.disabled = true;
      const oldText = exportPdfBtn.textContent;
      exportPdfBtn.textContent = 'PDF...';
      try {
        const response = await fetch('/api/plan/export-pdf', {
          headers: { Authorization: `Bearer ${session.token()}` }
        });
        if (response.status === 401) {
          session.clear();
          window.location.replace('login.html');
          return;
        }
        if (!response.ok) throw new Error('Download PDF non riuscito.');
        const blob = await response.blob();
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = 'juray-piano-personalizzato.pdf';
        document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(url);
        exportPdfBtn.textContent = 'PDF scaricato';
        setTimeout(() => { exportPdfBtn.textContent = oldText; }, 1400);
      } catch (error) {
        if (historyStatus) historyStatus.textContent = error.message;
        exportPdfBtn.textContent = oldText;
      } finally {
        exportPdfBtn.disabled = false;
      }
    };

    const showProfileLog = async () => {
      try {
        const data = await apiFetch('/api/profile/updates');
        const rows = (data.updates || []).map((item) => `| ${item.field} | ${item.oldValue || '-'} | ${item.newValue || '-'} | ${item.createdAt} |`).join('\n');
        const text = rows
          ? `### Registro modifiche profilo\n\n| Campo | Prima | Dopo | Data |\n|---|---|---|---|\n${rows}`
          : '### Registro modifiche profilo\n\nNon ci sono ancora modifiche registrate.';
        renderMessage(text, 'assistant', null, currentChatId);
      } catch (error) {
        renderMessage(error.message, 'assistant', null, currentChatId);
      }
    };

    const showFaq = () => {
      const questions = [
        'Quali documenti servono per il visto studio?',
        'Cos’è Universitaly e quando devo usarlo?',
        'Come funziona la Dichiarazione di Valore o CIMEA?',
        'Che livello di lingua serve per immatricolarsi?',
        'Controlla il mio profilo e dimmi cosa manca.',
        'Genera una timeline per arrivare all’immatricolazione.'
      ];
      const text = `### FAQ rapide\n\n${questions.map((question, index) => `${index + 1}. ${question}`).join('\n')}\n\nClicca uno dei pulsanti qui sotto oppure scrivi una domanda.`;
      renderMessage(text, 'assistant', null, currentChatId);
      const last = list.querySelector('.msg.assistant:last-of-type .msg-content');
      if (last) {
        const box = document.createElement('div');
        box.className = 'faq-chip-box';
        questions.forEach((question) => {
          const chip = document.createElement('button');
          chip.type = 'button';
          chip.className = 'faq-chip';
          chip.textContent = question;
          chip.addEventListener('click', () => sendQuickPrompt(question));
          box.appendChild(chip);
        });
        last.appendChild(box);
      }
    };

    const updatePreferredLanguage = async () => {
      if (!languageSelect) return;
      try {
        const result = await apiFetch('/api/profile', {
          method: 'PATCH',
          body: JSON.stringify({ preferred_language: languageSelect.value })
        });
        session.save({ ...session.get(), user: result.user, expiresAt: result.expiresAt });
        setUser(result.user);
        renderProgress(result.plan);
        if (historyStatus) historyStatus.textContent = `Lingua preferita aggiornata: ${languageSelect.value}.`;
      } catch (error) {
        if (historyStatus) historyStatus.textContent = error.message;
      }
    };

    const renderPendingProfileUpdate = (pending) => {
      if (!pending?.id || !pending.applied?.length) return;
      const card = document.createElement('aside');
      card.className = 'pending-update-card';
      card.innerHTML = `
        <strong>Conferma aggiornamento profilo</strong>
        <p>Ho rilevato queste modifiche. Le salvo solo se confermi:</p>
        <ul>${pending.applied.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul>
        <div class="pending-actions">
          <button type="button" class="confirm-update-btn">Conferma modifica</button>
          <button type="button" class="cancel-update-btn">Annulla</button>
        </div>
        <span class="pending-status"></span>`;
      const confirmBtn = card.querySelector('.confirm-update-btn');
      const cancelBtn = card.querySelector('.cancel-update-btn');
      const status = card.querySelector('.pending-status');

      confirmBtn.addEventListener('click', async () => {
        confirmBtn.disabled = true;
        cancelBtn.disabled = true;
        status.textContent = 'Aggiornamento in corso...';
        try {
          const result = await apiFetch(`/api/profile/update-proposals/${pending.id}/confirm`, { method: 'POST' });
          session.save({ ...session.get(), user: result.user, expiresAt: result.expiresAt });
          setUser(result.user);
          renderProgress(result.plan);
          status.textContent = 'Profilo aggiornato correttamente.';
          renderMessage(`✅ Profilo aggiornato: ${result.applied.join('; ')}`, 'assistant', null, currentChatId);
        } catch (error) {
          status.textContent = error.message;
          confirmBtn.disabled = false;
          cancelBtn.disabled = false;
        }
      });

      cancelBtn.addEventListener('click', async () => {
        confirmBtn.disabled = true;
        cancelBtn.disabled = true;
        status.textContent = 'Annullamento...';
        try {
          await apiFetch(`/api/profile/update-proposals/${pending.id}/cancel`, { method: 'POST' });
          status.textContent = 'Modifica annullata. Nessun dato è stato cambiato.';
        } catch (error) {
          status.textContent = error.message;
          confirmBtn.disabled = false;
          cancelBtn.disabled = false;
        }
      });

      list.appendChild(card);
      list.scrollTop = list.scrollHeight;
    };

    const sendFeedback = async ({ value, messageId, chatId, content, likeBtn, dislikeBtn, status }) => {
      likeBtn.disabled = true;
      dislikeBtn.disabled = true;
      likeBtn.classList.toggle('selected', value === 'like');
      dislikeBtn.classList.toggle('selected', value === 'dislike');
      status.textContent = value === 'like' ? 'Grazie, feedback salvato.' : 'Grazie, feedback registrato.';

      try {
        await apiFetch('/api/feedback', {
          method: 'POST',
          body: JSON.stringify({
            message_id: messageId || null,
            chat_id: chatId || currentChatId || null,
            feedback: value,
            content
          })
        });
      } catch (error) {
        status.textContent = 'Feedback non salvato sul server.';
      }
    };

    const renderMessage = (text, role, messageId = null, chatId = null) => {
      const item = document.createElement('article');
      const icon = role === 'user' ? 'Tu' : 'J';
      const label = role === 'user' ? 'Tu' : 'Juray IA';
      item.className = `msg ${role}`;

      const avatar = document.createElement('div');
      avatar.className = 'msg-avatar';
      avatar.setAttribute('aria-hidden', 'true');
      avatar.textContent = icon;

      const content = document.createElement('div');
      content.className = 'msg-content';

      const name = document.createElement('span');
      name.className = 'msg-label';
      name.textContent = label;

      const bubble = document.createElement('div');
      bubble.className = 'msg-bubble';

      if (role === 'assistant') {
        bubble.innerHTML = safeMarkdown(text);
      } else {
        const p = document.createElement('p');
        p.textContent = text;
        bubble.appendChild(p);
      }

      content.appendChild(name);
      content.appendChild(bubble);

      if (role === 'assistant') {
        const feedback = document.createElement('div');
        feedback.className = 'message-feedback';

        const copyBtn = document.createElement('button');
        copyBtn.type = 'button';
        copyBtn.className = 'feedback-btn copy-btn';
        copyBtn.textContent = '📋 Copia';
        copyBtn.setAttribute('aria-label', 'Copia risposta');

        const deepenBtn = document.createElement('button');
        deepenBtn.type = 'button';
        deepenBtn.className = 'feedback-btn deepen-btn';
        deepenBtn.textContent = 'Approfondisci';
        deepenBtn.setAttribute('aria-label', 'Approfondisci risposta');
        deepenBtn.addEventListener('click', () => sendQuickPrompt('Approfondisci la risposta precedente con più dettagli, esempi pratici e prossimi passi.'));

        const likeBtn = document.createElement('button');
        likeBtn.type = 'button';
        likeBtn.className = 'feedback-btn';
        likeBtn.textContent = '👍 Utile';
        likeBtn.setAttribute('aria-label', 'Risposta utile');

        const dislikeBtn = document.createElement('button');
        dislikeBtn.type = 'button';
        dislikeBtn.className = 'feedback-btn';
        dislikeBtn.textContent = '👎 Non utile';
        dislikeBtn.setAttribute('aria-label', 'Risposta non utile');

        const status = document.createElement('span');
        status.className = 'feedback-status';

        copyBtn.addEventListener('click', async () => {
          try {
            await navigator.clipboard.writeText(String(text || ''));
            const oldLabel = copyBtn.textContent;
            copyBtn.textContent = '✅ Copiata';
            status.textContent = '';
            setTimeout(() => { copyBtn.textContent = oldLabel; }, 1400);
          } catch {
            status.textContent = 'Impossibile copiare.';
            setTimeout(() => { status.textContent = ''; }, 2000);
          }
        });

        likeBtn.addEventListener('click', () => sendFeedback({ value: 'like', messageId, chatId, content: text, likeBtn, dislikeBtn, status }));
        dislikeBtn.addEventListener('click', () => sendFeedback({ value: 'dislike', messageId, chatId, content: text, likeBtn, dislikeBtn, status }));

        feedback.appendChild(copyBtn);
        feedback.appendChild(deepenBtn);
        feedback.appendChild(likeBtn);
        feedback.appendChild(dislikeBtn);
        feedback.appendChild(status);
        content.appendChild(feedback);
      }

      item.appendChild(avatar);
      item.appendChild(content);
      list.appendChild(item);
      list.scrollTop = list.scrollHeight;
      return item;
    };

    const renderAgentTrace = (data) => {
      if (!data?.profile_used) return;
      const box = document.createElement('aside');
      box.className = 'agent-trace';
      box.innerHTML = `<strong>Personalization</strong><div>Provider: ${escapeHtml(data.provider_label || 'Mistral API')}</div><div>Student profile used: yes</div>`;
      list.appendChild(box);
      list.scrollTop = list.scrollHeight;
    };

    const renderTyping = () => {
      const item = document.createElement('article');
      item.className = 'msg assistant typing-row';
      item.innerHTML = '<div class="msg-avatar" aria-hidden="true">J</div><div class="msg-content"><span class="msg-label">Juray IA</span><div class="msg-bubble typing"><span></span><span></span><span></span></div></div>';
      list.appendChild(item);
      list.scrollTop = list.scrollHeight;
      return item;
    };

    const renderEmptyChat = () => {
      list.innerHTML = `
        <div class="empty-chat">
          <span class="brand-mark">J</span>
          <h1>Come posso aiutarti oggi?</h1>
          <p>Fai una domanda sul percorso per studiare in Italia. Userò il tuo profilo per rispondere in modo più preciso.</p>
          <div class="suggestion-grid">
            <button class="suggestion-card" type="button">Quali documenti servono per studiare in Italia?</button>
            <button class="suggestion-card" type="button">Come scelgo una università adatta al mio profilo?</button>
            <button class="suggestion-card" type="button">Quali sono i passaggi per il visto studio?</button>
            <button class="suggestion-card" type="button">Ho il Baccalauréat: da dove inizio?</button>
            <button class="suggestion-card" type="button">Aggiorna il mio profilo: ho ottenuto il passaporto e ho italiano B2.</button>
            <button class="suggestion-card" type="button">Ho completato la preiscrizione Universitaly.</button>
          </div>
        </div>`;
      list.querySelectorAll('.suggestion-card').forEach((card) => {
        card.addEventListener('click', () => {
          input.value = card.textContent.trim();
          input.focus();
        });
      });
    };

    const refreshHistory = async (chatId = currentChatId) => {
      const query = chatId ? `?chat_id=${encodeURIComponent(chatId)}` : '';
      const history = await apiFetch(`/api/history${query}`);
      currentChatId = String(history.chat.id);
      localStorage.setItem('juray_current_chat_id', currentChatId);
      renderChatList(history.chats);
      renderProgress(history.plan);
      list.innerHTML = '';

      if (history.messages.length) {
        history.messages.forEach((message) => renderMessage(message.content, message.role, message.id, message.chatId));
        if (historyStatus) historyStatus.textContent = `${history.messages.length} messaggi salvati in questa chat.`;
      } else {
        renderEmptyChat();
        if (historyStatus) historyStatus.textContent = 'Nuova chat. I messaggi verranno salvati dopo l’invio.';
      }

      badge.textContent = history.chat.title || 'Mistral API';
      input.focus();
    };

    await refreshHistory(currentChatId);
    await loadProgress();

    if (planBtn) planBtn.addEventListener('click', () => sendQuickPrompt('Genera un piano personalizzato passo dopo passo per la mia procedura di studio in Italia, usando il mio profilo e la checklist.'));
    if (checkDocsBtn) checkDocsBtn.addEventListener('click', () => sendQuickPrompt('Controlla i documenti che ho già indicato nel profilo e dimmi cosa manca per il visto e l’immatricolazione.'));
    if (checkCoherenceBtn) checkCoherenceBtn.addEventListener('click', () => sendQuickPrompt('Verifica se ci sono incongruenze nel mio profilo rispetto al percorso di studio che voglio fare in Italia.'));
    if (exportPlanBtn) exportPlanBtn.addEventListener('click', downloadPersonalPlan);
    if (exportPdfBtn) exportPdfBtn.addEventListener('click', downloadPersonalPlanPdf);
    if (faqBtn) faqBtn.addEventListener('click', showFaq);
    if (profileLogBtn) profileLogBtn.addEventListener('click', showProfileLog);
    if (languageSelect) languageSelect.addEventListener('change', updatePreferredLanguage);

    if (newChatBtn) {
      newChatBtn.addEventListener('click', async () => {
        newChatBtn.disabled = true;
        try {
          const data = await apiFetch('/api/chats', { method: 'POST', body: JSON.stringify({ title: 'Nuova chat' }) });
          currentChatId = String(data.chat.id);
          localStorage.setItem('juray_current_chat_id', currentChatId);
          renderChatList(data.chats);
          renderEmptyChat();
          if (historyStatus) historyStatus.textContent = 'Nuova chat creata. Puoi tornare alle altre dalla sidebar.';
          badge.textContent = 'Nuova chat';
        } catch (error) {
          renderMessage(error.message, 'assistant');
          badge.textContent = 'Errore';
        } finally {
          newChatBtn.disabled = false;
          input.focus();
        }
      });
    }

    if (closeChatBtn) closeChatBtn.addEventListener('click', () => { window.location.replace('chat.html'); });
    if (switchUserBtn) switchUserBtn.addEventListener('click', logout);

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const message = input.value.trim();
      if (!message) return;
      const emptyChat = list.querySelector('.empty-chat');
      if (emptyChat) emptyChat.remove();
      renderMessage(message, 'user', null, currentChatId);
      playSendSound();
      input.value = '';
      input.disabled = true;
      button.disabled = true;
      badge.textContent = 'Sto pensando...';
      const typing = renderTyping();
      try {
        const data = await apiFetch('/api/chat', { method: 'POST', body: JSON.stringify({ message, chat_id: currentChatId }) });
        typing.remove();
        currentChatId = String(data.chat_id || currentChatId);
        localStorage.setItem('juray_current_chat_id', currentChatId);
        renderMessage(data.reply, 'assistant', data.message_id || null, currentChatId);
        renderPendingProfileUpdate(data.pending_profile_update);
        renderAgentTrace(data);
        renderChatList(data.chats || []);
        if (data.user) {
          session.save({ ...session.get(), user: data.user, expiresAt: data.expiresAt });
          setUser(data.user);
        }
        if (data.plan) renderProgress(data.plan);
        else await loadProgress();
        if (historyStatus) historyStatus.textContent = 'Messaggio salvato nella chat corrente.';
        badge.textContent = data.provider_label || providerName(data.provider);
      } catch (error) {
        typing.remove();
        renderMessage(error.message, 'assistant', null, currentChatId);
        badge.textContent = 'Errore';
      } finally {
        input.disabled = false;
        button.disabled = false;
        input.focus();
      }
    });
  }
});
