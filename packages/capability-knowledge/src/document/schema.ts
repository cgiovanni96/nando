import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import type { DocumentKind, NoteOwnerType, Sensitivity } from "./domain";

/**
 * Document di Knowledge (ADR-0016, ADR-0030). `spaceId` e `ownerId` puntano al
 * core senza FK: nessuna FK attraversa un pacchetto (ADR-0011). Esistenza e
 * scrivibilità passano dalle porte del modulo.
 */
export const doc = pgTable(
  "doc",
  {
    id: uuid("id").primaryKey(),
    kind: text("kind").$type<DocumentKind>().notNull(),
    title: text("title").notNull(),
    // Pagina senza Space = Inbox. Una nota non ha mai uno Space proprio.
    spaceId: uuid("space_id"),
    ownerType: text("owner_type").$type<NoteOwnerType>(),
    ownerId: uuid("owner_id"),
    // `unknown`: il JSON salvato si legge solo con `readDocumentContent`.
    content: jsonb("content").$type<unknown>().notNull(),
    schemaVersion: integer("schema_version").notNull(),
    sensitivity: text("sensitivity").$type<Sensitivity>().notNull().default("personal"),
    version: integer("version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [
    index("doc_space_id_idx").on(table.spaceId),
    index("doc_deleted_at_idx").on(table.deletedAt),
    // Owner e nota sono uno a uno; una nota nel cestino non occupa il posto.
    uniqueIndex("doc_note_owner_idx")
      .on(table.ownerType, table.ownerId)
      .where(sql`${table.kind} = 'note' and ${table.deletedAt} is null`),
    check(
      "doc_kind_check",
      sql`(${table.kind} = 'page' and ${table.ownerType} is null and ${table.ownerId} is null)
        or (${table.kind} = 'note' and ${table.spaceId} is null and ${table.ownerId} is not null
          and ${table.ownerType} is not null and ${table.ownerType} in ('task', 'space'))`,
    ),
    check(
      "doc_sensitivity_check",
      sql`${table.sensitivity} in ('personal', 'sensitive', 'restricted')`,
    ),
  ],
);

export type DocumentRow = typeof doc.$inferSelect;
