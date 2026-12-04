import { ValidationPipe } from '@nestjs/common';

import { CompleteOrderDto } from './complete-order.dto';

describe('CompleteOrderDto', () => {
  // The same options as the app's global pipe
  const pipe = new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
  });
  const validate = (body: object): Promise<unknown> =>
    pipe.transform(body, { type: 'body', metatype: CompleteOrderDto });

  // Only its format is checked here
  const token = 'eyJhbGciOiJIUzI1NiJ9.e30.c2ln';

  it.each([
    ['a token', { token }],
    ['a code', { code: '482913' }],
    ['a code starting with zeros', { code: '000042' }],
    ['both', { token, code: '482913' }],
  ])('takes %s', async (_case, body) => {
    await expect(validate(body)).resolves.toEqual(body);
  });

  it.each([
    ['neither', {}],
    ['an invalid token', { token: 'nope' }],
    ['an invalid token with a code', { token: '', code: '482913' }],
    ['a null code', { code: null }],
    ['an empty code', { code: '' }],
    ['a code sent as a number', { code: 48291 }],
    ['too few digits', { code: '48291' }],
    ['too many digits', { code: '4829130' }],
    ['letters', { code: '48291a' }],
    ['a trailing newline', { code: '482913\n' }],
    ['an invalid code with a token', { token, code: '1' }],
  ])('refuses %s', async (_case, body) => {
    await expect(validate(body)).rejects.toThrow('Bad Request');
  });
});
