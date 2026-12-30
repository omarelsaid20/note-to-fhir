import { crawlTypedValue, OperationOutcomeError, validateResource } from '@medplum/core';
import type { CodeableConcept, Coding, OperationOutcomeIssue, Resource } from '@medplum/fhirtypes';
import { type AllowedCode, getAllowedCodes, loadDefinitions } from './definitions';
import { RESOURCE_TYPES } from './resource-types';

/**
 * Checks a resource against FHIR R4 and returns every problem found. An empty list means valid.
 *
 * Medplum's validateResource checks structure: required fields, unknown fields, types and rules
 * between fields. It does not check allowed codes or empty text (""), so those checks are added here.
 */
export function checkResource(resource: unknown): OperationOutcomeIssue[] {
  if (!isV1Resource(resource)) {
    return [problem('resourceType', `resourceType must be one of: ${RESOURCE_TYPES.join(', ')}`)];
  }
  loadDefinitions();
  return [
    ...checkStructure(resource),
    ...checkAllowedCodes(resource),
    ...checkEmptyText(resource, resource.resourceType),
    ...checkConditionName(resource),
  ];
}

function isV1Resource(value: unknown): value is Resource {
  const type = (value as Partial<Resource> | null | undefined)?.resourceType;
  return RESOURCE_TYPES.some((allowed) => allowed === type);
}

function checkStructure(resource: Resource): OperationOutcomeIssue[] {
  try {
    // Medplum only warns about two values at once or a link to the wrong type. FHIR allows neither.
    return validateResource(resource).map((issue) => ({ ...issue, severity: 'error' }));
  } catch (error) {
    if (error instanceof OperationOutcomeError) return error.outcome.issue;
    throw error;
  }
}

/** Fields that FHIR limits to a fixed list ("required binding"), such as status. */
function checkAllowedCodes(resource: Resource): OperationOutcomeIssue[] {
  const issues: OperationOutcomeIssue[] = [];
  crawlTypedValue(
    { type: resource.resourceType, value: resource },
    {
      visitProperty(_parent, key, _path, propertyValues, schema) {
        const binding = schema.elements[key]?.binding;
        if (binding?.strength !== 'required' || !binding.valueSet) return;

        for (const { value, path } of propertyValues.flat()) {
          if (value === undefined || value === null) continue;
          const allowed = getAllowedCodes(binding.valueSet);
          if (!allowed) {
            issues.push({ ...problem(path, 'This code could not be checked: its list is not in the FHIR R4 files'), severity: 'warning' });
            continue;
          }
          const message = checkCode(value, allowed);
          if (message) issues.push(problem(path, message, 'code-invalid'));
        }
      },
    },
    { initialPath: resource.resourceType, skipMissingProperties: true },
  );
  return issues;
}

function checkCode(value: string | Coding | CodeableConcept, allowed: AllowedCode[]): string | undefined {
  const useOneOf = `Use one of: ${allowed.map((a) => a.code).join(', ')}`;
  if (typeof value === 'string') {
    return allowed.some((a) => a.code === value) ? undefined : `"${value}" is not an allowed value. ${useOneOf}`;
  }
  const codings = 'coding' in value ? (value.coding ?? []) : 'code' in value ? [value as Coding] : [];
  if (codings.length === 0) return `This field needs a code, not only text. ${useOneOf}`;
  if (codings.some((c) => allowed.some((a) => a.code === c.code && a.system === c.system))) return undefined;
  return `"${codings.map((c) => c.code).join('", "')}" is not an allowed value from the FHIR list. ${useOneOf}`;
}

/** Our own rule: FHIR allows a Condition that does not say what the condition is. */
function checkConditionName(resource: Resource): OperationOutcomeIssue[] {
  return resource.resourceType === 'Condition' && !resource.code ? [problem('Condition.code', 'A condition needs a name', 'required')] : [];
}

function checkEmptyText(value: unknown, path: string): OperationOutcomeIssue[] {
  if (typeof value === 'string') return value === '' ? [problem(path, 'Text must not be empty')] : [];
  if (Array.isArray(value)) return value.flatMap((item, i) => checkEmptyText(item, `${path}[${i}]`));
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([key, child]) => checkEmptyText(child, `${path}.${key}`));
  }
  return [];
}

function problem(path: string, text: string, code: OperationOutcomeIssue['code'] = 'structure'): OperationOutcomeIssue {
  return { severity: 'error', code, details: { text }, expression: [path] };
}
