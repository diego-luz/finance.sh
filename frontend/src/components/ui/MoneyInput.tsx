import { forwardRef, type ChangeEvent, type ClipboardEvent } from 'react';
import {
  centsToInput,
  digitsToCents,
  formatCurrency,
  parseCurrencyToCents,
} from '@/lib/currency';
import { Input, type InputProps } from './Input';

interface MoneyInputProps
  extends Omit<InputProps, 'value' | 'onChange' | 'onPaste' | 'type' | 'inputMode' | 'rightAddon'> {
  /** Plain decimal string ("1234,56"), as produced by `centsToInput`; '' when empty. */
  value: string;
  onChange: (value: string) => void;
  /**
   * Accept a minus sign, typed at either end (typing it again removes it), and
   * show a sign button: phones' decimal keypads have no minus key.
   */
  allowNegative?: boolean;
}

/**
 * Currency field that formats while typing: digits enter from the right, so
 * both "10000" and "100,00" end up as "R$ 100,00". Pasted text is read as a
 * complete amount instead ("100" -> "R$ 100,00").
 */
export const MoneyInput = forwardRef<HTMLInputElement, MoneyInputProps>(
  ({ value, onChange, allowNegative = false, placeholder, ...props }, ref) => {
    const cents = parseCurrencyToCents(value);
    // '' is an empty field, '0' a typed zero and '-' a sign waiting for digits.
    const display = value === '' || value === '-' ? value : formatCurrency(cents);

    const handleChange = (e: ChangeEvent<HTMLInputElement>) => {
      const raw = e.target.value;
      let digits = raw.replace(/\D/g, '');
      // With a trailing symbol ("1,23 €"), backspace at the end only removes
      // the symbol; the user means the last digit.
      const erasedSuffix =
        raw.length < display.length &&
        e.target.selectionStart === raw.length &&
        digits === display.replace(/\D/g, '');
      if (erasedSuffix) digits = digits.slice(0, -1);

      const negative = allowNegative && (raw.match(/[-−]/g) ?? []).length % 2 === 1;
      const typed = digitsToCents(digits);
      if (typed !== 0) onChange(centsToInput(negative ? -typed : typed));
      // Erasing down to zero empties the field, while typing "0" keeps a zero.
      else if (digits === '' || display.startsWith(raw)) onChange(raw === '-' && negative ? '-' : '');
      else onChange('0');
    };

    const handlePaste = (e: ClipboardEvent<HTMLInputElement>) => {
      e.preventDefault();
      const parsed = parseCurrencyToCents(e.clipboardData.getData('text'));
      const pasted = allowNegative ? parsed : Math.abs(parsed);
      // Ignore text without an amount, or one too large to represent exactly.
      if (pasted !== 0 && Number.isSafeInteger(pasted)) onChange(centsToInput(pasted));
    };

    const toggleSign = () => {
      if (value.startsWith('-')) onChange(value.slice(1));
      else if (value !== '0') onChange(`-${value}`);
    };

    return (
      <Input
        ref={ref}
        inputMode="decimal"
        autoComplete="off"
        placeholder={placeholder ?? formatCurrency(0)}
        rightAddon={
          allowNegative && (
            <button
              type="button"
              aria-label="Valor negativo"
              aria-pressed={value.startsWith('-')}
              // Keep the focus, and the phone's keypad, on the field.
              onMouseDown={(e) => e.preventDefault()}
              onClick={toggleSign}
              className="rounded-md px-1.5 py-1 text-sm font-medium text-gray-500 transition hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-ink-elevated"
            >
              +/−
            </button>
          )
        }
        {...props}
        value={display}
        onChange={handleChange}
        onPaste={handlePaste}
      />
    );
  },
);
MoneyInput.displayName = 'MoneyInput';
