import type { Provenance } from '@medplum/fhirtypes';
import { MODEL } from '@/lib/ai/model';

const participant = (code: string, display: string) => ({
  coding: [{ system: 'http://terminology.hl7.org/CodeSystem/provenance-participant-type', code, display }],
});

/** Records that AI made a resource, which person approved it, and which words in the note it came from. */
export function buildProvenance({ target, quote, reviewer, edited }: { target: string; quote: string; reviewer: string; edited: boolean }): Provenance {
  return {
    resourceType: 'Provenance',
    target: [{ reference: target }],
    recorded: new Date().toISOString(),
    activity: { coding: [{ system: 'http://terminology.hl7.org/CodeSystem/v3-DataOperation', code: 'CREATE', display: 'create' }] },
    agent: [
      // FHIR defines "assembler" as a device that extracts data to make something new.
      { type: participant('assembler', 'Assembler'), who: { display: `Claude (${MODEL})` } },
      {
        type: participant('verifier', 'Verifier'),
        ...(edited && { role: [{ text: 'Changed or completed the AI result before approving it' }] }),
        who: { display: reviewer },
      },
    ],
    entity: [{ role: 'source', what: { display: quote } }],
  };
}
