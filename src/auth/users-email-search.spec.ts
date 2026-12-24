import { AuthService, emailSearchOf } from './auth.service';
import { User } from './entities/user.entity';

// Lets every user through: these specs aren't about suspensions
const allowAll = {
  assertCanUse: () => Promise.resolve(),
  assertCanUseById: () => Promise.resolve(),
} as never;

describe('emailSearchOf', () => {
  it('matches exact ?email= values, as typed', () => {
    const matches = emailSearchOf({ email: 'ada@x.com,ben@x.com' } as never);

    expect(matches('ada@x.com')).toBe(true);
    expect(matches('ben@x.com')).toBe(true);
    expect(matches('Ada@x.com')).toBe(false);
    expect(matches('adaeze@x.com')).toBe(false);
  });

  it('matches emails containing a ?search=email,… term, in any case', () => {
    const matches = emailSearchOf({ search: 'email,ADA' });

    expect(matches('ada@x.com')).toBe(true);
    expect(matches('Adaeze@x.com')).toBe(true);
    expect(matches('ben@x.com')).toBe(false);
  });

  it('ignores searches on other fields', () => {
    const matches = emailSearchOf({ search: 'firstName,ada' });

    expect(matches('ada@x.com')).toBe(false);
  });

  it('matches nothing without an email search', () => {
    expect(emailSearchOf({})('ada@x.com')).toBe(false);
    expect(emailSearchOf({ search: 'email,' })('ada@x.com')).toBe(false);
  });
});

describe('AuthService.findAll emails', () => {
  const VIEWER = 'viewer';
  const user = (id: string, email: string, firstName: string) =>
    Object.assign(new User(), {
      id,
      email,
      firstName,
      lastName: 'Obi',
      phoneNumber: '8012345678',
      role: 'user',
    });

  const list = async (query: object, rows: User[]) => {
    const users = {
      find: jest.fn(() => rows),
      count: jest.fn(() => rows.length),
    };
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
    const result = await service.findAll(query, VIEWER);
    return result.data as Record<string, unknown>[];
  };

  it('shows the email of a user found by exact email, and nothing else private', async () => {
    const [found] = await list({ email: 'ada@x.com' }, [
      user('u-1', 'ada@x.com', 'Ada'),
    ]);

    expect(found).toMatchObject({
      id: 'u-1',
      firstName: 'Ada',
      email: 'ada@x.com',
    });
    expect(found).not.toHaveProperty('phoneNumber');
    expect(found).not.toHaveProperty('role');
  });

  it('shows the emails of users found by partial search', async () => {
    const found = await list({ search: 'email,ada' }, [
      user('u-1', 'ada@x.com', 'Ada'),
      user('u-2', 'Adaeze@x.com', 'Adaeze'),
    ]);

    expect(found.map((u) => u.email)).toEqual(['ada@x.com', 'Adaeze@x.com']);
  });

  it("hides the email of a user matched on another field's search", async () => {
    // search=email,ada-firstName,bo matches ada by email and Bola by name
    const [ada, bola] = await list({ search: 'email,ada-firstName,bo' }, [
      user('u-1', 'ada@x.com', 'Ada'),
      user('u-2', 'bola@x.com', 'Bola'),
    ]);

    expect(ada.email).toBe('ada@x.com');
    expect(bola).not.toHaveProperty('email');
  });

  it('still hides emails in an ordinary list', async () => {
    const found = await list({ limit: '20' }, [
      user('u-1', 'ada@x.com', 'Ada'),
    ]);

    expect(found[0]).not.toHaveProperty('email');
  });

  it('still shows everything on your own entry', async () => {
    const [me] = await list({}, [user(VIEWER, 'me@x.com', 'Me')]);

    expect(me).toMatchObject({ email: 'me@x.com', phoneNumber: '8012345678' });
  });
});
