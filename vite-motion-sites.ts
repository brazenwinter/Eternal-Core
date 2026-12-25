// Core 3.3.0 (3.2.0 tour, review "Motion", step 3): the build writes, beside each packed script, the table the [motion]
// probe uses to name a long frame's source (src/eternal/look/motionSitesCodec.ts). The build asks for hidden source maps
// only to read them here; the maps themselves are not shipped (they hold the whole source and weigh about 40 MB).
import { promises as fs } from "node:fs";
import { join } from "node:path";
import type { Plugin } from "vite";
import { encodeSites, sitesFromMap } from "./src/eternal/look/motionSitesCodec";

export function coreMotionSites(): Plugin {
  let outDir = "dist";
  const maps: string[] = [];
  return {
    name: "core-motion-sites",
    apply: "build",
    config: () => ({ build: { sourcemap: "hidden" } }),
    configResolved(config) { outDir = join(config.root, config.build.outDir); },
    generateBundle(_options, bundle) {
      for (const item of Object.values(bundle)) {
        if (item.type !== "chunk" || !item.fileName.endsWith(".js")) continue;
        const map = item.map as { sources: string[]; mappings: string } | null | undefined;
        if (map?.mappings) {
          const name = item.fileName.split("/").pop() ?? item.fileName;
          this.emitFile({ type: "asset", fileName: `motion-sites/${name}.txt`, source: encodeSites(sitesFromMap(item.code, map)) });
        }
        maps.push(`${item.fileName}.map`);
        delete bundle[`${item.fileName}.map`];
      }
      for (const key of Object.keys(bundle)) if (key.endsWith(".js.map")) delete bundle[key];
    },
    async writeBundle() {
      // Whatever the bundler wrote anyway is removed: no source map leaves the build.
      await Promise.all(maps.map((file) => fs.rm(join(outDir, file), { force: true })));
    },
  };
}
