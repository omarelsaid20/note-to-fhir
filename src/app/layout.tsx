import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import './globals.css';

export const metadata: Metadata = { title: 'Clinical Note to FHIR' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        {children}
        <footer>
          <p>Demo for invented data. It gives no medical advice.</p>
          <p>
            This product uses publicly available data from the U.S. National Library of Medicine (NLM). NLM is not
            responsible for the product and does not endorse it.
          </p>
          <p>
            This material contains content from <a href="https://loinc.org">LOINC</a>. LOINC is copyright Regenstrief
            Institute, Inc. and the LOINC Committee and is available at no cost under the{' '}
            <a href="https://loinc.org/license">LOINC license</a>.
          </p>
        </footer>
      </body>
    </html>
  );
}
