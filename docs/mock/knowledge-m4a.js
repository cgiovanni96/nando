/* PROTOTYPE NAS-171 (M4a Knowledge editor). Da buttare.
 *
 * Segue ADR-0030. Editor a blocchi senza barra: mark in una bubble su selezione,
 * blocchi con «/» o con il «+» a margine della riga vuota (solo desktop).
 * Immagini da «/immagine», incolla e trascina, con caricamento, errori e tre
 * larghezze. Autosave con stato accanto al titolo e banner di conflitto 409.
 * Note di Task e di Space inline nella pagina del proprietario. Viste:
 * /knowledge, /knowledge/$docId, /spaces, /spaces/$spaceId, /trash.
 *
 * È contenteditable + execCommand, non Tiptap: dimostra la forma della UI, non lo
 * schema. Si carica dopo calendar-m2.js e sostituisce knowledge(),
 * documentPage(), areaPage() e taskNotesEditor(). Ora demo 28/10/2026 09:30.
 */
(() => {
  const NOW = `${today}T09:30`;
  const GRACE_DAYS = 7;
  const MAX_BYTES = 10 * 1024 * 1024;
  const FORMATS = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
  const WIDTHS = [['small', 'Stretta'], ['medium', 'Media'], ['full', 'Piena']];
  const KIND = { area: 'Area', project: 'Progetto', resource: 'Risorsa' };
  const MONTHS = ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'];

  const P = {
    trash: 'M4 7h16 M9 7V4h6v3 M6 7l1 13h10l1-13',
    image: 'M3 5h18v14H3z M3 16l5-5 4 4 3-3 6 6 M15 9h.01',
    plus: 'M12 5v14 M5 12h14',
    alert: 'M12 3l10 18H2z M12 10v5 M12 18h.01',
    info: 'M12 3a9 9 0 1 0 .01 0z M12 11v6 M12 8h.01',
    open: 'M14 4h6v6 M20 4l-9 9 M18 14v6H4V6h6',
    copy: 'M8 8h12v12H8z M4 16V4h12',
    folders: 'M3 6h6l2 2h10v11H3z M7 4h5l2 2',
    note: 'M5 3h10l4 4v14H5z M15 3v4h4 M8 12h8 M8 16h6',
    check: 'M5 12l5 5 9-10',
    x: 'M6 6l12 12 M18 6L6 18',
  };
  const ic = (n) => `<svg class="od-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${P[n]}"/></svg>`;

  // ── Space ─────────────────────────────────────────────────────────────
  function spacesList() {
    const out = [];
    for (const a of areas) {
      out.push({ name: a.name, kind: 'area', parent: null, icon: a.icon });
      for (const s of a.sub) out.push({ name: s, kind: 'area', parent: a.name, icon: 'moon' });
      for (const p of a.projects) out.push({ name: p, kind: 'project', parent: a.name, icon: projectIcon(p) });
      for (const r of a.resources) out.push({ name: r, kind: 'resource', parent: a.name, icon: 'book' });
    }
    return out;
  }
  const spaceOf = (name) => spacesList().find((s) => s.name === name);
  const childrenOf = (name) => spacesList().filter((s) => s.parent === name);
  function spaceOptions(selected, { all = false } = {}) {
    const opt = (v, l) => `<option value="${esc(v)}" ${v === selected ? 'selected' : ''}>${esc(l)}</option>`;
    return (all ? opt('', 'Tutti') : '') + opt('__inbox', 'Inbox')
      + areas.map((a) => `<optgroup label="${esc(a.name)}">${spacesList().filter((s) => s.name === a.name || s.parent === a.name).map((s) => opt(s.name, s.name)).join('')}</optgroup>`).join('');
  }

  // ── date ──────────────────────────────────────────────────────────────
  const parseTs = (v) => new Date(v.length === 10 ? `${v}T12:00` : v);
  const addDaysTs = (ts, n) => { const d = parseTs(ts); d.setDate(d.getDate() + n); return d; };
  const shortDate = (d) => `${d.getDate()} ${MONTHS[d.getMonth()]}`;
  function rel(ts) {
    if (!ts) return '—';
    const d = parseTs(ts), day = ts.slice(0, 10);
    if (day === today) return `oggi ${ts.slice(11, 16)}`;
    if (day === isoDay(addDaysTs(today, -1))) return 'ieri';
    return shortDate(d);
  }
  const restorableUntil = (d) => shortDate(addDaysTs(d.deletedAt, GRACE_DAYS));

  // ── dati demo ─────────────────────────────────────────────────────────
  const DIAGRAM = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 220"><rect width="600" height="220" fill="#f4f4f5"/><g fill="#fff" stroke="#d4d4d8"><rect x="24" y="74" width="160" height="72" rx="8"/><rect x="220" y="74" width="160" height="72" rx="8"/><rect x="416" y="74" width="160" height="72" rx="8"/></g><path d="M188 110h28m168 0h28" stroke="#71717a" stroke-width="2"/><g font-family="system-ui,sans-serif" font-size="18" fill="#27272a" text-anchor="middle"><text x="104" y="116">Routine</text><text x="300" y="116">Osservazione</text><text x="496" y="116">Revisione</text></g></svg>');
  const DOC1 = `<p>Appunti sul digiuno intermittente, raccolti per il Protocollo digiuno. Sono note personali, non indicazioni mediche.</p>
<h2>Una struttura semplice</h2>
<p>Il protocollo distingue una <em>finestra dei pasti</em> e una di <strong>digiuno</strong>. La fonte principale è <a href="https://example.org/digiuno-intermittente">questo articolo</a>.</p>
<ul><li>Annotare la routine e le osservazioni.</li><li>Collegare le fonti prima di cambiare il protocollo.</li></ul>
<ol><li>Definire la finestra.</li><li>Tenere il diario per due settimane.</li><li>Rivedere.</li></ol>
<blockquote><p>La costanza si costruisce con una routine sostenibile.</p></blockquote>
<div class="k4-callout"><p>Prima di cambiare gli orari, rileggere il diario della settimana.</p></div>
<h3>Schema degli appunti</h3>
<table><thead><tr><th>Sezione</th><th>Contenuto</th></tr></thead><tbody><tr><td>Routine</td><td>Orari e contesto</td></tr><tr><td>Osservazioni</td><td>Note personali</td></tr></tbody></table>
<figure class="k4-image" data-width="medium" contenteditable="false"><img src="${DIAGRAM}" alt="Schema: routine, osservazione, revisione"></figure>
<hr>
<pre><code>finestra: 12:00–20:00
digiuno: 16 ore</code></pre>
<details class="k4-toggle"><summary>Domande da approfondire</summary><p>Quali osservazioni vale la pena conservare nel tempo?</p></details>
<p>Mark: <u>sottolineato</u>, <s>barrato</s> e <code>codice in linea</code>.</p>`;
  const html = (text) => text.split('\n\n').map((p) => `<p>${esc(p)}</p>`).join('');
  const DOCS = [
    { id: 1, title: 'Come funziona il digiuno intermittente', space: 'Protocollo digiuno', updatedAt: `${today}T09:12`, content: DOC1 },
    { id: 2, title: 'Note su Nando', space: 'Nando', updatedAt: '2026-10-27T18:40', content: html('Nando raccoglie aree, progetti, task e documenti in uno spazio personale.\n\nLe proprietà sono definite sullo Space e vengono ereditate dalle entità applicabili.') },
    { id: 3, title: 'Idee regalo 2026', space: 'Idee regalo', updatedAt: '2026-10-26T21:05', content: html('Raccogliere qui le idee e collegarle alle occasioni.') },
    { id: 4, title: 'Tedesco: risorse', space: 'Tedesco B1', updatedAt: '2026-10-25T10:00', content: html('Risorse di studio per il percorso Tedesco B1.') },
    { id: 6, title: 'Routine settimanale', space: 'Protocollo digiuno', updatedAt: '2026-10-27T08:15', content: html('La routine settimanale richiama gli appunti sul digiuno intermittente.\n\nLe osservazioni restano nel diario.') },
    { id: 7, title: 'Diario del digiuno', space: 'Protocollo digiuno', updatedAt: '2026-10-26T07:50', content: html('Il diario raccoglie le osservazioni.\n\nNessuna indicazione medica: solo appunti personali.') },
    { id: 8, title: 'Idee sparse', space: null, updatedAt: '2026-10-27T22:30', content: html('Un posto per le idee da sistemare in uno Space più avanti.') },
    { id: 5, kind: 'note', ownerType: 'task', ownerId: 2, title: 'Nota di «Comprare fiori»', updatedAt: `${today}T08:05`, content: html('Scegliere un mazzo di fiori di stagione.\n\nPassare dal fiorista prima di tornare a casa.') },
    { id: 9, kind: 'note', ownerType: 'space', ownerId: 'Protocollo digiuno', title: 'Nota di «Protocollo digiuno»', updatedAt: '2026-10-24T19:00', content: html('Perché questo protocollo: dormire meglio e mangiare con orari regolari.\n\nRivedere a fine novembre.') },
    { id: 10, kind: 'note', ownerType: 'task', ownerId: 9009, title: 'Nota di «Rispondere a Marta»', updatedAt: '2026-10-25T12:00', deletedAt: '2026-10-27T11:20', content: html('Chiederle le date del viaggio.') },
    { id: 11, title: 'Bozza lista regali 2025', space: 'Idee regalo', updatedAt: '2026-10-20T09:00', deletedAt: '2026-10-26T17:45', content: html('Lista dell\'anno scorso.') },
  ];
  const TRASH_TASKS = [{ id: 'tt1', title: 'Prenotare il ristorante', deletedAt: '2026-10-25T18:10' }];

  const textOf = (h) => { const div = document.createElement('div'); div.innerHTML = h.replace(/<\/(p|h\d|li|td|th|pre|blockquote|summary|div)>/g, ' $&'); return div.textContent.replace(/\s+/g, ' ').trim(); };
  function finish(d) {
    const area = d.space ? (spaceOf(d.space)?.parent || d.space) : '';
    const body = textOf(d.content);
    return Object.assign(d, { kind: d.kind || 'page', version: d.version || 1, area, body, excerpt: body.slice(0, 80), modified: rel(d.updatedAt) });
  }
  function seedK4(reset = false) {
    if (!reset && state.k4?.v === 1) { state.docs.forEach(finish); return; }
    state.k4 = { v: 1, trashTasks: TRASH_TASKS.map((t) => ({ ...t })), sim: { save: 'ok', upload: 'ok', slow: false } };
    state.docs = DOCS.map((d) => finish(JSON.parse(JSON.stringify(d))));
    for (const k of Object.keys(local)) delete local[k];
    persist();
  }

  const docById = (id) => state.docs.find((d) => d.id === Number(id));
  const liveDocs = () => state.docs.filter((d) => !d.deletedAt);
  const pages = () => liveDocs().filter((d) => d.kind === 'page');
  const noteOf = (ownerType, ownerId) => liveDocs().find((d) => d.kind === 'note' && d.ownerType === ownerType && d.ownerId === ownerId);
  const trashedNoteOf = (ownerType, ownerId) => state.docs.filter((d) => d.kind === 'note' && d.deletedAt && d.ownerType === ownerType && d.ownerId === ownerId).sort((a, b) => b.deletedAt.localeCompare(a.deletedAt))[0];
  const ownerLabel = (d) => d.ownerType === 'task' ? (findTask((t) => t.id === d.ownerId)?.title || 'task eliminato') : d.ownerId;
  const docTitle = (d) => d.title.trim() || 'Senza titolo';

  // ── stato locale dell'editor (non salvato) ────────────────────────────
  const local = {}; // docId → { html?, title?, status, timer, conflict }
  const L = (id) => (local[id] ||= { status: 'saved' });

  // ── viste ─────────────────────────────────────────────────────────────
  let filter = ''; // '' Tutti · '__inbox' · nome dello Space
  let trashTab = 'tasks';
  let focusAfterRender = null;

  function knowledgeK4() {
    const rows = pages().filter((d) => !filter || (filter === '__inbox' ? !d.space : d.space === filter)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    const showSpace = !filter;
    const table = rows.length
      ? `<table class="data-table k4-table"><thead><tr><th>Titolo</th>${showSpace ? '<th>Space</th>' : ''}<th>Modificato</th></tr></thead><tbody>${rows.map((d) => `<tr><td><button data-nav="document" data-arg="${d.id}">${icon('file')} <span><strong>${esc(docTitle(d))}</strong><small>${esc(d.excerpt)}</small></span></button></td>${showSpace ? `<td class="${d.space ? '' : 'muted'}">${esc(d.space || 'Inbox')}</td>` : ''}<td class="muted k4-num">${esc(rel(d.updatedAt))}</td></tr>`).join('')}</tbody></table>`
      : `<div class="empty"><h3>Nessun documento</h3><button class="btn" data-k4-new-doc="${esc(filter)}">${icon('plus')} Nuovo documento</button></div>`;
    return `<section data-screen="knowledge-list">${heading('Knowledge', '', `<button class="btn primary" data-k4-new-doc="${esc(filter)}">${icon('plus')} Nuovo documento</button>`)}
      <div class="k4-filter"><label class="small muted od-row">Space <select data-k4-filter aria-label="Filtra per Space">${spaceOptions(filter, { all: true })}</select></label>
      <span class="small muted">${rows.length} ${rows.length === 1 ? 'documento' : 'documenti'}</span></div>
      ${table}</section>`;
  }

  function saveStatusHtml(id) {
    const s = L(id);
    const map = {
      saved: `${ic('check')} Salvato`,
      saving: 'Salvataggio…',
      error: `Non salvato <button class="text-btn k4-retry" data-k4-retry="${id}">Riprova</button>`,
      conflict: 'Non salvato',
    };
    return `<span class="k4-status k4-status-${s.status}" data-k4-status="${id}" role="status">${map[s.status]}</span>`;
  }

  function conflictBanner(id) {
    return `<div class="k4-conflict" data-k4-conflict="${id}" role="alert" ${L(id).conflict ? '' : 'hidden'}>${ic('alert')}
      <div class="od-fill"><strong>Modificato altrove</strong><p class="small">Le modifiche fatte qui non sono salvate: copiale prima di ricaricare.</p></div>
      <div class="k4-conflict-actions"><button class="btn" data-k4-copy="${id}">${ic('copy')} Copia il testo</button><button class="btn primary" data-k4-reload="${id}">Ricarica</button></div></div>`;
  }

  function editorHtml(d, { label, placeholder }) {
    const s = L(d.id);
    const body = s.html ?? d.content;
    return `${conflictBanner(d.id)}<div class="prose k4-editor" contenteditable="${s.conflict ? 'false' : 'true'}" role="textbox" aria-multiline="true" aria-label="${esc(label)}" data-k4-editor="${d.id}" data-placeholder="${esc(placeholder)}" data-empty="${!textOf(body) && !/<(img|table|hr)/.test(body)}" spellcheck="true">${body}</div>`;
  }

  function documentK4() {
    const d = docById(docId);
    if (!d) return `<div class="empty"><h3>Documento non trovato</h3><button class="btn" data-nav="knowledge">Knowledge</button></div>`;
    if (d.deletedAt) return `<article class="k4-doc" data-screen="document"><div class="notice">Questo documento è nel Cestino fino al ${restorableUntil(d)}. <button class="link-btn" data-k4-restore="${d.id}">Ripristina</button></div><h1>${esc(docTitle(d))}</h1></article>`;
    const s = L(d.id);
    const isNote = d.kind === 'note';
    const ownerBtn = isNote ? (d.ownerType === 'task' ? `<button class="link-btn" data-nav="task" data-arg="${d.ownerId}">${esc(ownerLabel(d))}</button>` : `<button class="link-btn" data-nav="space" data-arg="${esc(d.ownerId)}">${esc(d.ownerId)}</button>`) : '';
    const meta = isNote
      ? `<span class="k4-meta-item">${ic('note')} Nota di ${d.ownerType === 'task' ? 'task' : 'Space'} ${ownerBtn}</span>`
      : `<label class="k4-meta-item">${icon('folder')} <span class="sr-only">Space</span><select class="property-select" data-k4-doc-space="${d.id}" aria-label="Space del documento">${spaceOptions(d.space || '__inbox')}</select></label>`;
    return `<article class="k4-doc" data-screen="document">
      <div class="k4-titlebar"><textarea class="entity-title k4-title" rows="1" data-k4-title="${d.id}" placeholder="Senza titolo" aria-label="Titolo del documento" ${s.conflict ? 'readonly' : ''}>${esc(s.title ?? d.title)}</textarea>${saveStatusHtml(d.id)}</div>
      <div class="k4-meta">${meta}<span class="k4-meta-item muted small">Modificato ${esc(rel(d.updatedAt))}</span><button class="text-btn k4-delete" data-k4-delete="${d.id}" aria-label="${isNote ? 'Elimina nota' : 'Elimina'}">${ic('trash')} <span class="k4-hide-sm">${isNote ? 'Elimina nota' : 'Elimina'}</span></button></div>
      ${editorHtml(d, { label: `Testo di ${docTitle(d)}`, placeholder: 'Scrivi, o digita / per inserire un blocco' })}
      ${debugPanel()}</article>`;
  }

  /** Blocco Nota condiviso da pagina task e pagina Space (ADR-0030: nasce al primo uso). */
  function noteBlock(ownerType, ownerId, { draft = false } = {}) {
    const n = noteOf(ownerType, ownerId);
    const old = !n && trashedNoteOf(ownerType, ownerId);
    if (n) {
      return `<section class="k4-note" aria-labelledby="k4-note-title"><div class="section-head"><h2 id="k4-note-title">Nota</h2>${saveStatusHtml(n.id)}<button class="link-btn" data-nav="document" data-arg="${n.id}">${ic('open')} Apri a tutta pagina</button></div>
        ${editorHtml(n, { label: 'Nota', placeholder: 'Scrivi, o digita / per inserire un blocco' })}</section>`;
    }
    return `<section class="k4-note" aria-labelledby="k4-note-title"><div class="section-head"><h2 id="k4-note-title">Nota</h2></div>
      <div class="k4-note-empty"><button class="btn" data-k4-create-note="${ownerType}" data-k4-owner="${esc(ownerId)}" ${draft ? 'disabled' : ''}>${icon('plus')} Crea una nota</button>
      ${draft ? '<p class="small muted">Disponibile dopo «Crea task».</p>' : ''}
      ${old ? `<p class="small muted">La nota precedente è nel Cestino fino al ${restorableUntil(old)}. <button class="link-btn" data-k4-restore="${old.id}">Ripristina</button></p>` : ''}</div></section>`;
  }

  // mini-board: solo i task diretti dello Space (ADR-0030), per stato (ADR-0028)
  function boardStatus(t) {
    if (t.done) return 'done';
    if (['skipped', 'cancelled'].includes(t.status)) return null;
    return t.status === 'in_progress' ? 'doing' : 'todo';
  }
  function miniBoard(name) {
    const weekAgo = isoDay(addDaysTs(today, -7));
    const all = state.tasks.filter((t) => t.space === name && !t.isDraft && boardStatus(t) && (boardStatus(t) !== 'done' || (t.date || today) >= weekAgo))
      .sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999'));
    // una serie mostra una sola card aperta: l'ultima già dovuta, o la prossima, con «+N precedenti»
    const earlier = {};
    const rows = all.filter((t) => {
      if (!t.seriesId || boardStatus(t) === 'done') return true;
      const open = all.filter((x) => x.seriesId === t.seriesId && boardStatus(x) !== 'done');
      const due = open.filter((x) => (x.date || '') <= today);
      const pick = due[due.length - 1] || open[0];
      if (pick === t) earlier[t.id] = Math.max(0, due.length - 1);
      return pick === t;
    });
    const cols = [['todo', 'Da fare'], ['doing', 'In corso'], ['done', 'Fatto']].map(([k, l]) => {
      const items = rows.filter((t) => boardStatus(t) === k);
      if (k === 'done') items.reverse();
      return `<section class="k4-col" aria-label="${l}"><header><h3>${l}</h3><span class="number">${items.length}</span>${k === 'done' ? '<small class="muted">ultimi 7 giorni</small>' : ''}</header>
        ${items.map((t) => `<button class="k4-card ${t.done ? 'done' : ''}" data-nav="task" data-arg="${t.id}"><span>${esc(t.title)}</span>${t.date ? `<small class="muted">${t.date < today && !t.done ? 'In ritardo · ' : ''}${esc(shortDate(parseTs(t.date)))}${earlier[t.id] ? ` · +${earlier[t.id]} precedenti` : ''}</small>` : ''}</button>`).join('') || '<p class="small muted">Nessun task.</p>'}</section>`;
    }).join('');
    return `<section class="section"><div class="section-head"><h2>Task</h2><button class="text-btn" data-action="capture">+ Nuovo task</button></div><div class="k4-board">${cols}</div></section>`;
  }

  function spaceK4(name) {
    const s = spaceOf(name);
    if (!s) return '<div class="empty"><h3>Space non trovato</h3></div>';
    const docs = pages().filter((d) => d.space === name).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    const kids = childrenOf(name);
    return `<article class="k4-space" data-screen="space">
      ${s.parent ? `<div class="eyebrow"><button class="link-btn" data-nav="space" data-arg="${esc(s.parent)}">${esc(s.parent)}</button></div>` : ''}
      <div class="page-heading"><div class="od-row"><span class="page-icon k4-space-icon">${icon(s.icon)}</span><h1>${esc(name)}</h1><span class="pill">${KIND[s.kind]}</span></div></div>
      ${noteBlock('space', name)}
      ${miniBoard(name)}
      <section class="section"><div class="section-head"><h2>Documenti</h2><span class="number">${docs.length}</span><button class="text-btn" data-k4-new-doc="${esc(name)}">+ Nuovo documento</button></div>
        ${docs.map((d) => `<button class="doc-row" data-nav="document" data-arg="${d.id}">${icon('file')}<span class="od-field od-fill"><strong>${esc(docTitle(d))}</strong><small>${esc(d.excerpt)}</small></span><small class="k4-num">${esc(rel(d.updatedAt))}</small></button>`).join('') || '<p class="small muted">Nessun documento.</p>'}</section>
      ${kids.length ? `<section class="section"><div class="section-head"><h2>Space figli</h2><span class="number">${kids.length}</span></div>${kids.map((k) => `<button class="space-row" data-nav="space" data-arg="${esc(k.name)}">${icon(k.icon)}<span class="od-field"><strong>${esc(k.name)}</strong><small>${KIND[k.kind]}</small></span>${icon('arrow')}</button>`).join('')}</section>` : ''}
      ${debugPanel()}</article>`;
  }

  /** /inbox mostra anche le pagine senza Space (ADR-0030, esito del mock NAS-171). */
  function inboxDocs() {
    const docs = pages().filter((d) => !d.space).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return `<section class="section k4-inbox-docs"><div class="section-head"><h2>Documenti</h2><span class="number">${docs.length}</span><button class="text-btn" data-k4-new-doc="__inbox">+ Nuovo documento</button></div>
      ${docs.map((d) => `<button class="doc-row" data-nav="document" data-arg="${d.id}">${icon('file')}<span class="od-field od-fill"><strong>${esc(docTitle(d))}</strong><small>${esc(d.excerpt)}</small></span><small class="k4-num">${esc(rel(d.updatedAt))}</small></button>`).join('') || '<p class="small muted">Nessun documento da collocare.</p>'}</section>`;
  }

  function spacesK4() {
    const all = spacesList();
    const count = (n) => {
      const open = state.tasks.filter((t) => t.space === n && !t.done && !t.isDraft).length;
      const docs = pages().filter((d) => d.space === n).length;
      return `${open} task aperti · ${docs} ${docs === 1 ? 'documento' : 'documenti'}`;
    };
    const row = (s, sub = false) => `<button class="space-row ${sub ? 'k4-sub' : ''}" data-nav="space" data-arg="${esc(s.name)}">${icon(s.icon)}<span class="od-field"><strong>${esc(s.name)}</strong><small>${s.parent && !sub ? `in ${esc(s.parent)} · ` : ''}${count(s.name)}</small></span>${icon('arrow')}</button>`;
    const group = (title, items) => `<section class="section"><div class="section-head"><h2>${title}</h2><span class="number">${items.length}</span></div>${items.join('')}</section>`;
    const areaRows = all.filter((s) => s.kind === 'area' && !s.parent).flatMap((a) => [row(a), ...all.filter((s) => s.kind === 'area' && s.parent === a.name).map((s) => row(s, true))]);
    return `<section data-screen="spaces">${heading('Tutti gli Space', '')}
      ${group('Aree', areaRows)}${group('Progetti', all.filter((s) => s.kind === 'project').map((s) => row(s)))}${group('Risorse', all.filter((s) => s.kind === 'resource').map((s) => row(s)))}</section>`;
  }

  function trashK4() {
    const docs = state.docs.filter((d) => d.deletedAt).sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
    const tasks = state.k4.trashTasks;
    const tab = (k, l, n) => `<button role="tab" class="k4-tab" aria-selected="${trashTab === k}" data-k4-trash-tab="${k}">${l} <span class="number">${n}</span></button>`;
    const table = (rows) => rows.length
      ? `<table class="data-table k4-trash"><thead><tr><th>Titolo</th><th>Eliminato</th><th>Ripristinabile fino al</th><th></th></tr></thead><tbody>${rows.join('')}</tbody></table>`
      : '<div class="empty"><h3>Il Cestino è vuoto</h3></div>';
    const docRowT = (d) => {
      const isNote = d.kind === 'note';
      const taken = isNote && noteOf(d.ownerType, d.ownerId);
      return `<tr><td><strong>${esc(docTitle(d))}</strong><small>${isNote ? `Nota di ${d.ownerType === 'task' ? 'task' : 'Space'}` : esc(d.space || 'Inbox')}</small></td><td class="muted k4-num">${esc(rel(d.deletedAt))}</td><td class="muted k4-num">${restorableUntil(d)}</td>
        <td class="k4-trash-action"><button class="btn" data-k4-restore="${d.id}" ${taken ? 'disabled' : ''}>Ripristina</button>${taken ? `<small class="muted">${d.ownerType === 'task' ? 'Il task' : 'Lo Space'} ha già una nota</small>` : ''}</td></tr>`;
    };
    const taskRow = (t) => `<tr><td><strong>${esc(t.title)}</strong></td><td class="muted k4-num">${esc(rel(t.deletedAt))}</td><td class="muted k4-num">${restorableUntil(t)}</td><td class="k4-trash-action"><button class="btn" data-k4-restore-task="${t.id}">Ripristina</button></td></tr>`;
    return `<section data-screen="trash">${heading('Cestino', `Gli elementi eliminati si ripristinano entro ${GRACE_DAYS} giorni, poi spariscono.`)}
      <div class="k4-tabs" role="tablist">${tab('tasks', 'Task', tasks.length)}${tab('docs', 'Documenti', docs.length)}</div>
      <div role="tabpanel">${trashTab === 'tasks' ? table(tasks.map(taskRow)) : table(docs.map(docRowT))}</div></section>`;
  }

  // ── riquadro del prototype ────────────────────────────────────────────
  function debugPanel() {
    const sim = state.k4.sim;
    const radio = (name, v, l) => `<label class="od-row small"><input type="radio" name="k4-${name}" value="${v}" data-k4-sim="${name}" ${sim[name] === v ? 'checked' : ''}> ${l}</label>`;
    return `<details class="m2-debug k4-debug"><summary>Prototype NAS-171</summary>
      <div class="k4-debug-grid">
        <fieldset><legend>Prossimo salvataggio</legend>${radio('save', 'ok', 'Riesce')}${radio('save', 'error', 'Errore di rete')}${radio('save', 'conflict', 'Conflitto 409')}</fieldset>
        <fieldset><legend>Prossimo caricamento</legend>${radio('upload', 'ok', 'Riesce')}${radio('upload', 'error', 'Errore di rete')}<label class="od-row small"><input type="checkbox" data-k4-slow ${sim.slow ? 'checked' : ''}> Lento (6 s)</label></fieldset>
        <fieldset><legend>Inserisci nel testo</legend><div class="od-row k4-wrap"><button class="btn" data-k4-demo="ok">Immagine demo</button><button class="btn" data-k4-demo="heic">File HEIC</button><button class="btn" data-k4-demo="big">Immagine da 14 MB</button></div></fieldset>
      </div>
      <button class="btn" data-k4-reset>Ripristina dati demo M4a</button></details>`;
  }

  // ── salvataggio (ADR-0030: autosave, version, 409) ────────────────────
  function setStatus(id, status) {
    L(id).status = status;
    document.querySelectorAll(`[data-k4-status="${id}"]`).forEach((el) => { el.outerHTML = saveStatusHtml(id); });
  }
  function serialize(el) {
    const c = el.cloneNode(true);
    c.querySelectorAll('.k4-upload').forEach((n) => n.remove());
    c.querySelectorAll('.k4-selected').forEach((n) => n.classList.remove('k4-selected'));
    return c.innerHTML;
  }
  function scheduleSave(id, delay = 1500) {
    const s = L(id);
    if (s.conflict) return;
    setStatus(id, 'saving');
    clearTimeout(s.timer);
    s.timer = setTimeout(() => doSave(id), delay);
  }
  function doSave(id) {
    const s = L(id), d = docById(id);
    if (!d || s.conflict) return;
    clearTimeout(s.timer);
    setStatus(id, 'saving');
    setTimeout(() => {
      const sim = state.k4.sim.save;
      if (sim === 'error') { setStatus(id, 'error'); return; }
      if (sim === 'conflict') {
        state.k4.sim.save = 'ok';
        s.conflict = true;
        setStatus(id, 'conflict');
        const banner = document.querySelector(`[data-k4-conflict="${id}"]`);
        if (banner) banner.hidden = false;
        document.querySelector(`[data-k4-editor="${id}"]`)?.setAttribute('contenteditable', 'false');
        document.querySelector(`[data-k4-title="${id}"]`)?.setAttribute('readonly', '');
        document.querySelectorAll('[data-k4-sim="save"]').forEach((r) => { r.checked = r.value === 'ok'; });
        hideFloating();
        return;
      }
      if (s.html !== undefined) d.content = s.html;
      if (s.title !== undefined) d.title = s.title;
      d.version += 1;
      d.updatedAt = NOW;
      finish(d);
      persist();
      delete s.html; delete s.title;
      setStatus(id, 'saved');
    }, 500);
  }
  function reloadAfterConflict(id) {
    const d = docById(id);
    d.content += '<p>Aggiunto da un altro dispositivo alle 09:41.</p>';
    d.version += 1;
    d.updatedAt = `${today}T09:41`;
    finish(d);
    persist();
    local[id] = { status: 'saved' };
    render();
    toast('Ricaricata la versione salvata');
  }

  // ── comandi dell'editor ───────────────────────────────────────────────
  const BLOCKS = [
    ['p', 'Testo', 'T', 'paragrafo testo'], ['h1', 'Titolo 1', 'H1', 'heading titolo'], ['h2', 'Titolo 2', 'H2', 'heading titolo'], ['h3', 'Titolo 3', 'H3', 'heading titolo'],
    ['ul', 'Elenco puntato', '•', 'lista elenco bullet'], ['ol', 'Elenco numerato', '1.', 'lista elenco numeri'], ['quote', 'Citazione', '❞', 'quote citazione'],
    ['code', 'Codice', '</>', 'code codice'], ['hr', 'Separatore', '—', 'linea divider hr separatore'], ['table', 'Tabella', '▦', 'tabella table'],
    ['callout', 'Callout', '!', 'callout avviso nota'], ['toggle', 'Toggle', '▸', 'toggle dettagli apri chiudi'], ['image', 'Immagine', '▣', 'immagine foto image'],
  ];
  const activeEditor = () => document.querySelector('[data-k4-editor][contenteditable="true"]');
  const editorOf = (node) => (node?.nodeType === 1 ? node : node?.parentElement)?.closest('[data-k4-editor]');
  function topBlock(node, ed) {
    let n = node.nodeType === 1 ? node : node.parentElement;
    while (n && n.parentElement !== ed) n = n.parentElement;
    return n;
  }
  const isEmptyBlock = (b) => b && b.tagName === 'P' && !b.textContent.trim() && !b.querySelector('img');
  function caretInto(el) {
    const r = document.createRange();
    r.selectNodeContents(el);
    r.collapse(true);
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
  }
  function changed(ed) {
    const id = Number(ed.dataset.k4Editor);
    L(id).html = serialize(ed);
    ed.dataset.empty = String(!ed.textContent.trim() && !ed.querySelector('img,table,hr'));
    scheduleSave(id);
  }
  /** Inserisce un nodo di blocco dopo il blocco corrente, o al suo posto se è un paragrafo vuoto. */
  function insertBlock(ed, range, markup) {
    const tpl = document.createElement('template');
    tpl.innerHTML = markup.trim();
    const nodes = [...tpl.content.childNodes];
    const block = range ? topBlock(range.startContainer, ed) : null;
    if (!block || block === ed) ed.append(...nodes);
    else if (isEmptyBlock(block)) block.replaceWith(...nodes);
    else block.after(...nodes);
    const last = nodes[nodes.length - 1];
    if (!last.nextElementSibling) last.after(Object.assign(document.createElement('p'), { innerHTML: '<br>' }));
    return nodes;
  }
  function applyBlock(kind, range) {
    const ed = activeEditor();
    if (!ed) return;
    ed.focus();
    if (range) { const sel = getSelection(); sel.removeAllRanges(); sel.addRange(range); }
    const fmt = { p: 'p', h1: 'h1', h2: 'h2', h3: 'h3', quote: 'blockquote', code: 'pre' }[kind];
    if (fmt) document.execCommand('formatBlock', false, fmt);
    else if (kind === 'ul') document.execCommand('insertUnorderedList');
    else if (kind === 'ol') document.execCommand('insertOrderedList');
    else if (kind === 'image') { pendingRange = range?.cloneRange() || null; filePicker.click(); return; }
    else {
      const markup = {
        hr: '<hr>',
        table: '<table><thead><tr><th data-k4-new><br></th><th><br></th><th><br></th></tr></thead><tbody><tr><td><br></td><td><br></td><td><br></td></tr><tr><td><br></td><td><br></td><td><br></td></tr></tbody></table>',
        callout: '<div class="k4-callout"><p data-k4-new><br></p></div>',
        toggle: '<details class="k4-toggle" open><summary data-k4-new>Titolo</summary><p><br></p></details>',
      }[kind];
      const nodes = insertBlock(ed, getSelection().rangeCount ? getSelection().getRangeAt(0) : null, markup);
      const target = ed.querySelector('[data-k4-new]') || nodes[nodes.length - 1].nextElementSibling;
      target?.removeAttribute?.('data-k4-new');
      if (target) caretInto(target);
    }
    changed(ed);
  }

  // ── menu «/» e «+» ────────────────────────────────────────────────────
  const menu = Object.assign(document.createElement('div'), { id: 'k4-menu', className: 'k4-pop k4-menu', hidden: true });
  menu.setAttribute('role', 'listbox');
  menu.setAttribute('aria-label', 'Blocchi');
  const bubble = Object.assign(document.createElement('div'), { id: 'k4-bubble', className: 'k4-pop k4-bubble', hidden: true });
  bubble.setAttribute('role', 'toolbar');
  bubble.setAttribute('aria-label', 'Formattazione del testo selezionato');
  const imgbar = Object.assign(document.createElement('div'), { id: 'k4-imgbar', className: 'k4-pop k4-imgbar', hidden: true });
  imgbar.setAttribute('role', 'toolbar');
  imgbar.setAttribute('aria-label', 'Immagine');
  const plusBtn = Object.assign(document.createElement('button'), { id: 'k4-plus', className: 'k4-plus', hidden: true, innerHTML: ic('plus') });
  plusBtn.setAttribute('aria-label', 'Inserisci un blocco');
  const filePicker = Object.assign(document.createElement('input'), { type: 'file', accept: FORMATS.join(','), hidden: true });
  const toastEl = Object.assign(document.createElement('div'), { id: 'k4-toast', hidden: true });
  toastEl.setAttribute('role', 'status');
  document.body.append(menu, bubble, imgbar, plusBtn, filePicker, toastEl);

  let slash = null; // { node, offset, query, index, mode: 'slash'|'plus', range }
  let pendingRange = null;
  let lastRange = null;
  let selectedFigure = null;

  function place(el, rect, { above = false } = {}) {
    el.hidden = false;
    const w = el.offsetWidth, h = el.offsetHeight;
    const x = Math.max(8, Math.min(rect.left, innerWidth - w - 8));
    let y = above ? rect.top - h - 8 : rect.bottom + 6;
    if (y < 8) y = rect.bottom + 6;
    if (y + h > innerHeight - 8) y = Math.max(8, rect.top - h - 8);
    Object.assign(el.style, { left: `${x}px`, top: `${y}px` });
  }
  const caretRect = () => {
    const sel = getSelection();
    if (!sel.rangeCount) return null;
    const r = sel.getRangeAt(0).cloneRange();
    let rect = r.getClientRects()[0];
    if (!rect) { const b = topBlock(r.startContainer, editorOf(r.startContainer)); rect = b?.getBoundingClientRect(); }
    return rect;
  };
  const matches = () => {
    const q = (slash?.query || '').toLowerCase();
    return BLOCKS.filter(([, l, , k]) => !q || `${l} ${k}`.toLowerCase().split(/\s+/).some((w) => w.startsWith(q)));
  };
  function drawMenu() {
    const items = matches();
    slash.index = Math.min(slash.index, Math.max(0, items.length - 1));
    menu.innerHTML = items.length
      ? items.map(([k, l, g], i) => `<button role="option" aria-selected="${i === slash.index}" class="k4-menu-item" data-k4-block="${k}" tabindex="-1"><span class="k4-glyph">${esc(g)}</span>${l}</button>`).join('')
      : '<p class="small muted k4-menu-empty">Nessun blocco</p>';
  }
  function openMenu(mode, rect, range) {
    slash = { ...(slash || {}), mode, query: '', index: 0, range };
    drawMenu();
    place(menu, rect);
    menu.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }
  function closeMenu() { slash = null; menu.hidden = true; }
  function chooseBlock(kind) {
    let range = null;
    if (slash?.mode === 'slash') {
      const sel = getSelection();
      const r = document.createRange();
      r.setStart(slash.node, slash.offset);
      r.setEnd(slash.node, Math.min(slash.node.length, slash.offset + 1 + slash.query.length));
      r.deleteContents();
      sel.removeAllRanges(); sel.addRange(r);
      const holder = slash.node.parentElement;
      if (holder && !holder.textContent.trim() && !holder.querySelector('br')) { holder.innerHTML = '<br>'; caretInto(holder); }
      range = sel.getRangeAt(0).cloneRange();
    } else range = slash?.range || null;
    closeMenu();
    applyBlock(kind, range);
  }

  function drawBubble() {
    const st = (c) => (document.queryCommandState(c) ? 'true' : 'false');
    const inCode = !!getSelection().anchorNode?.parentElement?.closest('code');
    bubble.innerHTML = `<button data-k4-mark="bold" aria-pressed="${st('bold')}" aria-label="Grassetto"><strong>B</strong></button><button data-k4-mark="italic" aria-pressed="${st('italic')}" aria-label="Corsivo"><em>I</em></button><button data-k4-mark="underline" aria-pressed="${st('underline')}" aria-label="Sottolineato"><u>U</u></button><button data-k4-mark="strikeThrough" aria-pressed="${st('strikeThrough')}" aria-label="Barrato"><s>S</s></button><button data-k4-mark="code" aria-pressed="${inCode}" aria-label="Codice in linea">&lt;/&gt;</button><button data-k4-mark="link" aria-label="Link">Link</button>`;
  }
  function updateFloating() {
    const sel = getSelection();
    const ed = sel.rangeCount ? editorOf(sel.anchorNode) : null;
    if (!ed || ed.getAttribute('contenteditable') !== 'true') { if (!bubble.contains(document.activeElement)) bubble.hidden = true; plusBtn.hidden = true; return; }
    lastRange = sel.getRangeAt(0).cloneRange();
    if (!sel.isCollapsed && !bubble.querySelector('input')) {
      drawBubble();
      place(bubble, sel.getRangeAt(0).getBoundingClientRect(), { above: true });
    } else if (sel.isCollapsed && !bubble.querySelector('input')) bubble.hidden = true;
    const block = topBlock(sel.anchorNode, ed);
    const canHover = matchMedia('(min-width: 900px) and (pointer: fine)').matches;
    if (sel.isCollapsed && canHover && isEmptyBlock(block) && !slash) {
      const r = block.getBoundingClientRect();
      Object.assign(plusBtn.style, { left: `${r.left - 34}px`, top: `${r.top + (r.height - 28) / 2}px` });
      plusBtn.hidden = false;
    } else plusBtn.hidden = true;
  }
  function hideFloating() {
    closeMenu();
    bubble.hidden = true; imgbar.hidden = true; plusBtn.hidden = true;
    selectedFigure?.classList.remove('k4-selected');
    selectedFigure = null;
  }
  document.addEventListener('selectionchange', updateFloating);
  addEventListener('scroll', () => { if (!menu.hidden || !imgbar.hidden) hideFloating(); else updateFloating(); }, true);

  // ── immagini ─────────────────────────────────────────────────────────
  let upSeq = 0;
  function uploadError(file) {
    if (!FORMATS.includes(file.type)) return `«${file.name}» non è nel documento: usa JPEG, PNG, WebP o GIF.`;
    if (file.size > MAX_BYTES) return `«${file.name}» supera 10 MB e non è nel documento.`;
    return null;
  }
  function errorStrip(msg, retry) {
    return `<div class="k4-upload k4-upload-error" contenteditable="false" role="alert">${ic('alert')}<span class="od-fill">${esc(msg)}</span>${retry ? `<button class="text-btn" data-k4-up-retry="${retry}">Riprova</button>` : ''}<button class="icon-btn" data-k4-up-dismiss aria-label="Chiudi l'avviso">${ic('x')}</button></div>`;
  }
  const retryFiles = {};
  function startUpload(ed, file, range) {
    const err = uploadError(file);
    if (err) { insertBlock(ed, range, errorStrip(err)); return; }
    const id = ++upSeq;
    const [ph] = insertBlock(ed, range, `<div class="k4-upload" contenteditable="false" data-k4-up="${id}">${ic('image')}<span class="od-fill"><span class="k4-up-name">${esc(file.name)}</span><span class="k4-bar"><i style="width:0%"></i></span></span><button class="text-btn" data-k4-up-cancel="${id}">Annulla</button></div>`);
    const total = state.k4.sim.slow ? 6000 : 1400;
    const fail = state.k4.sim.upload === 'error';
    const started = performance.now();
    const tick = () => {
      if (!ph.isConnected) return; // annullato o pagina cambiata
      const p = Math.min(1, (performance.now() - started) / total);
      ph.querySelector('.k4-bar i').style.width = `${Math.round((fail ? Math.min(p, 0.6) : p) * 100)}%`;
      if (fail && p >= 0.6) { retryFiles[id] = file; ph.outerHTML = errorStrip(`Caricamento non riuscito: «${file.name}» non è nel documento.`, id); return; }
      if (p < 1) { requestAnimationFrame(tick); return; }
      const reader = new FileReader();
      reader.onload = () => {
        if (!ph.isConnected) return;
        const fig = document.createElement('figure');
        fig.className = 'k4-image';
        fig.dataset.width = 'full';
        fig.contentEditable = 'false';
        fig.innerHTML = `<img src="${reader.result}" alt="">`;
        ph.replaceWith(fig);
        changed(ed);
      };
      reader.readAsDataURL(file);
    };
    requestAnimationFrame(tick);
  }
  filePicker.addEventListener('change', () => {
    const ed = activeEditor();
    if (ed) for (const f of filePicker.files) startUpload(ed, f, pendingRange);
    filePicker.value = '';
  });
  function demoFile(kind) {
    if (kind === 'heic') return Promise.resolve(new File([new Uint8Array(2048)], 'IMG_2041.heic', { type: 'image/heic' }));
    if (kind === 'big') return Promise.resolve(new File([new Uint8Array(14 * 1024 * 1024)], 'panorama.jpg', { type: 'image/jpeg' }));
    const c = Object.assign(document.createElement('canvas'), { width: 960, height: 480 });
    const g = c.getContext('2d');
    g.fillStyle = '#e4e4e7'; g.fillRect(0, 0, 960, 480);
    g.fillStyle = '#a1a1aa'; g.beginPath(); g.moveTo(0, 480); g.lineTo(300, 200); g.lineTo(520, 380); g.lineTo(700, 260); g.lineTo(960, 480); g.fill();
    g.fillStyle = '#71717a'; g.beginPath(); g.arc(760, 120, 48, 0, Math.PI * 2); g.fill();
    return new Promise((res) => c.toBlob((b) => res(new File([b], 'paesaggio.png', { type: 'image/png' })), 'image/png'));
  }
  function showImgbar(fig) {
    selectedFigure?.classList.remove('k4-selected');
    selectedFigure = fig;
    fig.classList.add('k4-selected');
    bubble.hidden = true;
    getSelection().removeAllRanges();
    const alt = fig.querySelector('img').alt;
    imgbar.innerHTML = `<div class="od-row">${WIDTHS.map(([k, l]) => `<button data-k4-width="${k}" aria-pressed="${fig.dataset.width === k}">${l}</button>`).join('')}<span class="k4-sep" aria-hidden="true"></span><button data-k4-alt aria-expanded="false">Alt${alt ? '' : ' <span class="k4-dot" aria-label="mancante"></span>'}</button><button data-k4-img-remove aria-label="Rimuovi l'immagine">${ic('trash')}</button></div>`;
    place(imgbar, fig.getBoundingClientRect(), { above: true });
  }

  // ── toast con azione ──────────────────────────────────────────────────
  let toastAction = null;
  function actionToast(text, label, fn) {
    toastAction = fn;
    toastEl.innerHTML = `${esc(text)} <button class="text-btn" data-k4-toast-action>${esc(label)}</button>`;
    toastEl.hidden = false;
    clearTimeout(actionToast.timer);
    actionToast.timer = setTimeout(() => { toastEl.hidden = true; toastAction = null; }, 5000);
  }

  // ── azioni ────────────────────────────────────────────────────────────
  function newDoc(space) {
    const id = Math.max(...state.docs.map((d) => d.id), 100) + 1;
    const sp = !space || space === '__inbox' ? null : space;
    state.docs.push(finish({ id, title: '', space: sp, updatedAt: NOW, content: '<p><br></p>' }));
    persist();
    focusAfterRender = 'title';
    nav('document', id);
  }
  function createNote(ownerType, ownerId) {
    const existing = noteOf(ownerType, ownerId); // get-or-create per owner
    if (!existing) {
      const id = Math.max(...state.docs.map((d) => d.id), 100) + 1;
      const label = ownerType === 'task' ? findTask((t) => t.id === ownerId)?.title : ownerId;
      state.docs.push(finish({ id, kind: 'note', ownerType, ownerId, title: `Nota di «${label}»`, updatedAt: NOW, content: '<p><br></p>' }));
      persist();
    }
    focusAfterRender = 'body';
    render();
  }
  function deleteDoc(id) {
    const d = docById(id);
    d.deletedAt = NOW;
    persist();
    const back = d.kind === 'note' ? (d.ownerType === 'task' ? ['task', d.ownerId] : ['space', d.ownerId]) : d.space ? ['space', d.space] : ['knowledge'];
    if (back[0] === 'knowledge') filter = '__inbox';
    nav(...back);
    actionToast(d.kind === 'note' ? 'Nota spostata nel Cestino' : 'Documento spostato nel Cestino', 'Annulla', () => { delete d.deletedAt; persist(); nav('document', d.id); });
  }
  function restoreDoc(id) {
    const d = docById(id);
    if (d.kind === 'note' && noteOf(d.ownerType, d.ownerId)) return;
    delete d.deletedAt;
    persist();
    render();
    toast(d.kind === 'note' ? 'Nota ripristinata e ricollegata' : 'Documento ripristinato');
  }

  // ── wiring sulle funzioni di app.js ───────────────────────────────────
  const basePage = page;
  page = function pageK4() {
    switch (view) {
      case 'knowledge': return knowledgeK4();
      case 'document': return documentK4();
      case 'area': return spaceK4(currentArea);
      case 'space': return spaceK4(currentSpace);
      case 'spaces': case 'areas': return spacesK4();
      case 'trash': return trashK4();
      case 'inbox': return basePage() + inboxDocs();
      default: return basePage();
    }
  };
  const baseCrumb = crumb;
  crumb = function crumbK4() {
    const link = (v, l, arg) => `<button data-nav="${v}" ${arg ? `data-arg="${esc(arg)}"` : ''}>${esc(l)}</button> <span>/</span>`;
    if (view === 'document') {
      const d = docById(docId);
      if (!d) return '<span class="current">Documento</span>';
      if (d.kind === 'note') return `${d.ownerType === 'task' ? link('task', ownerLabel(d), d.ownerId) : link('space', d.ownerId, d.ownerId)} <span class="current">Nota</span>`;
      return `${link('knowledge', 'Knowledge')} <span class="current">${d.space ? `<button data-nav="space" data-arg="${esc(d.space)}">${esc(d.space)}</button>` : 'Inbox'}</span>`;
    }
    if (view === 'area' || view === 'space') {
      const name = view === 'area' ? currentArea : currentSpace, s = spaceOf(name);
      return `${link('spaces', 'Space')} ${s?.parent ? link('space', s.parent, s.parent) : ''} <span class="current">${esc(name)}</span>`;
    }
    if (view === 'spaces' || view === 'areas') return '<span class="current">Tutti gli Space</span>';
    if (view === 'trash') return '<span class="current">Cestino</span>';
    if (view === 'knowledge') return '<span class="current">Knowledge</span>';
    return baseCrumb();
  };
  taskNotesEditor = function taskNoteK4(t) {
    return noteBlock('task', t.id, { draft: !!t.isDraft });
  };
  const baseSearch = searchResults;
  searchResults = function searchK4(q) {
    const all = state.docs;
    state.docs = all.filter((d) => !d.deletedAt).map((d) => ({ ...d, title: docTitle(d), area: d.area || (d.kind === 'note' ? 'Nota' : 'Inbox'), space: d.space || (d.kind === 'note' ? ownerLabel(d) : '—') }));
    try { baseSearch(q); } finally { state.docs = all; }
  };

  const baseRender = render;
  render = function renderK4() {
    hideFloating();
    baseRender();
    const item = (v, label, svg, active) => `<button class="nav-item ${active ? 'active' : ''}" data-nav="${v}" title="${label}">${svg}<span class="hide-rail od-field">${label}</span></button>`;
    document.querySelector('.sidebar [data-nav="inbox"]')?.insertAdjacentHTML('afterend', item('spaces', 'Tutti gli Space', ic('folders'), ['spaces', 'areas', 'space', 'area'].includes(view)));
    document.querySelector('.sidebar .side-bottom [data-nav="settings"]')?.insertAdjacentHTML('beforebegin', item('trash', 'Cestino', ic('trash'), view === 'trash'));
    document.querySelectorAll('.sidebar [data-nav="area"]').forEach((b) => b.classList.remove('active'));
    if (view === 'document') document.querySelector('.sidebar [data-nav="knowledge"]')?.classList.add('active');
    const bottom = document.querySelector('.bottom-nav');
    if (bottom) {
      const b = (v, l, svg, act) => `<button ${v === 'search' ? 'data-action="search"' : `data-nav="${v}"`} class="${act ? 'active' : ''}">${svg}<span>${l}</span></button>`;
      // le sei voci dell'app reale (primaryNav + Inbox) più Space: sette voci (NAS-171)
      bottom.innerHTML = b('dashboard', 'Dashboard', icon('grid'), view === 'dashboard') + b('tasks', 'Task', icon('check'), view === 'tasks')
        + b('calendar', 'Calendario', icon('calendar'), view === 'calendar') + b('knowledge', 'Knowledge', icon('book'), ['knowledge', 'document'].includes(view))
        + b('habits', 'Habit', icon('habit'), ['habits', 'habit-detail'].includes(view)) + b('inbox', 'Inbox', icon('inbox'), view === 'inbox')
        + b('spaces', 'Space', ic('folders'), ['spaces', 'areas', 'space', 'area'].includes(view));
      bottom.classList.add('k4-bottom-7');
    }
    const f = focusAfterRender;
    focusAfterRender = null;
    if (f === 'title') document.querySelector('[data-k4-title]')?.focus();
    if (f === 'body') { const ed = document.querySelector('[data-k4-editor]'); if (ed) { ed.focus(); caretInto(ed.lastElementChild || ed); } }
  };

  // ── eventi ────────────────────────────────────────────────────────────
  document.addEventListener('mousedown', (e) => {
    if (e.target.closest('#k4-menu, #k4-bubble button, #k4-imgbar button, #k4-plus')) e.preventDefault();
  });
  document.addEventListener('click', (e) => {
    const fig = e.target.closest('[data-k4-editor] figure.k4-image');
    if (fig && fig.closest('[contenteditable="true"]')) { showImgbar(fig); return; }
    if (selectedFigure && !e.target.closest('#k4-imgbar')) { selectedFigure.classList.remove('k4-selected'); selectedFigure = null; imgbar.hidden = true; }
    const sum = e.target.closest('[data-k4-editor] summary');
    if (sum && e.offsetX > 24) e.preventDefault(); // il testo del toggle si scrive, la freccia apre e chiude
    const b = e.target.closest('button');
    if (!b) { if (slash && !e.target.closest('#k4-menu')) closeMenu(); return; }
    const d = b.dataset;
    if (b === plusBtn) {
      const sel = getSelection();
      if (sel.rangeCount) openMenu('plus', plusBtn.getBoundingClientRect(), sel.getRangeAt(0).cloneRange());
      plusBtn.hidden = true;
      return;
    }
    if (d.k4Block) { chooseBlock(d.k4Block); return; }
    if (d.k4Mark) {
      const ed = activeEditor();
      if (d.k4Mark === 'link') {
        const saved = getSelection().getRangeAt(0).cloneRange();
        bubble.innerHTML = '<label class="k4-link-input"><span class="sr-only">Indirizzo del link</span><input type="url" placeholder="https://…" data-k4-link-input></label>';
        const input = bubble.querySelector('input');
        input.focus();
        input.addEventListener('keydown', (ev) => {
          if (ev.key !== 'Enter' && ev.key !== 'Escape') return;
          ev.preventDefault();
          const sel = getSelection(); ed.focus(); sel.removeAllRanges(); sel.addRange(saved);
          if (ev.key === 'Enter' && input.value.trim()) { document.execCommand('createLink', false, input.value.trim()); changed(ed); }
          bubble.innerHTML = ''; bubble.hidden = true;
        });
        return;
      }
      if (d.k4Mark === 'code') {
        const sel = getSelection(), code = sel.anchorNode?.parentElement?.closest('code');
        if (code) code.replaceWith(...code.childNodes);
        else document.execCommand('insertHTML', false, `<code>${esc(sel.toString())}</code>`);
      } else document.execCommand(d.k4Mark);
      if (ed) changed(ed);
      drawBubble();
      return;
    }
    if (d.k4Width && selectedFigure) { selectedFigure.dataset.width = d.k4Width; changed(editorOf(selectedFigure)); showImgbar(selectedFigure); return; }
    if (d.k4Alt !== undefined && selectedFigure) {
      const fig = selectedFigure, img = fig.querySelector('img');
      imgbar.innerHTML = `<label class="k4-link-input"><span class="small muted">Testo alternativo</span><input value="${esc(img.alt)}" placeholder="Cosa mostra l'immagine" data-k4-alt-input></label>`;
      const input = imgbar.querySelector('input');
      input.focus();
      input.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') { ev.preventDefault(); img.alt = input.value.trim(); changed(editorOf(fig)); showImgbar(fig); }
        if (ev.key === 'Escape') showImgbar(fig);
      });
      return;
    }
    if (d.k4ImgRemove !== undefined && selectedFigure) { const ed = editorOf(selectedFigure); selectedFigure.remove(); selectedFigure = null; imgbar.hidden = true; changed(ed); return; }
    if (d.k4UpCancel) { b.closest('.k4-upload')?.remove(); return; }
    if (d.k4UpDismiss !== undefined) { b.closest('.k4-upload')?.remove(); return; }
    if (d.k4UpRetry) {
      const strip = b.closest('.k4-upload'), ed = editorOf(strip), file = retryFiles[d.k4UpRetry];
      const prev = strip.previousElementSibling;
      strip.remove();
      if (file && ed) { const rr = document.createRange(); if (prev) rr.selectNodeContents(prev); else rr.selectNodeContents(ed); rr.collapse(false); startUpload(ed, file, prev ? rr : null); }
      return;
    }
    if (d.k4ToastAction !== undefined) { toastEl.hidden = true; toastAction?.(); toastAction = null; return; }
    if (d.k4NewDoc !== undefined) { newDoc(d.k4NewDoc); return; }
    if (d.k4CreateNote) { createNote(d.k4CreateNote, d.k4CreateNote === 'task' ? Number(d.k4Owner) : d.k4Owner); return; }
    if (d.k4Delete) { deleteDoc(Number(d.k4Delete)); return; }
    if (d.k4Restore) { restoreDoc(Number(d.k4Restore)); return; }
    if (d.k4RestoreTask) { state.k4.trashTasks = state.k4.trashTasks.filter((t) => t.id !== d.k4RestoreTask); persist(); render(); toast('Task ripristinato'); return; }
    if (d.k4TrashTab) { trashTab = d.k4TrashTab; render(); return; }
    if (d.k4Retry) { doSave(Number(d.k4Retry)); return; }
    if (d.k4Copy) {
      const ed = document.querySelector(`[data-k4-editor="${d.k4Copy}"]`);
      const title = document.querySelector(`[data-k4-title="${d.k4Copy}"]`)?.value;
      navigator.clipboard?.writeText([title, ed?.innerText].filter(Boolean).join('\n\n')).then(() => toast('Testo copiato'), () => toast('Copia non riuscita: seleziona il testo a mano'));
      return;
    }
    if (d.k4Reload) { reloadAfterConflict(Number(d.k4Reload)); return; }
    if (d.k4Demo) {
      const ed = document.querySelector('[data-k4-editor][contenteditable="true"]');
      if (!ed) { toast('Apri un documento o una nota per inserire l\'immagine'); return; }
      const range = lastRange && ed.contains(lastRange.startContainer) ? lastRange : null;
      demoFile(d.k4Demo).then((f) => startUpload(ed, f, range));
      return;
    }
    if (d.k4Reset !== undefined) { seedK4(true); filter = ''; render(); toast('Dati demo M4a ripristinati'); }
  });

  document.addEventListener('keydown', (e) => {
    const ed = editorOf(e.target);
    if (e.target.matches?.('[data-k4-title]') && e.key === 'Enter') { e.preventDefault(); const body = document.querySelector('[data-k4-editor]'); body?.focus(); if (body) caretInto(body.firstElementChild || body); return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && (ed || e.target.matches?.('[data-k4-title]'))) {
      e.preventDefault();
      doSave(Number(ed?.dataset.k4Editor || e.target.dataset.k4Title));
      return;
    }
    if (!ed) return;
    if (slash && !menu.hidden) {
      const items = matches();
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); slash.index = (slash.index + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % Math.max(1, items.length); drawMenu(); menu.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }); return; }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); if (items[slash.index]) chooseBlock(items[slash.index][0]); else closeMenu(); return; }
      if (e.key === 'Escape') { e.preventDefault(); closeMenu(); return; }
    }
    const sel = getSelection();
    const anchor = sel.anchorNode?.nodeType === 1 ? sel.anchorNode : sel.anchorNode?.parentElement;
    if (e.key === ' ' && anchor?.closest('summary')) { e.preventDefault(); document.execCommand('insertText', false, ' '); return; }
    if (e.key === 'Tab' && anchor?.closest('td,th')) {
      e.preventDefault();
      const cells = [...anchor.closest('table').querySelectorAll('th,td')];
      const i = cells.indexOf(anchor.closest('td,th'));
      let next = cells[i + (e.shiftKey ? -1 : 1)];
      if (!next && !e.shiftKey) {
        const tr = anchor.closest('table').querySelector('tbody tr:last-child') || anchor.closest('tr');
        const row = tr.cloneNode(true);
        row.querySelectorAll('td,th').forEach((c) => { c.innerHTML = '<br>'; });
        (anchor.closest('table').tBodies[0] || anchor.closest('table')).append(row);
        next = row.firstElementChild;
        changed(ed);
      }
      if (next) caretInto(next);
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      const block = anchor?.closest('p');
      const box = block?.parentElement?.closest('.k4-callout, details.k4-toggle');
      if (box && isEmptyBlock(block) && block === box.lastElementChild && box.children.length > (box.tagName === 'DETAILS' ? 2 : 1)) {
        e.preventDefault();
        block.remove();
        const p = Object.assign(document.createElement('p'), { innerHTML: '<br>' });
        box.after(p);
        caretInto(p);
        changed(ed);
        return;
      }
    }
  });

  /** «/» a inizio riga o dopo uno spazio apre il menu dei blocchi. Su input, non su keydown: le tastiere virtuali non mandano il tasto. */
  function maybeOpenSlash(e) {
    if (slash || e.inputType !== 'insertText' || e.data !== '/') return;
    const s = getSelection(), node = s.anchorNode;
    if (!node || node.nodeType !== 3 || node.parentElement.closest('pre,code')) return;
    const offset = s.anchorOffset - 1;
    if (node.data[offset] !== '/' || (offset > 0 && !/\s/.test(node.data[offset - 1]))) return;
    slash = { node, offset };
    openMenu('slash', caretRect(), null);
  }

  document.addEventListener('input', (e) => {
    const ed = editorOf(e.target);
    if (ed) {
      if (!slash) maybeOpenSlash(e);
      else if (slash.mode === 'slash') {
        const s = getSelection();
        if (s.anchorNode !== slash.node || s.anchorOffset <= slash.offset || slash.node.data[slash.offset] !== '/') closeMenu();
        else {
          slash.query = slash.node.data.slice(slash.offset + 1, s.anchorOffset);
          if (/\s\s|^\s/.test(slash.query) || slash.query.length > 20) closeMenu();
          else { slash.index = 0; drawMenu(); place(menu, caretRect()); }
        }
      }
      changed(ed);
      return;
    }
    const t = e.target;
    if (t.matches?.('[data-k4-title]')) { const id = Number(t.dataset.k4Title); L(id).title = t.value; scheduleSave(id); }
  });

  document.addEventListener('change', (e) => {
    const t = e.target;
    if (t.matches?.('[data-k4-filter]')) { filter = t.value; render(); return; }
    if (t.matches?.('[data-k4-doc-space]')) {
      const d = docById(t.dataset.k4DocSpace);
      d.space = t.value === '__inbox' ? null : t.value;
      finish(d); persist();
      render();
      toast(d.space ? `Spostato in ${d.space}` : 'Spostato in Inbox');
      return;
    }
    if (t.matches?.('[data-k4-sim]')) { state.k4.sim[t.dataset.k4Sim] = t.value; persist(); return; }
    if (t.matches?.('[data-k4-slow]')) { state.k4.sim.slow = t.checked; persist(); }
  });

  document.addEventListener('paste', (e) => {
    const ed = editorOf(e.target);
    if (!ed) return;
    const files = [...(e.clipboardData?.files || [])];
    if (!files.length) return;
    e.preventDefault();
    const range = getSelection().rangeCount ? getSelection().getRangeAt(0) : null;
    files.forEach((f) => startUpload(ed, f, range));
  });
  document.addEventListener('dragover', (e) => {
    const ed = editorOf(e.target);
    if (!ed || !e.dataTransfer?.types.includes('Files')) return;
    e.preventDefault();
    ed.classList.add('k4-drop');
  });
  document.addEventListener('dragleave', (e) => { editorOf(e.target)?.classList.remove('k4-drop'); });
  document.addEventListener('drop', (e) => {
    const ed = editorOf(e.target);
    if (!ed || !e.dataTransfer?.files.length) return;
    e.preventDefault();
    ed.classList.remove('k4-drop');
    const range = document.caretRangeFromPoint?.(e.clientX, e.clientY) || null;
    [...e.dataTransfer.files].forEach((f) => startUpload(ed, f, range));
  });

  /** Link diretti: #/knowledge, #/knowledge/1, #/spaces, #/spaces/Nando, #/inbox, #/trash, #/tasks/2. */
  function fromHash() {
    const [, a, b] = decodeURIComponent(location.hash).split('/');
    if (a === 'knowledge') return b ? nav('document', b) : nav('knowledge');
    if (a === 'spaces') return b ? nav('space', b) : nav('spaces');
    if (a === 'trash' || a === 'inbox') return nav(a);
    if (a === 'tasks' && b) return nav('task', b);
  }
  addEventListener('hashchange', fromHash);

  seedK4();
  render();
  if (location.hash) fromHash();
})();
