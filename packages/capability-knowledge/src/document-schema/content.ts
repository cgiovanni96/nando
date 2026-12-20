import { err, ok, type Result } from "@nando/kernel";
import { Mark, Node } from "@tiptap/pm/model";
import { Transform } from "@tiptap/pm/transform";
import { z } from "zod";

import { markAttributes, nodeAttributes } from "./attributes";
import { assignBlockIds } from "./block-id";
import { documentSchema } from "./extensions";

export type DocumentMarkJson = { type: string; attrs?: Record<string, unknown> };

export type DocumentNodeJson = {
  type: string;
  attrs?: Record<string, unknown>;
  content?: DocumentNodeJson[];
  marks?: DocumentMarkJson[];
  text?: string;
};

/** JSON ProseMirror del documento: l'unica verità (ADR-0016). */
export type DocumentContent = { type: "doc"; content: DocumentNodeJson[] };

/** Un punto del documento che lo schema non accetta, col percorso nel JSON. */
export type ContentIssue = { path: string; reason: string };

export type ReadDocumentContent = {
  content: DocumentContent;
  /**
   * Nodi, mark (`mark:<tipo>`) e attributi (`<tipo>.<attributo>`) salvati ma
   * sconosciuti a questo schema, quindi tolti da `content`. Vuoto = intatto.
   */
  dropped: string[];
};

const markShape = z.strictObject({
  type: z.string(),
  attrs: z.record(z.string(), z.unknown()).default({}),
});

const nodeShape = z.strictObject({
  type: z.string(),
  attrs: z.record(z.string(), z.unknown()).default({}),
  content: z.array(z.unknown()).default([]),
  marks: z.array(z.unknown()).default([]),
  text: z.string().optional(),
});

function toContent(doc: Node): DocumentContent {
  return doc.toJSON() as DocumentContent;
}

function attributeIssues(
  attributes: z.ZodObject,
  value: Record<string, unknown>,
  path: string,
): ContentIssue[] {
  const parsed = attributes.safeParse(value);
  if (parsed.success) return [];

  return parsed.error.issues.map((issue) => ({
    path: [path, "attrs", ...issue.path.map(String)].join("."),
    reason: issue.message,
  }));
}

function inspectMark(json: unknown, path: string): ContentIssue[] {
  const parsed = markShape.safeParse(json);
  if (!parsed.success) return [{ path, reason: "Mark malformato." }];

  const attributes = markAttributes[parsed.data.type];
  if (!attributes) return [{ path, reason: `Mark sconosciuto: ${parsed.data.type}.` }];

  return attributeIssues(attributes, parsed.data.attrs, path);
}

/** Tipi, attributi e `blockId`: quello che `Node.check()` non controlla. */
function inspectNode(json: unknown, path: string, blockIds: Set<string>): ContentIssue[] {
  const parsed = nodeShape.safeParse(json);
  if (!parsed.success) return [{ path, reason: "Nodo malformato." }];

  const node = parsed.data;
  const attributes = nodeAttributes[node.type];
  if (!attributes) return [{ path, reason: `Nodo sconosciuto: ${node.type}.` }];

  const issues = attributeIssues(attributes, node.attrs, path);
  const { blockId } = node.attrs;

  if (typeof blockId === "string") {
    if (blockIds.has(blockId)) issues.push({ path, reason: "blockId ripetuto." });
    blockIds.add(blockId);
  }

  // Postgres non accetta NUL in un jsonb.
  if (node.text?.includes("\0")) issues.push({ path, reason: "Testo con un carattere NUL." });

  return [
    ...issues,
    ...node.marks.flatMap((mark, index) => inspectMark(mark, `${path}.marks.${index}`)),
    ...node.content.flatMap((child, index) =>
      inspectNode(child, `${path}.content.${index}`, blockIds),
    ),
  ];
}

/**
 * Valida un documento da salvare. È severa: un nodo sconosciuto, un attributo
 * in più o un blocco senza `blockId` rifiutano tutto il documento, così niente
 * si perde in silenzio. Il contenuto restituito ha gli attributi di default.
 */
