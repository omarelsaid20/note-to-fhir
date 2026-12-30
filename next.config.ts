import type { NextConfig } from 'next';

const config: NextConfig = {
  // These read the FHIR definition files from their own folder, so they must not be bundled.
  serverExternalPackages: ['@medplum/core', '@medplum/definitions'],
};

export default config;
