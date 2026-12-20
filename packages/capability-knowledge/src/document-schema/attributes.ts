import { z } from "zod";

// Valori ammessi negli attributi dei nodi e dei mark.
//
// Tiptap dichiara quali attributi esistono; qui c'è quali valori valgono. Le
// regole sono le stesse che usano i `parseHTML` dell'editor: un valore che
// l'editor accetta non può essere rifiutato dal salvataggio.

/** Larghezza dell'immagine: 33, 66 e 100% della colonna di testo (ADR-0030). */
export const IMAGE_WIDTHS = ["small", "medium", "full"] as const;

export type ImageWidth = (typeof IMAGE_WIDTHS)[number];

export const HEADING_LEVELS = [1, 2, 3] as const;

const LINK_PROTOCOLS = new Set(["http:", "https:", "mailto:", "tel:"]);

/**
 * `true` per un link relativo o con un protocollo ammesso. Esclude
 * `javascript:` e `data:`: il documento non contiene byte (ADR-0016).
 */
export function isAllowedLink(href: unknown): href is string {
  if (typeof href !== "string" || href.trim() === "") return false;

  try {
    return LINK_PROTOCOLS.has(new URL(href, "https://relative.invalid").protocol);
  } catch {
    return false;
  }
}

export function isAttachmentId(value: unknown): value is string {
  return z.uuid().safeParse(value).success;
}

export function isImageWidth(value: unknown): value is ImageWidth {
  return IMAGE_WIDTHS.some((width) => width === value);
}

/**
 * Attributo HTML delle estensioni Tiptap: senza un `parseHTML` proprio, Tiptap
 * converte «1» in numero e «true» in booleano, e il paste li porta qui.
 */
const htmlAttribute = z.union([z.string(), z.number(), z.boolean()]).nullable().optional();

const blockId = z.uuidv7();
const block = z.strictObject({ blockId });
const none = z.strictObject({});
const cell = block.extend({
  colspan: z.number().int().min(0).optional(),
  rowspan: z.number().int().min(0).optional(),
  colwidth: z.array(z.number().min(0)).nullable().optional(),
  align: z.enum(["left", "center", "right"]).nullable().optional(),
});

/** Attributi per tipo di nodo: le chiavi sono i nodi v1, senza `wikilink`. */
export const nodeAttributes: Record<string, z.ZodObject> = {
  doc: none,
  text: none,
  hardBreak: none,
  paragraph: block,
  heading: block.extend({ level: z.literal(HEADING_LEVELS) }),
  bulletList: block,
  orderedList: block.extend({
    start: z.number().int().nullable().optional(),
    type: htmlAttribute,
  }),
  listItem: block,
  blockquote: block,
  codeBlock: block.extend({ language: z.string().nullable().optional() }),
  horizontalRule: block,
  table: block,
  tableRow: block,
  tableHeader: cell,
  tableCell: cell,
  image: block.extend({
    attachmentId: z.uuid(),
    alt: z.string().nullable().optional(),
    width: z.enum(IMAGE_WIDTHS).optional(),
  }),
  callout: block,
  toggle: block.extend({ summary: z.string().optional() }),
};

export const markAttributes: Record<string, z.ZodObject> = {
  bold: none,
  italic: none,
  underline: none,
  strike: none,
  code: none,
  link: z.strictObject({
    href: z.string().refine(isAllowedLink, { message: "Link non ammesso." }),
    target: htmlAttribute,
    rel: htmlAttribute,
    class: htmlAttribute,
    title: htmlAttribute,
  }),
};

/** Nodi con `blockId`: ogni blocco, a qualunque profondità (ADR-0016). */
export const BLOCK_NODE_TYPES = Object.entries(nodeAttributes)
  .filter(([, attributes]) => "blockId" in attributes.shape)
  .map(([type]) => type);
