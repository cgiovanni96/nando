# Demo M3 — Ricorrenze e notifiche

Questa checklist chiude M3. Verifica i test, deploya su staging, prova il rollback, controlla che i job del worker girino ed esegue la demo del flusso 3: un task ricorrente genera occorrenze e notifiche senza intervento, e completare una volta non rompe la serie. Le procedure infrastrutturali restano in [demo-m0.md](demo-m0.md), [demo-m1.md](demo-m1.md) e [demo-m2.md](demo-m2.md).

## 1. Gate locale e CI

```bash
pnpm verify
```

Atteso: `typecheck`, `lint`, `db:check`, `deploy:check`, `docs:check`, `test`, `test:integration` e `build` verdi. Su `main`, i quattro job `static`, `unit`, `integration` e `build` sono verdi per il commit di NAS-169.

La copertura di M3 sta in questi test:

| Area | Test |
| --- | --- |
| RRULE, fine mese, DST | `recurrence.test.ts`, `recurrence-generator.test.ts`, `local-time.test.ts` (unit, con proprietà) |
| Promemoria e DST | `reminders.test.ts`: l'all-day resta «il giorno prima alle 08:00» anche nel weekend del cambio d'ora |
| Serie, scope, split | `series.test.ts` (unit), `apps/api/test/integration/tasks/` |
| Outbox, relay, dedup | `packages/platform/test/integration/jobs/`, `outbox-relay.test.ts` |
| Job della finestra | `series-window.test.ts`, compreso il recupero dopo giorni fermo attraverso il cambio d'ora |
| Dispatcher, supersede, purge | `notification-dispatch.test.ts`, `task-notifications.test.ts` |
| Seed della demo | `apps/api/test/integration/demo-seed.test.ts` |

## 2. Deploy su staging

Il merge su `main` deploya da solo dopo la CI (`deploy-staging` su `workflow_run`). Per deployare un tag preciso:

```bash
gh workflow run deploy-staging -f image_tag=sha-<full-sha>
gh run watch
```

I container hanno un suffisso aggiunto da Dokploy (`nando-staging-iilphp-worker-1`), quindi i comandi filtrano con `nando-staging.*-<servizio>`.

1. Verifica che `migrate` abbia applicato le migrazioni di M3, da `0008` a `0012`: outbox, serie, notifiche, ancora della serie e `reminderMode`.

   ```bash
   sudo docker logs $(sudo docker ps -aq --filter 'name=nando-staging.*-migrate') 2>&1 | tail -n 20
   ```

2. Verifica che il worker sia partito e abbia creato le code di pg-boss:

   ```bash
   sudo docker logs $(sudo docker ps -q --filter 'name=nando-staging.*-worker') 2>&1 | grep "worker ready"
   ```

3. Smoke: `/healthz` → `{"status":"ok"}`, `/api/system/info` → 200, `/api/reference` mostra le route `/api/notifications` e `/api/notifications/settings`.

## 3. Rollback

M3 cambia schema e worker, quindi il criterio 4 della roadmap chiede di provare il rollback. Rideploya il tag di M2 e poi di nuovo quello di M3:

```bash
gh workflow run deploy-staging -f image_tag=sha-bcf0e4dc56d88e73122849589d4ce302a2f3fd09
gh run watch
```

Comportamento atteso con l'immagine di M2 sopra lo schema di M3:

- `migrate` non applica nulla, perché il journal è già avanti;
- api, web e worker partono, `/healthz` è verde, Oggi e il calendario si aprono;
- **creare un task fallisce**: dalla `0009`, `task.series_id` è `NOT NULL` senza default, e il codice di M2 non lo scrive. Il rollback serve a riaccendere il servizio, non a usarlo;
- gli eventi scritti nell'outbox restano `pending`, perché il worker di M2 non ha il relay. Al ritorno su M3 il relay li pubblica.

Poi rideploya il tag di M3 e ripeti lo smoke della sezione 2.

## 4. Seed della demo

Il seed parte dal momento in cui gira e crea, nello Space «Vita»:

- **Prendere le vitamine:** serie giornaliera alle 08:00, iniziata tre giorni fa, con tre o quattro occorrenze in ritardo (quattro se il seed gira dopo le 08:00);
- **Palestra:** serie settimanale 18:00–19:00 da domani. La seconda occorrenza è un'Exception alle 19:00;
- **Chiamare il medico:** task singolo che scade fra circa 35 minuti, con il promemoria personalizzato a 30 minuti. Scatta circa cinque minuti dopo il seed.

Se «Prendere le vitamine» esiste già, il seed non crea nulla. In locale:

```bash
pnpm db:seed:demo
```

Sullo staging, dentro il container api. `DEMO_SEED=allow` serve perché lo staging gira con `NODE_ENV=production`:

```bash
sudo docker exec -e DEMO_SEED=allow $(sudo docker ps -q --filter 'name=nando-staging.*-api') node /app/api/seed-demo.mjs
```

## 5. Job del worker

I job pianificati usano cron in UTC. Il relay gira ogni due secondi, il dispatcher ogni minuto; finestra delle serie e purge girano di notte, quindi le loro righe si controllano il giorno dopo il deploy.

```bash
sudo docker logs --since 24h $(sudo docker ps -q --filter 'name=nando-staging.*-worker') 2>&1 | grep -E "<messaggio>"
```

