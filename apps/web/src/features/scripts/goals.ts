import type { ScriptContent } from './api';

// Same limits as the script schema (kept here so the browser does not load the AI package).
export const MAX_GOALS = 6;
const MAX_GOAL_LENGTH = 200;

/** The goals box as typed: one goal per line. Empty lines stay while typing. */
export const goalsFromText = (text: string): string[] =>
  text
    .split('\n')
    .slice(0, MAX_GOALS)
    .map((g) => g.slice(0, MAX_GOAL_LENGTH));

/** What is saved: no empty lines or stray spaces. */
export const cleanGoals = (c: Pick<ScriptContent, 'learningGoals'>): string[] =>
  c.learningGoals.map((g) => g.trim()).filter(Boolean);
