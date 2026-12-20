# 0030 — Knowledge editor: documento, allegati e note (M4a)

- **Stato:** accettato
- **Data:** 2026-12-15
- **Aggiornato:** 2026-12-16, con gli esiti del mock (NAS-171); 2026-12-20, con schema e route (NAS-172)
- **Ticket:** M4a — Knowledge editor (grilling della milestone)
- **Emenda:** ADR-0016 (indice in M4b, matrice del paste), ADR-0018 (riferimento della nota, nota di Space), ADR-0002 (pagina Space)

## Contesto

M4a porta il flusso 4a: scrivere un documento, salvarlo e riaprirlo, con immagini e note. ADR-0016 e ADR-0018 hanno fissato il modello del documento. Il grilling di M4a ha trovato sette buchi:

- **Indice.** ADR-0016 riconcilia l'indice `block` a ogni salvataggio, ma la roadmap mette indice, ricerca e backlink in M4b.
- **Verso della nota.** ADR-0018 vuole che l'entità conservi l'EntityRef alla nota: per il Task vorrebbe dire una colonna nel core che punta a un documento di Knowledge.
- **Nota di Risorsa.** La roadmap parla di «note di Task e Risorsa», ma una Risorsa è uno Space di kind `resource` (ADR-0002), non un'entità con una pagina.
- **Dove vive un documento.** ADR-0016 ha `spaceId?`, ADR-0018 dice che il documento vive in uno Space, e nel codice non esiste una pagina Space.
- **Allegati.** R2 non ha codice: niente adapter, niente SDK, niente env nel compose. Il proxy web bufferizza il body fino a 10 MB e l'API non accetta multipart.
- **Concorrenza.** Lo stesso documento aperto su telefono e desktop, con l'autosave di ADR-0016, può perdere testo in silenzio.
- **Export.** `docs/vps/05-operations.md` prevede gli allegati nell'export a partire da M4a.

## Decisione

### Documento

- `doc(id, spaceId?, title, kind, ownerType?, ownerId?, content jsonb, schemaVersion, sensitivity, version, deletedAt?, createdAt, updatedAt)` in `packages/capability-knowledge`.
- `kind ∈ {page, note}`. Una **pagina** ha `spaceId` nullable come il Task: senza Space compare in Inbox e si colloca dopo. Una **nota** ha sempre `spaceId = null` e un owner.
- `sensitivity` nasce con default `personal` e senza UI: serve alla ricerca (M4b) e al retrieval (M6), che così non migrano dati.
- **Nessun evento outbox** per i documenti in M4a: nessun consumer li leggerebbe. Li aggiunge chi ne ha bisogno.

### Schema dell'editor

- Tiptap 3 e uno **schema ProseMirror condiviso** tra web e api: l'api valida il JSON con lo stesso schema che usa l'editor.
- Entrano tutti i nodi v1 di ADR-0016 **tranne `wikilink`**, che arriva in M4b: paragraph, heading 1–3, liste, blockquote, codeBlock, horizontalRule, hardBreak, tabelle, image, callout, toggle, con tutti i mark.
- Ogni nodo di blocco riceve un `blockId` UUIDv7 alla creazione, a qualunque profondità.
- Un nodo sconosciuto in lettura si scarta con un warning e il documento viene marcato (ADR-0016, invariante 7).
- **In scrittura niente si scarta:** un nodo, un mark o un attributo fuori schema, o un `blockId` mancante o ripetuto, respinge l'intero salvataggio con 400 e dice dove.
- **Un documento marcato è in sola lettura.** La lettura elenca i tipi scartati in `droppedNodes` e il salvataggio risponde 422: salvarlo cancellerebbe le parti che l'editor non ha ricevuto. Il JSON salvato resta intatto.

### Forma dell'editor

- **Nessuna barra fissa.** I mark compaiono in una bubble sulla selezione. I blocchi si inseriscono con «/» a inizio riga o dopo uno spazio e, su desktop, con il «+» a margine della riga vuota. Da telefono c'è solo «/».
- Lo stato di salvataggio sta accanto al titolo; il banner del conflitto sta sopra il corpo.

### Indice dei blocchi

**Emenda ADR-0016 sul quando, non sul come.**

- In M4a la tabella `block` non esiste: si salva solo il JSON con i `blockId`.
- M4b crea `block` e lancia `rebuild-block-index` sui documenti già scritti. È la via di riparazione che ADR-0016 prevede comunque; da lì in poi il salvataggio riconcilia nella stessa transazione.

