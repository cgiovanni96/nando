import type { Transform } from "@tiptap/pm/transform";

/**
 * Dà un `blockId` nuovo a ogni blocco che non ce l'ha o che ripete quello di un
 * blocco precedente. Restituisce `true` se ha cambiato qualcosa.
 *
 * Lavora su un `Transform`, quindi vale sia per la transazione dell'editor sia
 * per un documento fuori dall'editor (`withBlockIds`).
 */
export function assignBlockIds(transform: Transform, newId: () => string): boolean {
  const seen = new Set<string>();
  const missing: number[] = [];

  transform.doc.descendants((node, position) => {
    if (!("blockId" in node.attrs)) return;

    const blockId: unknown = node.attrs.blockId;

    if (typeof blockId !== "string" || seen.has(blockId)) {
      missing.push(position);
    } else {
      seen.add(blockId);
    }
  });

  for (const position of missing) {
    transform.setNodeAttribute(position, "blockId", newId());
  }

  return missing.length > 0;
}
