// The import of the optional peer `llm`, with a literal specifier. A literal goes through the
// loader of the caller (tsx, Vite or a bundler), so the app gets one copy of the peer. The file is
// plain JavaScript, so the compiler of a project without `llm` does not read the specifier.
export const importLlm = () => import('@launchwrighthq/llm');
