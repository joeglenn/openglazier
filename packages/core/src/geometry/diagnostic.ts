/** A validation or solve finding; the engine returns these instead of throwing for user input. */
export interface Diagnostic {
  readonly severity: 'error' | 'warning' | 'info';
  readonly code: string; // SCREAMING_SNAKE, stable
  readonly message: string;
  readonly target?: {
    readonly panelId?: string;
    readonly featureIds?: readonly string[];
    readonly measureId?: string;
  };
}
