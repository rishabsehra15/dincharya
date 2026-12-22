/**
 * An error as the text the API sends. A validation error names the field and what is wrong with
 * it ("birthDate: not a date of the calendar"), not the validator's own JSON.
 */
export function plainError(err: Error): string {
  const issues = (err as { issues?: Array<{ path: PropertyKey[]; message: string }> }).issues;
  if (err.name !== "ZodError" || !Array.isArray(issues) || issues.length === 0) return err.message;
  const shown = issues
    .slice(0, 3)
    .map((i) => `${i.path.length ? `${i.path.map(String).join(".")}: ` : ""}${i.message}`);
  if (issues.length > 3) shown.push(`and ${issues.length - 3} more`);
  return shown.join("; ");
}
