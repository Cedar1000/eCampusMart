/*
 * Creates a staff account for the admin back office. Use it for the first
 * super-admin; after that, staff are invited from the admin app.
 *
 *   npm run staff:create -- --email ada@ecampusmart.com --name "Ada Okafor" --role super_admin
 *
 * Asks for the password without showing it (at least 12 characters). The new
 * account sets up two-factor on its first sign-in. Run the server once first,
 * so the staff table exists.
 */
import 'tsconfig-paths/register';
import * as bcrypt from 'bcryptjs';
import { createInterface } from 'readline';
import { Writable } from 'stream';
import { AppDataSource } from '../src/database/data-source';
import {
  Staff,
  StaffRole,
  StaffStatus,
} from '../src/admin/entities/staff.entity';
import { normalizeEmail } from '../src/auth/normalize-email';

const arg = (name: string) => {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? undefined : process.argv[index + 1];
};

const askHidden = (question: string) =>
  new Promise<string>((resolve) => {
    let muted = false;
    const output = new Writable({
      write(chunk: Buffer, _encoding, done) {
        if (!muted) process.stdout.write(chunk);
        done();
      },
    });
    const rl = createInterface({
      input: process.stdin,
      output,
      terminal: true,
    });

    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write('\n');
      resolve(answer);
    });
    muted = true;
  });

const fail = (message: string): never => {
  console.error(message);
  process.exit(1);
};

async function main() {
  const email = normalizeEmail(arg('email')) as string | undefined;
  const name = arg('name')?.trim();
  const role = arg('role') as StaffRole | undefined;

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    fail('Give --email');
  }
  if (!name) fail('Give --name');
  if (!role || !Object.values(StaffRole).includes(role)) {
    fail(`Give --role, one of: ${Object.values(StaffRole).join(', ')}`);
  }

  const password = await askHidden('Password: ');
  if (password.length < 12) fail('The password must be at least 12 characters');
  if ((await askHidden('Again: ')) !== password) fail('The passwords differ');

  await AppDataSource.initialize();
  const repo = AppDataSource.getRepository(Staff);

  if (await repo.existsBy({ email })) {
    fail(`A staff account for ${email} already exists`);
  }

  const staff = await repo.save(
    repo.create({
      email,
      name,
      role,
      status: StaffStatus.INVITED,
      passwordHash: await bcrypt.hash(password, 12),
    }),
  );

  console.log(`Created ${role} ${email} (${staff.id}).`);
  console.log('They set up two-factor on their first sign-in.');

  await AppDataSource.destroy();
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
