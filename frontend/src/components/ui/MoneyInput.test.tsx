import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { SUPPORTED_CURRENCIES, parseCurrencyToCents, setActiveCurrency } from '@/lib/currency';
import { MoneyInput } from './MoneyInput';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let form = '';

function Harness({ initial, allowNegative }: { initial: string; allowNegative: boolean }) {
  const [value, setValue] = useState(initial);
  form = value;
  return <MoneyInput value={value} onChange={setValue} allowNegative={allowNegative} />;
}

function mount(initial = '', allowNegative = false): HTMLInputElement {
  act(() => root.render(<Harness initial={initial} allowNegative={allowNegative} />));
  return document.querySelector('input')!;
}

/** Set the DOM value the way the browser does, bypassing React's tracking. */
function edit(input: HTMLInputElement, next: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    setter.call(input, next);
    input.setSelectionRange(next.length, next.length);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

const type = (input: HTMLInputElement, keys: string) => {
  for (const key of keys) edit(input, input.value + key);
};
const backspace = (input: HTMLInputElement) => edit(input, input.value.slice(0, -1));
const shown = (input: HTMLInputElement) => input.value.replace(/\s/g, ' ');

function paste(input: HTMLInputElement, text: string) {
  const event = new Event('paste', { bubbles: true, cancelable: true });
  Object.assign(event, { clipboardData: { getData: () => text } });
  act(() => void input.dispatchEvent(event));
}

beforeEach(() => {
  setActiveCurrency('BRL');
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
});

afterEach(() => {
  act(() => root.unmount());
  setActiveCurrency('BRL');
});

it('fills from the right as digits are typed', () => {
  const input = mount();
  const steps = [...'10000'].map((key) => {
    type(input, key);
    return shown(input);
  });
  expect(steps).toEqual(['R$ 0,01', 'R$ 0,10', 'R$ 1,00', 'R$ 10,00', 'R$ 100,00']);
  expect(parseCurrencyToCents(form)).toBe(10000);
});

it('accepts the amount typed with separators', () => {
  const input = mount();
  type(input, '1.234,56');
  expect(shown(input)).toBe('R$ 1.234,56');
  expect(parseCurrencyToCents(form)).toBe(123456);
});

it('backspace walks back and empties the field', () => {
  const input = mount('0,12');
  backspace(input);
  expect(shown(input)).toBe('R$ 0,01');
  backspace(input);
  expect(input.value).toBe('');
  expect(form).toBe('');
});

it('reads pasted text as a complete amount', () => {
  const input = mount();
  paste(input, '100');
  expect(shown(input)).toBe('R$ 100,00');
  paste(input, 'R$ 1.234,5');
  expect(shown(input)).toBe('R$ 1.234,50');
  paste(input, 'abc');
  expect(shown(input)).toBe('R$ 1.234,50');
});

it('backspace works when the symbol comes after the number', () => {
  setActiveCurrency('EUR');
  const input = mount('1,23');
  expect(shown(input)).toBe('1,23 €');
  backspace(input);
  expect(shown(input)).toBe('0,12 €');
});

it('currencies without cents count whole units', () => {
  setActiveCurrency('JPY');
  const input = mount();
  type(input, '1234');
  expect(parseCurrencyToCents(form)).toBe(123400);
  expect(input.value).toContain('1,234');
});

it('keeps a typed zero, and lets it be erased', () => {
  const input = mount();
  type(input, '0');
  expect(shown(input)).toBe('R$ 0,00');
  expect(form).toBe('0');
  backspace(input);
  expect(form).toBe('');
  type(input, '0,50');
  expect(shown(input)).toBe('R$ 0,50');
});

it('accepts a minus sign only when allowed', () => {
  const balance = mount('', true);
  type(balance, '-5000');
  expect(shown(balance)).toBe('-R$ 50,00');
  expect(parseCurrencyToCents(form)).toBe(-5000);
  type(balance, '-');
  expect(shown(balance)).toBe('R$ 50,00');
  paste(balance, '-1.234,56');
  expect(shown(balance)).toBe('-R$ 1.234,56');
});

it('drops the minus sign by default', () => {
  const input = mount();
  type(input, '-5000');
  expect(shown(input)).toBe('R$ 50,00');
  paste(input, '-10');
  expect(shown(input)).toBe('R$ 10,00');
});

it('the sign button switches the sign without a minus key', () => {
  const input = mount('', true);
  const button = document.querySelector('button')!;
  const press = () => act(() => button.click());
  press();
  type(input, '5000');
  expect(shown(input)).toBe('-R$ 50,00');
  expect(button.getAttribute('aria-pressed')).toBe('true');
  press();
  expect(parseCurrencyToCents(form)).toBe(5000);
  expect(button.getAttribute('aria-pressed')).toBe('false');
});

it('has no sign button when negatives are not allowed', () => {
  mount();
  expect(document.querySelector('button')).toBeNull();
});

it.each(SUPPORTED_CURRENCIES.map((c) => c.code))('types and erases a negative in %s', (code) => {
  setActiveCurrency(code);
  const input = mount('', true);
  type(input, '-12345');
  const typed = parseCurrencyToCents(form);
  expect([-12345, -1234500]).toContain(typed);
  backspace(input);
  expect(parseCurrencyToCents(form)).toBe(typed === -12345 ? -1234 : -123400);
});
