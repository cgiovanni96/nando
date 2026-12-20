import { getSchema, type Extensions } from "@tiptap/core";
import { TableKit } from "@tiptap/extension-table";
import { StarterKit } from "@tiptap/starter-kit";

import { HEADING_LEVELS, isAllowedLink } from "./attributes";
import { BlockId, Callout, ImageAttachment, Toggle } from "./nodes";

/**
 * Versione dello schema salvata con ogni documento. Aumenta quando un nodo, un
 * mark o un attributo cambia in modo che il codice precedente non lo legga.
 */
export const DOCUMENT_SCHEMA_VERSION = 1;

/**
 * Estensioni che definiscono lo schema v1 (ADR-0016, ADR-0030): l'editor parte
 * da queste, l'api ne ricava lo schema. `wikilink` arriva con M4b.
 */
export const documentExtensions: Extensions = [
  StarterKit.configure({
    heading: { levels: [...HEADING_LEVELS] },
    link: { isAllowedUri: (url) => isAllowedLink(url) },
  }),
  TableKit,
  ImageAttachment,
  Callout,
  Toggle,
  BlockId,
];

export const documentSchema = getSchema(documentExtensions);
