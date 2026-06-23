# Juray IA

Applicazione intelligente per assistere studenti camerunesi/stranieri che vogliono proseguire gli studi in Italia.

## Funzioni principali

- Login, registrazione e sessione con scadenza dopo 20 minuti di inattività.
- Interfaccia stile chat moderna.
- Solo Mistral API come LLM.
- Profilo studente personalizzato.
- Cronologia completa delle chat e possibilità di continuare conversazioni precedenti.
- Risposte Markdown con supporto a tabelle.
- Like/dislike e tasto copia sotto ogni risposta.
- Checklist intelligente basata sul profilo.
- Rilevamento incongruenze nel percorso.
- Base di conoscenza locale basata sul documento `Studio immatricolazione 2026/2027`.
- Aggiornamento profilo dalla chat con conferma obbligatoria.
- Registro storico delle modifiche del profilo.
- FAQ rapide.
- Lingua preferita per le risposte: italiano, francese o inglese.
- Esportazione piano personalizzato in Markdown e PDF.

## Avvio

```bash
npm install
npm start
```

Poi apri:

```text
http://localhost:3000
```

## Configurazione

Crea un file `.env` o modifica quello presente:

```env
MISTRAL_API_KEY=la_tua_chiave_mistral
PORT=3000
```

## Account demo

```text
Email: juray@gmail.com
Password: 1234
```

## Note

Il sistema usa le informazioni salvate nel profilo per adattare le risposte. Se l’utente scrive in chat frasi come “ho italiano B2” o “ho completato Universitaly”, Juray IA propone una modifica del profilo ma la salva solo dopo conferma.
# JurayAI
