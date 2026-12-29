/** Made by the build, one for each language written in locales/*.ts (vite-languages.ts). */
declare module "virtual:aster-language/*" {
  const strings: Record<string, string | { one?: string; few?: string; many?: string; other: string }>;
  export default strings;
}
