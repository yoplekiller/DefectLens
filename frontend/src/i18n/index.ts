/**
 * Minimal i18n seam. Korean is the only shipped locale; UI chrome strings go
 * through t() so an `en` dictionary can be added without touching components.
 * (Phase 1: toolbar/action labels are extracted; long help texts are not yet.)
 */
import { ko, type MessageKey } from "./ko";

type Dict = Record<MessageKey, string>;
const dictionaries: Record<string, Dict> = { ko };
let locale = "ko";

export function setLocale(next: string) {
  if (dictionaries[next]) locale = next;
}

export function t(key: MessageKey, vars?: Record<string, string | number>): string {
  let s = dictionaries[locale][key] ?? key;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.replace(`{${k}}`, String(v));
  return s;
}
