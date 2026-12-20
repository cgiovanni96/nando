import { createDocumentCommands, type DocumentCommandDeps } from "./commands";
import { createDocumentQueries } from "./queries";

export type DocumentModuleDeps = DocumentCommandDeps;

export function createDocumentModule(deps: DocumentModuleDeps) {
  return {
    commands: createDocumentCommands(deps),
    queries: createDocumentQueries({ db: deps.db, ids: deps.ids }),
  };
}

export type DocumentModule = ReturnType<typeof createDocumentModule>;
