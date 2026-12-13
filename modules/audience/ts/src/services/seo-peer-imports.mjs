// The import of the optional peer `secrets`, with a literal specifier, for the search console
// credentials. The file is plain JavaScript, so the compiler of a project without the peer does
// not read the specifier.
export const importSecrets = () => import('@launchwrighthq/secrets');
