import { indexStructureDefinitionBundle } from '@medplum/core';
import { readJson } from '@medplum/definitions';
import type { Bundle, CodeSystem, CodeSystemConcept, ValueSet } from '@medplum/fhirtypes';

export interface AllowedCode {
  system: string | undefined;
  code: string;
}

let valueSets: Map<string, ValueSet> | undefined;
let codeSystems: Map<string, CodeSystem> | undefined;
const allowedCodes = new Map<string, AllowedCode[] | undefined>();

/** Loads the official FHIR R4 definitions into memory. Slow once (they are large files), then free. */
export function loadDefinitions(): void {
  if (valueSets) return;
  indexStructureDefinitionBundle(readJson('fhir/r4/profiles-types.json') as Bundle);
  indexStructureDefinitionBundle(readJson('fhir/r4/profiles-resources.json') as Bundle);

  const sets = new Map<string, ValueSet>();
  const systems = new Map<string, CodeSystem>();
  for (const { resource } of (readJson('fhir/r4/valuesets.json') as Bundle).entry ?? []) {
    if (resource?.resourceType === 'ValueSet' && resource.url) sets.set(resource.url, resource);
    if (resource?.resourceType === 'CodeSystem' && resource.url) systems.set(resource.url, resource);
  }
  codeSystems = systems;
  valueSets = sets;
}

/** Every code in a FHIR value set, or undefined if the R4 files do not list them all. */
export function getAllowedCodes(valueSetUrl: string): AllowedCode[] | undefined {
  loadDefinitions();
  const url = valueSetUrl.split('|')[0]!;
  if (!allowedCodes.has(url)) allowedCodes.set(url, expand(url));
  return allowedCodes.get(url);
}

function expand(url: string): AllowedCode[] | undefined {
  const compose = valueSets?.get(url)?.compose;
  if (!compose || compose.exclude) return undefined;

  const codes: AllowedCode[] = [];
  for (const { system, concept, filter, valueSet } of compose.include) {
    if (filter || valueSet) return undefined;
    const concepts = concept ?? flatten(codeSystems?.get(system ?? '')?.concept);
    if (concepts.length === 0) return undefined;
    codes.push(...concepts.map(({ code }) => ({ system, code })));
  }
  return codes;
}

/** Code lists can be nested, e.g. "remission" sits below "inactive". */
function flatten(concepts: CodeSystemConcept[] = []): CodeSystemConcept[] {
  return concepts.flatMap((c) => [c, ...flatten(c.concept)]);
}
