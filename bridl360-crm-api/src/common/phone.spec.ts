import { escapeLike, normalizeEmail, normalizePhone } from './phone.js';

describe('normalizePhone', () => {
  it.each([
    ['9876543210', '+919876543210'],
    ['98765 43210', '+919876543210'],
    ['+91-98765-43210', '+919876543210'],
    ['09876543210', '+919876543210'],
    ['919876543210', '+919876543210'], // WhatsApp wa_id
    ['0091 98765 43210', '+919876543210'],
    ['+1 415 555 2671', '+14155552671'],
    ['971501234567', '+971501234567'],
  ])('reads %s as %s', (input, expected) => {
    expect(normalizePhone(input)).toBe(expected);
  });

  it.each(['', '   ', '12345', 'not a number', '+91 98765 4321', null, undefined])('rejects %s', (input) => {
    expect(normalizePhone(input)).toBeNull();
  });
});

describe('normalizeEmail', () => {
  it('trims and lowercases', () => expect(normalizeEmail('  Priya@Example.COM ')).toBe('priya@example.com'));
  it('rejects junk', () => {
    expect(normalizeEmail('priya@')).toBeNull();
    expect(normalizeEmail('a b@c.com')).toBeNull();
  });
});

describe('escapeLike', () => {
  it('escapes wildcards so search text is literal', () => expect(escapeLike('50%_off\\')).toBe('50\\%\\_off\\\\'));
});
