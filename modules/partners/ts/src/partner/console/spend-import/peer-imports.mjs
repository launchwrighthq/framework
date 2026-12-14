// The imports of the optional peers of the spend import, with literal specifiers. A literal goes
// through the bundler of the console app, so the app gets one copy of each peer. The file is plain
// JavaScript, so the compiler of a project without a peer does not read the specifier.
export const importTesseract = () => import('tesseract.js');
export const importXlsx = () => import('xlsx');
