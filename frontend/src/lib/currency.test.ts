import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { SUPPORTED_CURRENCIES, parseCurrencyToCents, splitInstallments } from './currency';

it('offers the same currencies as the backend, in the same order', () => {
  // Vitest runs from frontend/, next to backend/.
  const source = readFileSync('../backend/internal/money/currency.go', 'utf8');
  const backend = [...source.matchAll(/\{Code: "(.+?)", Name: "(.+?)", Symbol: "(.+?)"\}/g)].map(
    ([, code, name, symbol]) => ({ code, name, symbol }),
  );
  expect(backend.length).toBeGreaterThan(0);
  expect(SUPPORTED_CURRENCIES).toEqual(backend);
});

it('puts the cents left over in the first installment', () => {
  expect(splitInstallments(10000, 3)).toEqual({ first: 3334, others: 3333 });
  expect(splitInstallments(9000, 3)).toEqual({ first: 3000, others: 3000 });
  expect(splitInstallments(10000, 1)).toEqual({ first: 10000, others: 10000 });
});

it('reads the typographic minus sign', () => {
  expect(parseCurrencyToCents('−R$ 50,00')).toBe(-5000);
});
