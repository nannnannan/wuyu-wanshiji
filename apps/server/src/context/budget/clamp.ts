import { DEFAULT_MODEL_WINDOW_TOKENS, usableInputWindow } from '@wuyu/shared';

export interface ClampBudgetInput {
  defaultModelWindowTokens?: number;
  windowTokens?: number;
  modelWindowTokens?: number;
  focusTokens: number;
  maxOutputTokens?: number | undefined;
  fixedUsed?: number;
}

export function clampBudget({
  defaultModelWindowTokens = DEFAULT_MODEL_WINDOW_TOKENS, windowTokens = defaultModelWindowTokens,
  modelWindowTokens, focusTokens, maxOutputTokens, fixedUsed = 0,
}: ClampBudgetInput) {
  const effectiveWindow = usableInputWindow(windowTokens, maxOutputTokens, modelWindowTokens);
  const effectiveFocus = Math.max(0, Math.min(focusTokens, effectiveWindow - fixedUsed));
  return { effectiveWindow, effectiveFocus, ...(maxOutputTokens !== undefined && modelWindowTokens !== undefined && modelWindowTokens < windowTokens ? { clampedTo: effectiveWindow } : {}) };
}
