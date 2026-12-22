import { col, table } from '@launchwrighthq/db';

export const notes = table('demo', 'notes', { id: col.id(), tenantId: col.tenantId(), title: col.text() });
export const pages = table('demo', 'pages', { id: col.id(), tenantId: col.tenantId(), noteId: col.text() });
export const words = table('demo', 'words', { id: col.id(), title: col.text() });
export const locked = table('demo', 'locked', { id: col.id(), tenantId: col.tenantId() }, { tenant: true });
