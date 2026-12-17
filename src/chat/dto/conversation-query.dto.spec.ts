import { BadRequestException, ValidationPipe } from '@nestjs/common';

import { ConversationQueryDto } from './conversation-query.dto';

// Same options as the global pipe in main.ts
const pipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
});

const validate = (value: object) =>
  pipe.transform(value, { type: 'query', metatype: ConversationQueryDto });

describe('GET /chat/conversations/:participantId query', () => {
  it('accepts a search with paging and sorting', async () => {
    await expect(
      validate({
        search: 'collins',
        page: '2',
        limit: '5',
        sort: 'desc-updatedAt',
        relations: 'lastMessage',
      }),
    ).resolves.toMatchObject({ search: 'collins', limit: '5' });
  });

  it.each([
    [{ foo: 'bar' }, 'property foo should not exist'],
    [{ participants: 'x' }, 'property participants should not exist'],
    [{ limit: 'ten' }, 'limit must be a whole number from 1'],
    [{ page: '0' }, 'page must be a whole number from 1'],
    [{ sort: 'desc-password' }, 'sort must be one of the following values'],
    [
      { search: 'a'.repeat(101) },
      'search must be shorter than or equal to 100',
    ],
  ])('400s %j', async (query, message) => {
    const error: unknown = await validate(query).catch(
      (e: BadRequestException) => e,
    );

    expect(error).toBeInstanceOf(BadRequestException);
    expect(
      (
        (error as BadRequestException).getResponse() as { message: string[] }
      ).message.join(' '),
    ).toContain(message);
  });
});
