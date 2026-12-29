import { join } from "node:path";
import { runnerImport, type Plugin } from "vite";

const NAME = "virtual:aster-language/";

/** Serves "virtual:aster-language/it" and the other four: the strings of one language alone, made from the tables in
 *  src/locales, which keep the five side by side. A window then loads the language it shows and nothing else. */
export function asterLanguages(): Plugin {
  let root = "";
  return {
    name: "aster-languages",
    configResolved(config) { root = config.root; },
    resolveId: (id) => id.startsWith(NAME) ? "\0" + id : undefined,
    async load(id) {
      if (!id.startsWith("\0" + NAME)) return;
      const entry = join(root, "src/locales/built-in.ts");
      const { module, dependencies } = await runnerImport<{ builtInCatalog: (id: string) => Record<string, unknown> }>(
        entry, { configFile: false, root, logLevel: "error" });
      for (const file of [entry, ...dependencies]) this.addWatchFile(file);
      const language = id.slice(NAME.length + 1), strings = module.builtInCatalog(language);
      // An empty language would show English everywhere without a word: the build stops instead.
      if (!Object.keys(strings).length) this.error(`No strings for the language "${language}"`);
      return `export default JSON.parse(${JSON.stringify(JSON.stringify(strings))});`;
    },
  };
}
