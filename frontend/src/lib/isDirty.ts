export function isDirty<T extends object>(form: T, base: T): boolean {
  return (Object.keys(form) as (keyof T)[]).some((k) => form[k] !== base[k]);
}
