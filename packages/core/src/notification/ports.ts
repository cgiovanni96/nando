import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";

import type { Result } from "@nando/kernel";

import type {
  NotificationRequestInput,
  ReminderDefaults,
  ResolutionReason,
  ResolveTarget,
  ScheduledNotification,
} from "./domain";
import type { NotificationEvent } from "./events";

export type NotificationDatabase = PostgresJsDatabase;

/** Transazione Drizzle compatibile con le query dei comandi. */
export type NotificationTransaction = Parameters<
  Parameters<NotificationDatabase["transaction"]>[0]
>[0];

/** Connessione di un comando: il db del modulo o la transazione del chiamante. */
export type NotificationCommandDb = NotificationDatabase | NotificationTransaction;

/**
 * Porta verso l'outbox: l'evento si scrive sulla connessione dell'aggregato.
 * Il composition root la implementa con `appendOutbox` di @nando/platform.
 */
export interface NotificationEventOutbox {
  append(conn: NotificationCommandDb, event: NotificationEvent): Promise<void>;
}

export type ResolveInput = {
  recipientId: string;
  target: ResolveTarget;
  reason: ResolutionReason;
  /**
   * `false` risolve solo le notifiche attive e lascia le richieste pendenti:
   * serve a un reschedule, che chiude il segnale già arrivato e sostituisce la
   * pendente con una richiesta nuova. Default `true`.
   */
  includePending?: boolean;
};

export type CancelPendingInput = {
  recipientId: string;
  dedupKey: string;
  reason: ResolutionReason;
};

export type ResolveResult = {
  /** Richieste pendenti portate a `cancelled`. */
  cancelled: number;
  /** Notifiche attive che hanno ricevuto `resolvedAt`. */
  resolved: number;
};

/**
 * Porta `NotificationRequest` (ADR-0006): l'unica superficie che un producer
 * usa. Il producer non scrive le tabelle di Notifications e Notifications non
 * legge le sue: la richiesta porta tutto, `triggerAt` compreso.
 *
 * Ogni metodo accetta la connessione del chiamante, così il consumer del
 * producer registra la richiesta e la propria ricevuta nella stessa
 * transazione.
 */
export interface NotificationRequestPort {
  /**
   * Registra una richiesta. Un `requestId` già visto restituisce la stessa
   * riga senza scrivere; una richiesta nuova con la `dedupKey` di una pendente
   * la sostituisce.
   */
  request(
    input: NotificationRequestInput,
    tx?: NotificationCommandDb,
  ): Promise<Result<ScheduledNotification>>;
  /**
   * Chiude una notifica logica (`dedupKey`) o un thread (`threadKey`): cancella
   * le richieste pendenti e risolve le notifiche attive con `reason`.
   */
  resolve(input: ResolveInput, tx?: NotificationCommandDb): Promise<Result<ResolveResult>>;
  /**
   * Come `request`, ma solo se per la `dedupKey` c'è una richiesta pendente:
   * altrimenti non scrive e restituisce `null`. Serve a riregistrare senza
   * far scattare di nuovo una notifica già arrivata (ADR-0029).
   */
  replacePending(
    input: NotificationRequestInput,
    tx?: NotificationCommandDb,
  ): Promise<Result<ScheduledNotification | null>>;
  /** Cancella la richiesta pendente della `dedupKey`, senza toccare le notifiche attive. */
  cancelPending(input: CancelPendingInput, tx?: NotificationCommandDb): Promise<Result<number>>;
  /** Offset di default del destinatario, per calcolare `triggerAt`. */
  reminderDefaults(recipientId: string, tx?: NotificationCommandDb): Promise<ReminderDefaults>;
}
