import { createStore } from 'solid-js/store';

export const [session, setSession] = createStore({ user: '' });
