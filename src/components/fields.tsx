'use client';

import { type ReactNode, useId, useState } from 'react';
import type { Option } from '@/lib/review/options';

interface Messages {
  /** Things to look at. They do not block saving. */
  hints?: string[];
  /** FHIR errors. They block saving. */
  errors?: string[];
}

interface FieldProps extends Messages {
  label: string;
  className?: string;
  children: (input: { id: string; 'aria-describedby': string | undefined; 'aria-invalid': boolean | undefined }) => ReactNode;
}

export function Field({ label, hints = [], errors = [], className = '', children }: FieldProps) {
  const id = useId();
  const messages = [...errors.map((text) => ({ text, kind: 'error' })), ...hints.map((text) => ({ text, kind: 'hint' }))];
  return (
    <div className={`field ${className}`}>
      <label htmlFor={id}>{label}</label>
      {children({ id, 'aria-describedby': messages.length ? `${id}-m` : undefined, 'aria-invalid': errors.length > 0 || undefined })}
      {messages.length > 0 && (
        <div id={`${id}-m`}>
          {messages.map(({ text, kind }) => (
            <p key={text} className={kind}>
              {text}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}

interface InputProps<T> extends Messages {
  label: string;
  value: T | undefined;
  onChange: (value: T | undefined) => void;
  className?: string;
  disabled?: boolean;
}

export function TextField({ label, value, onChange, disabled, ...rest }: InputProps<string>) {
  return (
    <Field label={label} {...rest}>
      {(input) => <input {...input} type="text" value={value ?? ''} disabled={disabled} onChange={(e) => onChange(e.target.value || undefined)} />}
    </Field>
  );
}

export function DateField({ label, value, onChange, ...rest }: InputProps<string>) {
  return (
    <Field label={label} {...rest}>
      {(input) => <input {...input} type="date" value={value ?? ''} onChange={(e) => onChange(e.target.value || undefined)} />}
    </Field>
  );
}

/** Text that is not a number is passed on as it is, so the FHIR check refuses it instead of it being lost. */
const parseNumber = (text: string): number | string | undefined =>
  text.trim() === '' ? undefined : /^-?\d+(\.\d+)?$/.test(text.trim()) ? Number(text) : text;

/** A text box, because scrolling over a real number input can change its value unnoticed. */
export function NumberField({ label, value, onChange, ...rest }: InputProps<number | string>) {
  const [typed, setTyped] = useState('');
  // Keep what was typed ("7.0") while it still means the same number, so typing 7.05 works.
  const shown = parseNumber(typed) === value ? typed : String(value ?? '');
  return (
    <Field label={label} {...rest}>
      {(input) => (
        <input
          {...input}
          type="text"
          inputMode="decimal"
          value={shown}
          onChange={(e) => {
            setTyped(e.target.value);
            onChange(parseNumber(e.target.value));
          }}
        />
      )}
    </Field>
  );
}

export function SelectField({ label, value, onChange, options, empty = 'Not set', ...rest }: InputProps<string> & { options: Option[]; empty?: string }) {
  return (
    <Field label={label} {...rest}>
      {(input) => (
        <select {...input} value={value ?? ''} onChange={(e) => onChange(e.target.value || undefined)}>
          <option value="">{empty}</option>
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}
