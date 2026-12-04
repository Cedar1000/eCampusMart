// Emails are saved and looked up in lowercase, so Ada@Example.com and
// ada@example.com are one account. Login already lowercases what's typed
export const normalizeEmail = (value: unknown) =>
  typeof value === 'string' ? value.trim().toLowerCase() : value;
