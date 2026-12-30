type Container = Record<string, unknown> | unknown[];

/** "component[0].code" becomes ["component", 0, "code"] */
const parse = (path: string) => path.split(/[.[\]]+/).filter(Boolean).map((key) => (/^\d+$/.test(key) ? Number(key) : key));

export function getAt(value: unknown, path: string): unknown {
  return parse(path).reduce<unknown>((current, key) => (current as Record<string | number, unknown> | undefined)?.[key], value);
}

/** Returns a changed copy. Setting undefined removes the field and any container left empty, because FHIR allows neither. */
export function setAt<T extends object>(value: T, path: string, next: unknown): T {
  return (change(value, parse(path), next) ?? {}) as T;
}

function change(current: unknown, [key, ...rest]: (string | number)[], next: unknown): unknown {
  if (key === undefined) return next;
  const copy: Container = Array.isArray(current) ? [...current] : current ? { ...current } : typeof key === 'number' ? [] : {};
  const child = change((copy as Record<string | number, unknown>)[key], rest, next);

  if (child !== undefined) (copy as Record<string | number, unknown>)[key] = child;
  else if (Array.isArray(copy)) copy.splice(key as number, 1);
  else delete copy[key];
  return Object.keys(copy).length > 0 ? copy : undefined;
}
