import { describe, expect, it } from 'vitest';
import { mayTakeFrom, onCard } from '../webview-ui/src/cardFocus';

/** When a card that has just come up leaves the keyboard where it is: `cardFocus.ts`. */
describe('taking the keyboard for a card', () => {
  const within = (tagName: string, root: string) => ({ tagName, closest: (selector: string) => (selector === root ? {} : null) });

  it('is refused while something is being typed', () => {
    expect(mayTakeFrom({ tagName: 'TEXTAREA', value: 'and then ' })).toBe(false);
    expect(mayTakeFrom({ tagName: 'INPUT', type: 'search', value: 'lofi' })).toBe(false);
  });

  it('is refused while a menu is open', () => {
    expect(mayTakeFrom(within('DIV', '.pick-popup'))).toBe(false);
  });

  // Space ticks an option of a server's form; on "Allow once" it would approve
  // a command nobody had read.
  it('is refused while another card is being answered', () => {
    expect(mayTakeFrom(within('BUTTON', '.ask'))).toBe(false);
    expect(onCard(within('BUTTON', '.ask'))).toBe(true);
    expect(onCard(within('TEXTAREA', '.composer'))).toBe(false);
    expect(onCard(null)).toBe(false);
  });

  it('is fine from an empty message box, which is where the keyboard rests', () => {
    expect(mayTakeFrom({ tagName: 'TEXTAREA', value: '' })).toBe(true);
    expect(mayTakeFrom({ tagName: 'TEXTAREA', value: '  \n' })).toBe(true);
  });

  it('is fine from a button, a checkbox or nothing at all', () => {
    expect(mayTakeFrom({ tagName: 'BUTTON', value: 'x' })).toBe(true);
    expect(mayTakeFrom({ tagName: 'INPUT', type: 'checkbox', value: 'on' })).toBe(true);
    expect(mayTakeFrom({ tagName: 'BODY' })).toBe(true);
    expect(mayTakeFrom(null)).toBe(true);
  });
});
