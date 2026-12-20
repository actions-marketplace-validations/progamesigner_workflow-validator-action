export type Level = 'error' | 'warning' | 'notice';

export function diagnosticLevel(diagnostic: { severity?: number }): Level {
  if (diagnostic.severity === 2) return 'warning';
  if (diagnostic.severity === 3 || diagnostic.severity === 4) return 'notice';
  return 'error';
}