export function parseDocumentContent(input: unknown): Result<DocumentContent> {
  const issues = inspectNode(input, "doc", new Set());

  if (issues.length === 0) {
    try {
      const doc = Node.fromJSON(documentSchema, input);
      doc.check();

      if (doc.type === documentSchema.topNodeType) return ok(toContent(doc));
      issues.push({ path: "doc", reason: "La radice deve essere un nodo doc." });
    } catch (error) {
      issues.push({ path: "doc", reason: error instanceof Error ? error.message : String(error) });
    }
  }

  return err({
    code: "validation_error",
    message: "Il contenuto del documento non è valido.",
    details: { issues },
  });
}

/** Toglie gli attributi sconosciuti annotandoli in `dropped`. */
function keepKnownAttributes(
  owner: string,
  known: z.ZodObject,
  attrs: Record<string, unknown>,
  dropped: Set<string>,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(attrs).filter(([name]) => {
      if (name in known.shape) return true;
      dropped.add(`${owner}.${name}`);
      return false;
    }),
  );
}

function salvageMarks(marks: readonly unknown[], dropped: Set<string>): readonly Mark[] {
  return Mark.setFrom(
    marks.flatMap((json) => {
      const parsed = markShape.safeParse(json);
      const type = parsed.success ? parsed.data.type : "?";
      const known = markAttributes[type];
      const markType = documentSchema.marks[type];

      if (!parsed.success || !known || !markType) {
        dropped.add(`mark:${type}`);
        return [];
      }

      return [
        markType.create(keepKnownAttributes(`mark:${type}`, known, parsed.data.attrs, dropped)),
      ];
    }),
  );
}

function salvageNode(json: unknown, dropped: Set<string>): Node | null {
  const parsed = nodeShape.safeParse(json);
  const type = parsed.success ? parsed.data.type : "?";
  const known = nodeAttributes[type];
  const nodeType = documentSchema.nodes[type];

  if (!parsed.success || !known || !nodeType) {
    dropped.add(type);
    return null;
  }

  const marks = salvageMarks(parsed.data.marks, dropped);

  if (nodeType.isText) {
    return parsed.data.text ? documentSchema.text(parsed.data.text, marks) : null;
  }

  const children = parsed.data.content.flatMap((child) => salvageNode(child, dropped) ?? []);
  const attrs = keepKnownAttributes(type, known, parsed.data.attrs, dropped);

  // Un contenitore rimasto vuoto si riempie col minimo che lo schema chiede;
  // se non basta, cade anche lui.
  const node = nodeType.createAndFill(attrs, children, marks);
  if (!node) dropped.add(type);

  return node;
}

/**
 * Legge un documento salvato. È tollerante: quello che lo schema non conosce si
 * toglie e si elenca in `dropped`, mai in silenzio (ADR-0016, invariante 7). Il
 * dato salvato non cambia.
 */
export function readDocumentContent(stored: unknown, newId: () => string): ReadDocumentContent {
  const parsed = parseDocumentContent(stored);
  if (parsed.ok) return { content: parsed.value, dropped: [] };

  const dropped = new Set<string>();
  const doc = salvageNode(stored, dropped);

  if (!doc || doc.type !== documentSchema.topNodeType) {
    return { content: emptyDocumentContent(newId), dropped: [...dropped, "doc"] };
  }

  return { content: withBlockIds(toContent(doc), newId), dropped: [...dropped] };
}

/** Completa i `blockId` mancanti o ripetuti di un documento fuori dall'editor. */
export function withBlockIds(content: DocumentContent, newId: () => string): DocumentContent {
  const transform = new Transform(Node.fromJSON(documentSchema, content));
  assignBlockIds(transform, newId);

  return toContent(transform.doc);
}

/** Documento nuovo: un paragrafo vuoto. */
export function emptyDocumentContent(newId: () => string): DocumentContent {
  return { type: "doc", content: [{ type: "paragraph", attrs: { blockId: newId() } }] };
}