### Salvataggio e concorrenza

- Autosave debounced (1–2 s di inattività) più salvataggio esplicito, come ADR-0016. La pagina mostra lo stato: salvato, salvataggio in corso, errore.
- Ogni salvataggio porta la `version` letta. Se non corrisponde, l'api risponde **409**: l'editor smette di salvare e mostra un banner «Modificato altrove: ricarica». Il testo locale resta visibile e copiabile.
- Nessun last-write-wins: nessuna scrittura scartata in silenzio.
- Titolo, Space e contenuto viaggiano nello stesso salvataggio, sotto la stessa `version`. Cambiare Space a una pagina è un salvataggio.
- I comandi rispondono senza il contenuto: la risposta resta 30 giorni nella tabella dell'idempotenza, che altrimenti terrebbe una copia del documento per ogni autosave.

### Allegati

- Una porta di storage in `packages/platform` con un adapter S3 verso R2 (`S3_*` di `docs/vps/03-stack.md`) e un fake in memoria per i test.
- `attachment(id, r2Key, mime, sizeBytes, sha256, docId, createdAt)`. `docId` registra il documento di origine.
- **Upload attraverso l'api.** `POST` multipart via proxy; l'api riconosce il tipo dai magic bytes, controlla la dimensione, calcola lo `sha256` e scrive su R2.
- **Lettura attraverso l'api.** `GET` in streaming con cache `immutable`. Niente URL firmati: tutto resta same-origin e dietro Access, e il bucket non ha CORS.
- Formati `image/jpeg`, `png`, `webp`, `gif`, fino a **10 MB**, il limite del proxy. Si salva l'originale: niente resize, niente thumbnail, niente strip dell'EXIF. La larghezza la regola il nodo (`width`).
- `width` ha tre valori: `small`, `medium`, `full`, cioè 33, 66 e 100% della colonna di testo. Si sceglie dalla barretta che compare cliccando l'immagine, uguale su desktop e telefono.
- Il nodo `image` porta solo `attachmentId`, `alt`, `width` (ADR-0016). Un'immagine incollata o trascinata si carica prima di entrare nel documento; se il caricamento fallisce, il nodo non entra.
- Durante il caricamento l'editor mostra una decorazione col nome del file e «Annulla», non un nodo. Un errore (formato, dimensione, rete) resta al punto d'inserimento finché non lo si chiude; per la rete c'è «Riprova».
- **Nessun purge** degli allegati non più referenziati in M4a. L'undo dell'editor non trova mai un'immagine sparita; la garbage collection è v1.1.

### Note

**Emenda ADR-0018 sul verso del riferimento.**

- La nota porta il riferimento al proprietario: `ownerType ∈ {task, space}` e `ownerId`, unici per `kind = note`. Il core non cambia schema e non conosce i documenti; Knowledge dipende dal core, come ADR-0005 permette.
- La nota nasce al primo utilizzo: «Crea una nota» chiama un get-or-create per owner.
- La nota si scrive **inline** nella pagina del proprietario, con il proprio stato di salvataggio; «Apri a tutta pagina» porta a `/knowledge/$docId`.
- **Note di Space, non di Risorsa.** Ogni Space, di qualunque kind, può avere una nota. La «nota di Risorsa» della roadmap diventa la nota dello Space `resource`.
- Le note non compaiono nell'elenco Knowledge (ADR-0018). Una nota il cui owner non esiste più è orfana e si mostra come tale, non si cancella: resta leggibile e scrivibile.

### Viste

- **`/knowledge`** elenca le pagine con un filtro Space (Tutti, Inbox, un singolo Space), con Titolo e Modificato e «Nuovo documento». La voce nav Knowledge si attiva.
  - Il filtro è un select con gli Space raggruppati per Area. Con Tutti compare anche la colonna Space.
  - «Nuovo documento» crea subito il documento nello Space del filtro, in Inbox con Tutti, e apre il titolo. Lo stesso vale per «Crea una nota».
