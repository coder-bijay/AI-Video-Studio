'use client';
import { cleanText } from '@avs/api-client';
import { create } from 'zustand';

interface Toast {
  id: number;
  kind: 'success' | 'error' | 'info';
  text: string;
}

interface UIState {
  toasts: Toast[];
  toast: (kind: Toast['kind'], text: string) => void;
  dismiss: (id: number) => void;
}

let seq = 0;
export const useUI = create<UIState>((set) => ({
  toasts: [],
  toast: (kind, text) => {
    const id = ++seq;
    const clean = cleanText(text, kind === 'error' ? undefined : 'Done.');
    // The same message twice in a row (a double click, a retried request) shows once.
    set((s) => (s.toasts.some((t) => t.kind === kind && t.text === clean) ? s : { toasts: [...s.toasts, { id, kind, text: clean }] }));
    setTimeout(() => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), 5000);
  },
  dismiss: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
}));

export const errorText = (e: unknown) => cleanText(e instanceof Error ? e.message : null);
