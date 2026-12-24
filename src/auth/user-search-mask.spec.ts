import { AuthService, maskEmail } from './auth.service';
import { User } from './entities/user.entity';

// Lets every user through: these specs aren't about suspensions
const allowAll = {
  assertCanUse: () => Promise.resolve(),
  assertCanUseById: () => Promise.resolve(),
} as never;

describe('maskEmail', () => {
  it.each([
    ['tirzah@gmail.com', 'ti•••@gmail.com'],
    ['ab@x.com', 'a•••@x.com'],
    ['abc@x.com', 'a•••@x.com'],
    ['abcd@x.com', 'ab•••@x.com'],
    ['a@b.co', 'a•••@b.co'],
    ['first.last@uniport.edu.ng', 'fi•••@uniport.edu.ng'],
  ])('%s -> %s', (email, masked) => {
    expect(maskEmail(email)).toBe(masked);
  });

  it('shows nothing of an address without a local part', () => {
    expect(maskEmail('@x.com')).toBe('•••');
    expect(maskEmail('nonsense')).toBe('•••');
  });
});

describe('GET /auth/users/search', () => {
  const search = async (rows: Partial<User>[]) => {
    const builder: Record<string, jest.Mock> = {};
    for (const method of ['where', 'andWhere', 'select', 'orderBy', 'take']) {
      builder[method] = jest.fn(() => builder);
    }
    builder.getMany = jest.fn(() =>
      rows.map((row) => Object.assign(new User(), row)),
    );
    const users = { createQueryBuilder: () => builder };
    const unused = {} as never;
    const service = new AuthService(
      users as never,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
      allowAll,
    );
    const result = await service.searchUsers('tirzah');
    return { data: result.data as Record<string, unknown>[], builder };
  };

  it('adds a masked email so people with the same name can be told apart', async () => {
    const { data } = await search([
      {
        id: 'u-1',
        firstName: 'Tirzah',
        lastName: 'Daniel',
        email: 'tirzah@gmail.com',
      },
      {
        id: 'u-2',
        firstName: 'Tirzah',
        lastName: 'Daniel',
        email: 'td@yahoo.com',
      },
    ]);

    expect(data.map((user) => user.maskedEmail)).toEqual([
      'ti•••@gmail.com',
      't•••@yahoo.com',
    ]);
  });

  it('never returns the full email or phone number', async () => {
    const { data } = await search([
      {
        id: 'u-1',
        firstName: 'Tirzah',
        email: 'tirzah@gmail.com',
        phoneNumber: '8012345678',
        countryCode: '+234',
      },
    ]);

    expect(data[0]).not.toHaveProperty('email');
    expect(data[0]).not.toHaveProperty('phoneNumber');
    expect(JSON.stringify(data)).not.toContain('tirzah@gmail.com');
  });
});