- **`/knowledge/$docId`** è la pagina del documento: titolo, corpo, stato di salvataggio. Una pagina cambia Space da un select sotto il titolo; una nota mostra invece il suo owner.
- **`/inbox`** mostra sotto i task anche le pagine senza Space.
- **`/spaces`** è l'indice degli Space raggruppati per kind; attiva la voce nav «Tutti gli Space». Su telefono la bottom nav aggiunge Space alle sei voci attuali: sette in tutto.
- **`/spaces/$spaceId`** è la pagina Space minima, in una colonna: titolo e kind, la nota, una mini-board dei task per stato (Da fare · In corso · Fatto, ADR-0028), i documenti dello Space e gli Space figli come link.
  - Fatto copre gli ultimi 7 giorni, come la board Task; una serie mostra una sola card con «+N precedenti».
  - Il contenuto è solo quello diretto: l'aggregazione della discendenza dell'Area e la pagina entità a tre zone restano in M4b (ADR-0017).
- Il nome di uno Space diventa un link alla sua pagina ovunque compaia.

### Eliminazione

- Un documento, pagina o nota, si elimina come un task: `deletedAt`, compare in `/trash` e si ripristina dentro la finestra di grazia di 7 giorni. La purge arriva con quella dei task.
- `/trash` ha una tab per tipo: Task e Documenti.
- Una nota eliminata si ricrea vuota dal suo owner; ripristinarla la ricollega.
- Se intanto l'owner ha una nota nuova, il ripristino è bloccato e il Cestino dice perché. Owner e nota restano uno a uno; la vecchia scade con la purge.

### Paste

- La normalizzazione dichiarata di ADR-0016 entra con test unit sullo schema.
- La sessione manuale su pagine reali (Wikipedia, MDN, un blog, Google Docs, Notion, una mail) si fa prima della demo. Ogni scarto inatteso diventa un test, e la matrice risultante si annota qui.

### Export

- Gli allegati entrano in `nando-export` con M7, non con M4a. Fino ad allora i byte stanno negli snapshot di `nando-assets-snapshots` e `MANIFEST.json` resta con `attachments: []`.

## Invarianti

1. Il JSON del documento è l'unica verità; in M4a non esiste una proiezione.
2. Ogni salvataggio controlla la `version`; un conflitto non sovrascrive mai.
3. I byte di un'immagine passano sempre dall'api e non entrano mai nel documento.
4. Il core non conosce i documenti: la nota punta al suo owner, non il contrario.
5. Una nota non ha Space proprio e non compare nell'elenco Knowledge.
6. Un allegato non si cancella mentre un documento può ancora referenziarlo.

## Conseguenze

- **ADR-0016:**
  - l'indice `block` nasce in M4b con un rebuild;
  - il `wikilink` resta fuori dallo schema fino a M4b;
  - la matrice del paste si chiude con la demo di M4a.
- **ADR-0018:** le note puntano all'owner; ogni Space può avere una nota.
- **ADR-0002:** lo Space ha una pagina, minima, prima della pagina entità di M4b.
- **Roadmap M4a:** «note di Task e Risorsa» diventa «note di Task e Space»; entrano `/spaces` e la pagina Space.
- **Roadmap M7:** l'export degli allegati si sposta qui, insieme al restore test con un allegato vero.
- **`docs/vps`:** il README dell'export e `05-operations.md` dicono M7.
- **Shell web:** la bottom nav passa a sette voci con Space, e `/inbox` elenca anche le pagine senza Space (mock NAS-171).
- **M4b:** crea `block` col rebuild, aggiunge il nodo `wikilink` allo schema e porta la pagina Space alla pagina entità completa.

## Alternative scartate

- **Indice `block` già in M4a:** una riconciliazione senza lettori. Il rebuild di M4b la recupera a costo zero.
- **`noteDocId` sul Task:** il core terrebbe un id di Knowledge, e ogni entità con note cambierebbe schema.
- **Solo note di Task:** una Risorsa, o un Progetto, non avrebbe un posto per il proprio «perché».
- **Nota di Space in testa a `/knowledge`:** nasconde la nota dietro un filtro; la pagina Space serve comunque come destinazione dei link.
- **Space obbligatorio per le pagine:** rompe la cattura veloce di M1, che vale per i task.
- **URL firmati diretti su R2:** CORS sul bucket e URL che escono da Access, per un solo utente che non ne ha bisogno.
- **Resize o strip dell'EXIF:** una dipendenza nativa nell'immagine e la perdita dell'originale, per dati privati.
- **Purge degli allegati orfani:** richiede il tracciamento dei riferimenti e rischia l'undo, senza un costo di storage che lo giustifichi.
- **Last-write-wins:** perde testo senza avviso.
- **Eventi outbox dei documenti:** un catalogo senza consumer.
- **Allegati nell'export in M4a:** gli snapshot coprono i byte fino al cutover.
