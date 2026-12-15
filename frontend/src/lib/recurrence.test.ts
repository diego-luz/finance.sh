import { describe, expect, it } from 'vitest';
import { sumActiveRecurrences } from './recurrence';

describe('sumActiveRecurrences', () => {
  it('soma receitas e despesas em separado e ignora as pausadas', () => {
    expect(
      sumActiveRecurrences([
        { type: 'expense', amount: 150000, active: true },
        { type: 'expense', amount: 3990, active: true },
        { type: 'expense', amount: 99999, active: false },
        { type: 'income', amount: 500000, active: true },
      ]),
    ).toEqual({
      expense: { total: 153990, count: 2 },
      income: { total: 500000, count: 1 },
    });
  });

  it('fica em zero sem recorrências', () => {
    expect(sumActiveRecurrences([])).toEqual({
      expense: { total: 0, count: 0 },
      income: { total: 0, count: 0 },
    });
  });
});
