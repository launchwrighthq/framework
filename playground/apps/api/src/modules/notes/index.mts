// The public API of the notes module. Other modules and the app import only this file.
export { notesConfig, notesFlags } from './services/config.mts';
export { addNote, type Note, notesOf, noteTitles, writeNote } from './services/notes.mts';
export { noteTranscript, transcriptTitle } from './services/transcripts.mts';
export { notesPermissions } from './permissions.mts';
export { default as notesProvider } from './providers/notes.provider.mts';
