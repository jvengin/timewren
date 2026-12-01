// AI module exports

export {
  type CategorizationInput,
  type CategorizationResult,
  type Client,
  categorizeTask,
  type Project,
} from "./categorizer";
export {
  aiModelFor,
  getAIClient,
  isAIAvailable,
  isAIEnabledForUser,
  isSystemAIConfigured,
} from "./client";
export {
  aiPrioritization,
  type DeferredTask,
  type FocusTask,
  getTodaysFocus,
  type PrioritizationResult,
  type PrioritizationWarning,
  scorePrioritization,
  type TaskForPrioritization,
} from "./prioritizer";
export {
  AIConsentRequiredError,
  type AIContext,
  type AIContextInput,
  AINotConfiguredError,
  type AIProviderKind,
  DEFAULT_MODEL,
} from "./provider";
export {
  buildSafePrompt,
  detectInjectionAttempt,
  sanitizeEmail,
  sanitizeForPrompt,
  sanitizeList,
} from "./sanitize";
export {
  type EmailInput,
  type ParsedTask,
  parseEmailToTask,
  parseTextToTask,
} from "./task-parser";
export {
  calculateAccuracy,
  estimateTaskTime,
  formatEstimate,
  keywordEstimation,
  type TimeBreakdown,
  type TimeEstimationInput,
  type TimeEstimationResult,
} from "./time-estimator";