| Job | Quando | Messaggio nel log |
| --- | --- | --- |
| Relay dell'outbox | ogni 2 s, quando ci sono eventi | `Eventi dell'outbox pubblicati.` |
| Consegna ai consumer | a ogni evento | `Evento consegnato al consumer.` |
| Dispatcher delle notifiche | ogni minuto, quando scatta qualcosa | `Notifiche create dal dispatcher.` |
| Finestra delle serie | 02:30 UTC | `Finestre delle serie estese.` |
| Ritenzione dell'outbox | 03:15 UTC | `Ritenzione dell'outbox completata.` |
| Ritenzione delle notifiche | 03:45 UTC | `Ritenzione delle notifiche completata.` |

Subito dopo il seed devono comparire relay e consegna. Entro una decina di minuti compare il dispatcher, con l'overdue delle vitamine e il promemoria del medico. Nessuna riga deve contenere `Job pianificato fallito` o `dead letter`.

I log si perdono a ogni deploy, perché il container viene ricreato. Gli esiti dei job notturni restano in pg-boss, 7 giorni per la ritenzione dell'outbox e 30 per gli altri due:

```bash
sudo docker exec $(sudo docker ps -q --filter 'name=nando-staging.*-db') psql -U nando -d nando_staging -c "select name, state, completed_on at time zone 'Europe/Rome' as finito, retry_count from pgboss.job where name in ('task.series-window','outbox.retention','notification.retention') and created_on > now() - interval '7 days' order by name, created_on desc"
```

Atteso: una riga `completed` per notte e per job.

## 6. Demo del flusso 3

Apri lo staging dal telefono e dal laptop nel tailnet, dopo il seed della sezione 4.

| # | Azione | Atteso |
| --- | --- | --- |
| 1 | Campanella nella topbar | Badge con le non lette; nel popover un solo ritardo per «Prendere le vitamine», non quattro |
| 2 | Dashboard, tab «Oggi» | Una sola riga per le vitamine, con il conteggio «+N precedenti» |
| 3 | Sulla riga, «Salta le N precedenti» | Toast «Saltate N occorrenze precedenti.»; resta solo l'ultima in ritardo, la storia conserva gli skip |
| 4 | Attendi lo scatto del promemoria di «Chiamare il medico» | Entro un minuto dallo scatto il badge cresce; il corpo dice «Scade … alle …» |
| 5 | Click sulla notifica | Si apre il task e la notifica diventa letta |
| 6 | Crea un task «Riunione» per domani alle 10:00, «Ripete» → «Ogni settimana» | Il calendario mostra le occorrenze settimanali nei 30 giorni |
| 7 | Completa la prima occorrenza di «Riunione» | La serie continua: la board mostra la successiva, con l'icona della ricorrenza |
| 8 | Nel task «Riunione», «Promemoria» → «Personalizzato», 2 ore prima | Toast «Promemoria aggiornato per tutta la serie.» |
| 9 | Impostazioni → Promemoria, cambia l'offset dei task con orario | Toast «Promemoria predefiniti aggiornati: le notifiche in programma si spostano.» |
| 10 | Su «Palestra», apri l'occorrenza fra due settimane e sposta l'orario alle 20:00 con «Questa e le future» | Dal giorno scelto in poi la Palestra è alle 20:00; l'Exception della settimana prossima resta alle 19:00 e la prima alle 18:00 |
| 11 | Sulla prima occorrenza di «Palestra», cambia la regola | Il dialog offre solo «Tutta la serie» |
| 12 | Popover, «Segna tutte come lette»; poi dismiss di una notifica | Il badge si azzera; dopo il reload letta e dismiss restano |
| 13 | Da telefono, ripeti 1, 3, 5 e 12; apri Impostazioni dal piede del popover | Stesso esito; Impostazioni non è nella bottom nav |

Ricorrenza, DST e dedup sono provati dai test della sezione 1: la demo verifica che le viste e le notifiche li mostrino.

## 7. Chiusura

- [x] NAS-161, NAS-162, NAS-163, NAS-164, NAS-165, NAS-166, NAS-167, NAS-168, NAS-170 e NAS-169 su `main`.
- [x] Deploy del tag di NAS-169 verde su staging; rollback a M2 provato e ritorno a M3 l'11 dicembre 2026. La creazione di un task sotto M2 è fallita, ma in quel momento il proxy rifiutava ogni scrittura (vedi sotto): il limite di `series_id` descritto nella sezione 3 resta dedotto dallo schema, non osservato.
- [x] Sezione 5: relay, consegna e dispatcher visti nei log. Finestra delle serie e ritenzioni verificate in pg-boss: `completed` ogni notte dal 5 all'11 dicembre 2026, al primo tentativo.
- [x] Sezione 6 completata su desktop e telefono l'11 dicembre 2026.

La demo ha trovato due difetti, corretti prima della chiusura:

- **«Origin non valido» su ogni scrittura dal browser:** dietro Tailscale il proxy della web vedeva `http` al posto di `https` ([#75](https://github.com/cgiovanni96/nando/pull/75)).
- **Popover della campanella che lampeggia su telefono** dalla seconda apertura ([#76](https://github.com/cgiovanni96/nando/pull/76)).

Con queste voci spuntate la roadmap porta M3 a **Done** e M4 può partire. L'attrito trovato durante la demo diventa un ticket, non un blocco (ADR-0027).

## Riferimenti

- [demo-m2.md](demo-m2.md) — giornata, complete e skip.
- [ADR-0029](../adr/0029-serie-ricorrenti-e-notifiche-in-app.md) — serie ricorrenti e notifiche in-app.
- [ADR-0006](../adr/0006-notifiche-core.md) — notifiche core.
- [ADR-0011](../adr/0011-persistenza-storicizzazione-backup-export.md) — finestra delle serie e ritenzione.
- [ADR-0027](../adr/0027-settimana-uso-solo-a-fine-v1.md) — settimana d'uso solo a fine v1.
