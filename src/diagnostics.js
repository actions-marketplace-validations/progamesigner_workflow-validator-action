export function diagnosticLevel(diagnostic) {
  if (diagnostic.severity === 2) return 'warning';
  if (diagnostic.severity === 3 || diagnostic.severity === 4) return 'notice';
  return 'error';
}
