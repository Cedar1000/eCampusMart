/* eslint-disable @typescript-eslint/no-unsafe-assignment */
import {
  Injectable,
  ConflictException,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
  UnauthorizedException,
  BadGatewayException,
} from '@nestjs/common';
import { KYC_USER_FIELDS, toKycSummary } from 'src/kyc/kyc.constants';

import { InjectRepository } from '@nestjs/typeorm';
import {
  DataSource,
  Brackets,
  In,
  MoreThan,
  QueryFailedError,
  Repository,
} from 'typeorm';

import * as bcrypt from 'bcryptjs';
import * as crypto from 'crypto';

import { toPublicUser, User } from './entities/user.entity';

import IQuery from 'interfaces/query.Interface';

import { SignUpDto } from './dto/signup.dto';
import { EmailLoginDto, PhoneNumberLoginDto } from './dto/login.dto';
import { UpdateRoleDto } from './dto/user-role.dto';

import { signToken, refreshAccessToken } from 'utils/signToken';
import { PushToken } from 'src/notification/entities/push-token.entity';
import { SuspensionService } from 'src/suspension/suspension.service';
import { ChatGateway } from 'src/chat/chat.gateway';

import * as factory from 'utils/handlerFactory';
import { SendOtpDto } from './dto/send-otp.dto';
import { CreatePasswordDto } from './dto/create-password.dto';

import {
  generateRandomNumber,
  toOtpString,
} from 'utils/generate-random-number';
import { UpdateUserDto } from './dto/update-user.dto';
// import { sendOtpEmail } from 'src/email-templates/send-otp-email';
import { sendTemplate } from 'utils/sendEmail';
import {
  emailChangeCodeEmail,
  emailChangedEmail,
  verificationCodeEmail,
  welcomeEmail,
} from 'src/emails';
import { WalletService } from 'src/wallet/wallet.service';
import { ProductStoreService } from 'src/product-store/product-store.service';
import { ServiceStoreService } from 'src/service-store/service-store.service';
import { Wallet } from 'src/wallet/entities/wallet.entity';
import { Product } from 'src/product/entities/product.entity';
import { ProductStore } from 'src/product-store/entities/product-store.entity';
import { Service } from 'src/service/entities/service.entity';
import { ServiceStore } from 'src/service-store/entities/service-store.entity';
import { ClerkProfile, ClerkService } from './clerk.service';
import { Housing } from 'src/housing/entities/housing.entity';
import { ProductStatus } from 'src/product/enums/product-status.enum';
import { ServiceStatus } from 'src/service/enums/service-status.enum';
import { HousingStatus } from 'src/housing/enums/housing-status.enum';
import sendSms from 'utils/sendSms';
import {
  createPaystackCustomer,
  getPaystackCustomer,
  validatePaystackCustomer,
} from 'utils/paystack';
import { VerifyBvnDto } from './dto/verify-bvn.dto';

const MAX_OTP_ATTEMPTS = 5;
const EMAIL_CHANGE_OTP_MINUTES = 10;

// The user fields login responses carry
const LOGIN_USER_FIELDS: (keyof User)[] = [
  'id',
  'firstName',
  'lastName',
  'email',
  'isActive',
  'phoneNumber',
  'countryCode',
  'emailVerified',
  'campusId',
  'photo',
];

const hashOtp = (userId: string, otp: number | string) =>
  crypto.createHash('sha256').update(`${userId}:${otp}`).digest('hex');

// Whether an email matches what a user list query searched for: one of the
// ?email= values exactly, or contains a ?search=email,<term> term in any case
// (the same matching the list uses). Matches nothing when the query didn't
// search by email
// "tirzah@gmail.com" -> "ti•••@gmail.com". Keeps 2 characters of the part
// before @, or 1 when that part has 3 or fewer, and the whole domain
export const maskEmail = (email: string) => {
  const at = email.lastIndexOf('@');
  if (at <= 0) return '•••';

  const local = email.slice(0, at);
  const kept = local.slice(0, local.length <= 3 ? 1 : 2);

  return `${kept}•••${email.slice(at)}`;
};

export const emailSearchOf = (query: Partial<IQuery>) => {
  // Filters on any column arrive as extra query keys
  const { email } = query as { email?: unknown };
  const exact = typeof email === 'string' ? email.split(',') : [];
  const partial = (query.search ?? '')
    .split('-')
    .map((part) => part.split(','))
    .filter(([field, term]) => field === 'email' && !!term)
    .map(([, term]) => term.toLowerCase());

  return (value: string) =>
    exact.includes(value) ||
    partial.some((term) => value.toLowerCase().includes(term));
};

@Injectable()
export class AuthService {
  constructor(
    @InjectRepository(User) private userRepo: Repository<User>,

    @InjectRepository(Product) private productRepo: Repository<Product>,

    @InjectRepository(ProductStore)
    private productStoreRepo: Repository<ProductStore>,

    @InjectRepository(Service) private serviceRepo: Repository<Service>,

    @InjectRepository(ServiceStore)
    private serviceStoreRepo: Repository<ServiceStore>,

    private readonly walletService: WalletService,
    private readonly productStoreService: ProductStoreService,
    private readonly serviceStoreService: ServiceStoreService,
    private readonly clerkService: ClerkService,
    private readonly dataSource: DataSource,

    @InjectRepository(PushToken)
    private pushTokenRepo: Repository<PushToken>,

    private readonly chatGateway: ChatGateway,
    private readonly suspensionService: SuspensionService,
  ) {}

  // Tokens carry the user's current tokenVersion, so they work until they log out
  // A suspended or banned user gets 403 instead (every sign-in path comes here)
  private async signTokensFor(userId: string) {
    await this.suspensionService.assertCanUseById(userId);
    return signToken(userId, (await this.tokenVersionOf(userId)) ?? 0);
  }

  // Null if the user doesn't exist
  private async tokenVersionOf(userId: string) {
    const user = await this.userRepo.findOne({
      where: { id: userId },
      select: ['id', 'tokenVersion'],
    });

    return user ? (user.tokenVersion ?? 0) : null;
  }

  // Logs the user out everywhere: every access and refresh token they've been
  // given stops working, their chat sockets are closed, and their phones stop
  // getting push notifications until they sign in again
  async logout(userId: string) {
    await this.userRepo.increment({ id: userId }, 'tokenVersion', 1);
    await this.pushTokenRepo.delete({ userId });
    this.chatGateway.disconnectUser(userId);

    return { status: 'success', message: 'Logged out on all devices' };
  }

  async signUp(signUpDto: SignUpDto) {
    const { email, lastName, firstName, phoneNumber, countryCode } = signUpDto;

    await this.removeUnverifiedAccounts(email, phoneNumber, countryCode);

    //check email
    const emailCheck = await this.userRepo.findOne({
      where: { email },
    });

    if (emailCheck) {
      throw new ConflictException('a user already exists with that email');
    }

    const payload = {
      email,
      firstName,
      lastName,
      phoneNumber,
      countryCode,
    };

    const result = await factory.createOne(this.userRepo, payload);

    const user: User = result.data;

    await this.walletService.createForUser(user.id);

    await this.sendOtp({ email });

    return { status: 'success', data: user };
  }

  async createPassword(
    resetToken: string,
    createPasswordDto: CreatePasswordDto,
  ) {
    const { password } = createPasswordDto;

    const hashedToken = crypto
      .createHash('sha256')
      .update(resetToken)
      .digest('hex');

    const user = await this.userRepo.findOne({
      where: {
        passwordResetToken: hashedToken,
        passwordResetTokenExpires: MoreThan(new Date()),
      },
      select: ['id', 'email', 'password'],
    });

    if (!user) {
      throw new BadRequestException('Token is invalid or has expired');
    }

    if (user.password) {
      throw new BadRequestException('Password has already been created');
    }

    const passwordHash = await bcrypt.hash(password, 12);
    const passwordChangedAt = new Date(Date.now() - 1000).toISOString();

    await this.userRepo.update(
      { id: user.id },
      {
        password: passwordHash,
        passwordChangedAt,
        passwordResetToken: null,
        passwordResetTokenExpires: null,
      },
    );

    const { token, refreshToken } = await this.signTokensFor(user.id);

    return {
      status: 'success',
      token,
      refreshToken,
      message: 'Password Created Successfully!',
    };
  }

  async verifyOtp(otp: number | string, email: string) {
    //find user with email gotten from req body
    const user = await this.userRepo.findOne({
      where: { email },
      select: ['email', 'id', 'firstName'],
    });

    // Throw error if user not found
    if (!user) {
      throw new NotFoundException(`Can't find user with email: ${email}`);
    }

    const otpUser = await this.userRepo.findOne({
      where: { email },
      select: ['otp', 'otpExpiration'],
    });

    if (!otpUser) {
      throw new NotFoundException('OTP not found. Please request a new one.');
    }

    if (!(await this.consumeAttempt(user.id, 'otpAttempts'))) {
      await this.userRepo.update({ id: user.id }, { otp: null });

      throw new ForbiddenException(
        'Too many wrong attempts. Please request a new OTP.',
      );
    }

    //compare OTP
    if (toOtpString(otp) !== toOtpString(otpUser.otp)) {
      throw new UnauthorizedException('Invalid OTP!');
    }

    //Check if OTP has expired
    if (otpUser.otpExpiration && new Date(Date.now()) > otpUser.otpExpiration) {
      throw new ForbiddenException('OTP Expired!');
    }

    const resetPasswordToken = crypto.randomBytes(32).toString('hex');
    const passwordResetToken = crypto
      .createHash('sha256')
      .update(resetPasswordToken)
      .digest('hex');

    const passwordResetTokenExpires = new Date(
      Date.now() + 10 * 60 * 1000,
    ).toISOString();

    // Only the first verification (sign-up) counts: password resets also
    // come through here, for accounts that are verified already
    const firstVerification = await this.userRepo.update(
      { id: user.id, emailVerified: false },
      { emailVerified: true },
    );

    await this.userRepo.update(
      { email },
      {
        passwordResetToken,
        passwordResetTokenExpires,
        emailVerified: true,
        otp: null,
        otpAttempts: 0,
      },
    );

    if (firstVerification?.affected) {
      this.sendWelcome(user.email, user.firstName);
    }

    const { token: accessToken, refreshToken } = await this.signTokensFor(
      user.id,
    );

    return {
      status: 'success',
      message: 'Otp verification success!',
      token: accessToken,
      resetPasswordToken,
      refreshToken,
    };
  }

  async login(loginData: EmailLoginDto | PhoneNumberLoginDto) {
    const { payload, password } = loginData;

    // Find User From Database
    const user = await this.userRepo.findOne({
      where: payload,
      select: [...LOGIN_USER_FIELDS, 'password'],
    });

    if (!user) {
      throw new BadRequestException('Email/Number or password is incorrect');
    }

    if (!user.emailVerified) {
      throw new UnauthorizedException('Your email is no verified!');
    }

    if (!user.isActive) {
      throw new UnauthorizedException('Your account is not active!');
    }

    // Google-only accounts have no password to match
    const passwordCheck =
      !!user.password && (await bcrypt.compare(password, user.password));

    // Checks if user does not exists in db and password is incorrect.
    if (!user || !passwordCheck) {
      throw new BadRequestException('Email/Number or password is incorrect');
    }

    const { token: accessToken, refreshToken } = await this.signTokensFor(
      user.id,
    );

    const userClone: Omit<typeof user, 'password' | 'toJSON'> & {
      password?: string | null;
    } = {
      ...user,
    };

    delete userClone.password;
    // eslint-disable-next-line @typescript-eslint/ban-ts-comment
    //@ts-ignore
    delete userClone.companies;

    const { id } = user;

    await this.userRepo.update({ id }, { lastLoggedIn: new Date() });

    return {
      status: 'success',
      token: accessToken,
      refreshToken,
      user: await this.withRelatedAccounts(userClone),
    };
  }

  // Google sign-in through Clerk: finds the account by Clerk id, then by email, else creates it
  async clerkSignIn(token: string) {
    const profile = await this.clerkService.getProfile(token);

    let result: { user: User; isNewUser: boolean };

    try {
      result = await this.findOrCreateClerkUser(profile);
    } catch (error) {
      // Two first sign-ins raced; the other one created or linked the account
      if (!this.isUniqueViolation(error)) throw error;

      result = await this.findOrCreateClerkUser(profile);
    }

    const { user, isNewUser } = result;

    // Google and Apple accounts start verified, so they're welcomed here
    if (isNewUser) this.sendWelcome(user.email, user.firstName);

    if (!user.isActive) {
      throw new UnauthorizedException('Your account is not active!');
    }

    const { token: accessToken, refreshToken } = await this.signTokensFor(
      user.id,
    );

    await this.userRepo.update({ id: user.id }, { lastLoggedIn: new Date() });

    return {
      status: 'success',
      token: accessToken,
      refreshToken,
      isNewUser,
      user: await this.withRelatedAccounts(user),
    };
  }

  // Clerk user deleted: the account stays, but can no longer be reached through it
  async unlinkClerkUser(clerkId: string) {
    await this.userRepo.update({ clerkId }, { clerkId: null });
  }

  // In the background: a failed welcome email mustn't fail the sign-up
  private sendWelcome(email: string, firstName?: string | null) {
    Promise.resolve()
      .then(() =>
        sendTemplate(email, 'Welcome to EcampusMart', welcomeEmail(firstName)),
      )
      .catch((error) => console.error('Welcome email failed', error));
  }

  async getMe(user: User) {
    return {
      status: 'success',
      message: 'Get user successful!',
      user: await this.withRelatedAccounts(user, true),
    };
  }

  async sendOtp(sendOtpDto: SendOtpDto) {
    const { email } = sendOtpDto;
    // Find User From Database
    const user = await this.userRepo.findOne({
      where: { email },
    });

    // Checks if user does not exists in db and password is incorrect
    if (!user) {
      throw new NotFoundException('No user with that email');
    }

    let otp: string;
    let otpExpiration: string;

    //Check if OTP has expired
    if (
      !user.otp ||
      (user.otpExpiration && new Date(Date.now()) > user.otpExpiration)
    ) {
      // A 6-digit code, e.g. "042137". The column is an integer, so it's
      // stored as 42137 and padded back wherever it's shown or compared
      otp = generateRandomNumber(6);
      otpExpiration = new Date(Date.now() + 60 * 2 * 60 * 1000).toISOString();
      await this.userRepo.update(
        { email },
        { otp: Number(otp), otpExpiration, otpAttempts: 0 },
      );
    } else {
      otp = toOtpString(user.otp);
    }

    // New codes last 2 hours (it used to say 10 minutes)
    await sendTemplate(
      user.email,
      'Your EcampusMart verification code',
      verificationCodeEmail(user.firstName, otp, '2 hours'),
    );

    return {
      status: 'success',
      message: 'email sent!',
    };
  }

  async resetPassword(resetToken: string, password: string) {
    const hashedToken = crypto
      .createHash('sha256')
      .update(resetToken)
      .digest('hex');

    // (Get user with resetToken if the token is not yet expired)
    const user = await this.userRepo.findOne({
      where: {
        passwordResetToken: hashedToken,
        passwordResetTokenExpires: MoreThan(new Date()),
      },
      select: ['id', 'email', 'password'],
    });

    if (!user) {
      throw new BadRequestException('Token is invalid or has expired');
    }

    // Google-only accounts set their first password through this flow
    const passwordCheck =
      !!user.password && (await bcrypt.compare(password, user.password));

    // Checks if the current password matches the one in the database
    if (passwordCheck) {
      // Not 401: the app signs the user out on a 401
      throw new BadRequestException(`You can't use your old password`);
    }

    const passwordHash = await bcrypt.hash(password, 12);

    await this.userRepo.update(
      { email: user.email },
      {
        password: passwordHash,
        passwordResetToken: null,
        passwordResetTokenExpires: null,
      },
    );

    // const options = {
    //   subject: 'Your Password Has Been Changed',
    //   text: `Dear ${user.firstName}, Your password was recently changed`,
    //   to: user.email,
    // };

    // await sendEmail(options);

    const { token: accessToken, refreshToken } = await this.signTokensFor(
      user.id,
    );

    return {
      status: 'success',
      token: accessToken,
      refreshToken,
      message: 'Password Reset Successful!',
    };
  }

  async updatePassword(
    currentPassword: string,
    newPassword: string,
    user_id: string,
  ) {
    const user = await this.userRepo.findOne({
      where: { id: user_id },
      select: ['id', 'firstName', 'lastName', 'email', 'password'], // Include the 'password' field
    });

    if (!user) {
      throw new NotFoundException('No user with that id');
    }

    if (!user.password) {
      throw new BadRequestException(
        'You have no password yet, use forgot password to set one',
      );
    }

    const passwordCheck = await bcrypt.compare(currentPassword, user.password);

    // Not 401: the app signs the user out on a 401
    if (!passwordCheck) {
      throw new BadRequestException('Your current password is incorrect');
    }

    const passwordHash = await bcrypt.hash(newPassword, 12);

    await this.userRepo.update({ id: user_id }, { password: passwordHash });

    const { token: accessToken, refreshToken } =
      await this.signTokensFor(user_id);

    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { password, ...safeUser } = user;

    return {
      status: 'success',
      token: accessToken,
      refreshToken,
      user: safeUser,
    };
  }

  async refreshToken(refreshTokenInput: string) {
    let refreshed: Awaited<ReturnType<typeof refreshAccessToken>>;
    try {
      refreshed = await refreshAccessToken(refreshTokenInput);
    } catch {
      throw new UnauthorizedException('Invalid refresh token');
    }
    const { token: newAccessToken, userId, version } = refreshed;

    // Verify user still exists
    const user = await this.userRepo.findOne({ where: { id: userId } });
    if (!user) throw new UnauthorizedException('Invalid refresh token');

    // Before the version check: a suspension ends every session, and the app
    // should get the 403 for its "account suspended" screen
    await this.suspensionService.assertCanUse(user);

    // Logged out since this refresh token was made
    if (version !== (await this.tokenVersionOf(userId))) {
      throw new UnauthorizedException('Invalid refresh token');
    }

    if (!user.isActive) {
      throw new UnauthorizedException('Invalid refresh token');
    }

    return {
      status: 'success',
      token: newAccessToken,
      user: {
        id: user.id,
        firstName: user.firstName,
        lastName: user.lastName,
        email: user.email,
      },
    };
  }

  async getSingleUser(id: string, query: Partial<IQuery>, viewerId: string) {
    const result = await factory.getOne(this.userRepo, id, query);

    return { ...result, data: this.visibleTo(result.data as User, viewerId) };
  }

  async searchUsers(search: string) {
    const term = search.trim();
    if (term.length < 2) {
      throw new BadRequestException(
        'Search must contain at least 2 characters',
      );
    }
    const pattern = `%${term.replace(/[\\%_]/g, '\\$&')}%`;
    const users = await this.userRepo
      .createQueryBuilder('user')
      .where(
        new Brackets((qb) => {
          qb.where('LOWER(user.firstName) LIKE LOWER(:pattern)', { pattern })
            .orWhere('LOWER(user.lastName) LIKE LOWER(:pattern)', { pattern })
            .orWhere(
              "LOWER(CONCAT(user.firstName, ' ', user.lastName)) LIKE LOWER(:pattern)",
              { pattern },
            )
            .orWhere('LOWER(user.email) LIKE LOWER(:pattern)', { pattern })
            .orWhere('user.phoneNumber LIKE :pattern', { pattern })
            .orWhere(
              'CONCAT(user.countryCode, user.phoneNumber) LIKE :pattern',
              {
                pattern,
              },
            );
        }),
      )
      .andWhere('user.isActive = true')
      .select([
        'user.id',
        'user.firstName',
        'user.lastName',
        'user.photo',
        'user.campusId',
        'user.bio',
        'user.ratingsAverage',
        'user.ratingsCount',
        'user.isOnline',
        'user.createdAt',
        'user.email',
      ])
      .orderBy('user.firstName', 'ASC')
      .take(25)
      .getMany();

    // The email is only read to mask it: people with the same name can be told
    // apart without showing anyone's address
    return {
      status: 'success',
      data: users.map((user) => ({
        ...toPublicUser(user),
        maskedEmail: maskEmail(user.email),
      })),
    };
  }

  async requestPhoneChange(
    userId: string,
    phoneNumber: string,
    countryCode: string,
  ) {
    const user = await this.userRepo
      .createQueryBuilder('user')
      .addSelect('user.phoneOtpSentAt')
      .where('user.id = :userId', { userId })
      .getOne();
    if (!user) throw new NotFoundException('User not found');

    const duplicate = await this.userRepo.findOne({
      where: { phoneNumber, countryCode, emailVerified: true },
      select: ['id'],
    });
    if (duplicate && duplicate.id !== userId) {
      throw new ConflictException(
        'A verified account already uses that number',
      );
    }
    if (
      user.phoneOtpSentAt &&
      Date.now() - new Date(user.phoneOtpSentAt).getTime() < 60_000
    ) {
      throw new BadRequestException(
        'Wait a minute before requesting another code',
      );
    }

    const otp = generateRandomNumber(6);
    const otpHash = crypto
      .createHash('sha256')
      .update(`${userId}:${countryCode}:${phoneNumber}:${otp}`)
      .digest('hex');
    await this.userRepo.update(userId, {
      pendingPhoneNumber: phoneNumber,
      pendingCountryCode: countryCode,
      phoneOtpHash: otpHash,
      phoneOtpExpiration: new Date(Date.now() + 10 * 60 * 1000),
      phoneOtpSentAt: new Date(),
      phoneOtpAttempts: 0,
    });

    const destination = `${countryCode.startsWith('+') ? '' : '+'}${countryCode}${phoneNumber}`;
    try {
      await sendSms(
        destination,
        `Your eCampusMart phone change code is ${otp}. It expires in 10 minutes.`,
      );
    } catch {
      await this.userRepo.update(userId, {
        phoneOtpHash: null,
        phoneOtpExpiration: null,
        phoneOtpSentAt: null,
      });
      console.error('Phone change OTP delivery failed');
      throw new BadGatewayException('Could not send verification code');
    }
    return { status: 'success', message: 'Verification code sent' };
  }

  async verifyPhoneChange(userId: string, otp: string | number) {
    const user = await this.userRepo
      .createQueryBuilder('user')
      .addSelect([
        'user.pendingPhoneNumber',
        'user.pendingCountryCode',
        'user.phoneOtpHash',
        'user.phoneOtpExpiration',
        'user.phoneOtpAttempts',
      ])
      .where('user.id = :userId', { userId })
      .getOne();
    if (
      !user ||
      !user.pendingPhoneNumber ||
      !user.pendingCountryCode ||
      !user.phoneOtpHash
    ) {
      throw new BadRequestException('Request a phone verification code first');
    }
    if (!user.phoneOtpExpiration || user.phoneOtpExpiration < new Date()) {
      throw new BadRequestException('Verification code has expired');
    }
    if ((user.phoneOtpAttempts ?? 0) >= MAX_OTP_ATTEMPTS) {
      await this.userRepo.update(userId, { phoneOtpHash: null });
      throw new ForbiddenException(
        'Too many wrong attempts. Request a new code.',
      );
    }
    const expected = crypto
      .createHash('sha256')
      .update(
        `${userId}:${user.pendingCountryCode}:${user.pendingPhoneNumber}:${otp}`,
      )
      .digest('hex');
    if (expected !== user.phoneOtpHash) {
      await this.userRepo.increment({ id: userId }, 'phoneOtpAttempts', 1);
      // Not 401: the app signs the user out on a 401
      throw new BadRequestException('Invalid verification code');
    }

    const duplicate = await this.userRepo.findOne({
      where: {
        phoneNumber: user.pendingPhoneNumber,
        countryCode: user.pendingCountryCode,
        emailVerified: true,
      },
      select: ['id'],
    });
    if (duplicate && duplicate.id !== userId) {
      throw new ConflictException(
        'A verified account already uses that number',
      );
    }
    await this.userRepo.update(userId, {
      phoneNumber: user.pendingPhoneNumber,
      countryCode: user.pendingCountryCode,
      pendingPhoneNumber: null,
      pendingCountryCode: null,
      phoneOtpHash: null,
      phoneOtpExpiration: null,
      phoneOtpAttempts: 0,
      phoneOtpSentAt: null,
    });
    return { status: 'success', message: 'Phone number updated' };
  }

  async verifyBvn(userId: string, payload: VerifyBvnDto) {
    const user = await this.userRepo.findOne({ where: { id: userId } });
    if (!user) throw new NotFoundException('User not found');

    let customerCode = user.paystackCustomerCode;
    if (!customerCode) {
      try {
        const customer = await createPaystackCustomer({
          email: user.email,
          first_name: user.firstName || '',
          last_name: user.lastName || '',
          phone: user.phoneNumber
            ? `${user.countryCode || ''}${user.phoneNumber}`
            : undefined,
        });
        customerCode = String(customer.customer_code || '');
      } catch {
        try {
          const existing = await getPaystackCustomer(user.email);
          customerCode = String(existing.customer_code || '');
        } catch {
          throw new BadGatewayException('Could not create Paystack customer');
        }
      }
      if (!customerCode)
        throw new BadGatewayException('Could not create Paystack customer');
      await this.userRepo.update(userId, {
        paystackCustomerCode: customerCode,
      });
    }

    try {
      await validatePaystackCustomer(customerCode, {
        country: 'NG',
        type: 'bank_account',
        account_number: payload.accountNumber,
        bvn: payload.bvn,
        bank_code: payload.bankCode,
        first_name: user.firstName || '',
        last_name: user.lastName || '',
      });
    } catch {
      console.error('Paystack BVN verification request failed');
      throw new BadGatewayException('Could not start BVN verification');
    }
    await this.userRepo.update(userId, {
      bvnVerificationStatus: 'pending',
      bvnVerificationMessage: null,
    });
    return { status: 'success', data: { status: 'pending' } };
  }

  async getBvnVerificationStatus(userId: string) {
    const user = await this.userRepo.findOne({
      where: { id: userId },
      select: ['id', 'bvnVerificationStatus', 'bvnVerificationMessage'],
    });
    if (!user) throw new NotFoundException('User not found');
    return {
      status: 'success',
      data: {
        status: user.bvnVerificationStatus ?? 'not-started',
        message: user.bvnVerificationMessage ?? null,
      },
    };
  }

  // Also ends every session, like logout: the account's other phones get a 401
  // on their next request, their sockets close and they stop getting pushes
  async deactivateUser(userId: string) {
    const account = await this.userRepo.findOne({
      where: { id: userId },
      select: ['id', 'clerkId'],
    });

    await this.dataSource.transaction(async (manager) => {
      const userResult = await manager.update(
        User,
        { id: userId },
        { isActive: false },
      );

      if (!userResult.affected) {
        throw new NotFoundException(`Can't find user with id: ${userId}`);
      }

      await manager.increment(User, { id: userId }, 'tokenVersion', 1);

      // One at a time: a transaction's queries share one connection
      await manager.update(
        Product,
        { userId },
        { status: ProductStatus.INACTIVE },
      );
      await manager.update(
        Service,
        { ownerId: userId },
        { status: ServiceStatus.INACTIVE },
      );
      await manager.update(
        Housing,
        { userId },
        { status: HousingStatus.INACTIVE },
      );
    });

    await this.pushTokenRepo.delete({ userId });
    this.chatGateway.disconnectUser(userId);

    // A Google or Apple account is deleted from Clerk too
    if (account?.clerkId) await this.clerkService.deleteUser(account.clerkId);

    return { status: 'success', message: 'Account deactivated successfully' };
  }

  // Other users' emails stay hidden, except when the query searched by email:
  // a user whose email matches what was searched (?email= or
  // ?search=email,…) is shown with it
  async findAll(query: Partial<IQuery>, viewerId: string) {
    const result = await factory.getAll(this.userRepo, query);
    const matchesSearch = emailSearchOf(query);

    return {
      ...result,
      data: (result.data as User[]).map((user) => {
        const shown = this.visibleTo(user, viewerId);

        return user.id !== viewerId && user.email && matchesSearch(user.email)
          ? { ...shown, email: user.email }
          : shown;
      }),
    };
  }

  // Someone else's email, phone, login times, Clerk id and role stay private
  private visibleTo(user: User, viewerId: string) {
    return user.id === viewerId ? user : toPublicUser(user);
  }

  async updateRole(userId: string, payload: UpdateRoleDto) {
    return await factory.updateOne(this.userRepo, userId, payload);
  }

  async updateAuthUser(id: string, payload: UpdateUserDto) {
    if (
      payload.phoneNumber !== undefined ||
      payload.countryCode !== undefined
    ) {
      throw new BadRequestException(
        'Use the phone change verification endpoints to update your number',
      );
    }

    const { pin, ...changes } = payload;
    const { campusId } = changes;

    if (campusId !== undefined) await this.checkCampusChange(id, campusId, pin);

    const data = await factory.updateOne(this.userRepo, id, changes);

    if (campusId) await this.updateUserUploads(id, campusId);

    const user = data.data as User;

    data.data = {
      firstName: user.firstName,
      lastName: user.lastName,
      email: user.email,
      phoneNumber: user.phoneNumber,
      countryCode: user.countryCode,
      campusId: user.campusId,
      photo: user.photo,
      bio: user.bio,
    };

    return data;
  }

  // An account abandoned mid-signup (never verified) must not block its email or phone
  async removeUnverifiedAccounts(
    email: string,
    phoneNumber?: string,
    countryCode?: string,
  ) {
    const abandoned = await this.userRepo.find({
      where: [
        { email, emailVerified: false },
        ...(phoneNumber
          ? [{ phoneNumber, countryCode, emailVerified: false }]
          : []),
      ],
      select: ['id'],
    });

    await this.deleteUnverifiedUsers(abandoned.map(({ id }) => id));
  }

  // Unverified accounts can't log in, so all they own is the wallet made at signup
  async deleteUnverifiedUsers(ids: string[]) {
    if (!ids.length) return;

    await this.userRepo.manager.transaction(async (manager) => {
      await manager.delete(Wallet, { userId: In(ids) });
      await manager.delete(User, { id: In(ids), emailVerified: false });
    });
  }

  // A wrong password is 400, not 401: the app signs the user out on a 401
  async verifyPassword(userId: string, password: string) {
    if (!(await this.isPasswordCorrect(userId, password))) {
      throw new BadRequestException('Password is incorrect');
    }

    return { status: 'success', message: 'Password is correct' };
  }

  async requestEmailChange(user: User, email: string, password: string) {
    if (!(await this.isPasswordCorrect(user.id, password))) {
      throw new BadRequestException('Password is incorrect');
    }

    if (email === user.email) {
      throw new BadRequestException('That is already your email');
    }

    // An unverified signup doesn't hold the email; it's removed once the OTP proves ownership
    if (await this.userRepo.exists({ where: { email, emailVerified: true } })) {
      throw new ConflictException('Email is already exists!');
    }

    // A new request replaces any earlier code and resets the attempt count
    const otp = generateRandomNumber(6);

    await this.userRepo.update(
      { id: user.id },
      {
        pendingEmail: email,
        emailChangeOtpHash: hashOtp(user.id, Number(otp)),
        emailChangeOtpExpiration: new Date(
          Date.now() + EMAIL_CHANGE_OTP_MINUTES * 60 * 1000,
        ),
        emailChangeAttempts: 0,
      },
    );

    await sendTemplate(
      email,
      'Confirm your new email',
      emailChangeCodeEmail(user.firstName, otp, EMAIL_CHANGE_OTP_MINUTES),
    );

    return { status: 'success', message: 'email sent!' };
  }

  async verifyEmailChange(userId: string, otp: number) {
    const user = await this.userRepo.findOne({
      where: { id: userId },
      select: [
        'id',
        'email',
        'firstName',
        'pendingEmail',
        'emailChangeOtpHash',
        'emailChangeOtpExpiration',
      ],
    });

    if (!user?.pendingEmail || !user.emailChangeOtpHash) {
      throw new BadRequestException(
        'No email change in progress. Please request a new OTP.',
      );
    }

    if (
      !user.emailChangeOtpExpiration ||
      new Date() > user.emailChangeOtpExpiration
    ) {
      await this.cancelEmailChange(userId);
      throw new ForbiddenException('OTP Expired! Please request a new one.');
    }

    if (!(await this.consumeAttempt(userId, 'emailChangeAttempts'))) {
      await this.cancelEmailChange(userId);
      throw new ForbiddenException(
        'Too many wrong attempts. Please request a new OTP.',
      );
    }

    if (hashOtp(userId, Number(otp)) !== user.emailChangeOtpHash) {
      throw new BadRequestException('Invalid OTP!');
    }

    // Someone may have taken the email while the OTP was pending
    if (
      await this.userRepo.exists({
        where: { email: user.pendingEmail, emailVerified: true },
      })
    ) {
      await this.cancelEmailChange(userId);
      throw new ConflictException('Email is already exists!');
    }

    // The OTP proved this user owns the email, so an abandoned signup can't keep it
    await this.removeUnverifiedAccounts(user.pendingEmail);

    const previousEmail = user.email;
    const email = user.pendingEmail;

    await this.userRepo.update(
      { id: userId },
      { email, emailVerified: true, ...this.clearedEmailChange() },
    );

    // Lets the real owner notice if someone else made the change
    try {
      await sendTemplate(
        previousEmail,
        'Your email was changed',
        emailChangedEmail(user.firstName, email),
      );
    } catch (error) {
      console.error('Email change notice failed', error);
    }

    return { status: 'success', message: 'Email updated!', email };
  }

  private async isPasswordCorrect(userId: string, password: string) {
    const user = await this.userRepo.findOne({
      where: { id: userId },
      select: ['id', 'password'],
    });

    return !!user?.password && (await bcrypt.compare(password, user.password));
  }

  // Counts the attempt before the code is checked, so parallel guesses can't exceed the limit
  private async consumeAttempt(
    userId: string,
    column: 'otpAttempts' | 'emailChangeAttempts',
  ) {
    const result = await this.userRepo
      .createQueryBuilder()
      .update(User)
      .set({ [column]: () => `"${column}" + 1` })
      .where(`id = :userId AND "${column}" < :max`, {
        userId,
        max: MAX_OTP_ATTEMPTS,
      })
      .execute();

    return !!result.affected;
  }

  private async findOrCreateClerkUser(
    profile: ClerkProfile,
  ): Promise<{ user: User; isNewUser: boolean }> {
    const linked = await this.userRepo.findOne({
      where: { clerkId: profile.clerkId },
      select: LOGIN_USER_FIELDS,
    });

    if (linked) return { user: linked, isNewUser: false };

    // An abandoned signup never proved it owns the email, so it must not be linked
    await this.removeUnverifiedAccounts(profile.email);

    const existing = await this.userRepo.findOne({
      where: { email: profile.email },
      select: LOGIN_USER_FIELDS,
    });

    if (existing) {
      await this.userRepo.update(
        { id: existing.id },
        { clerkId: profile.clerkId },
      );

      return { user: existing, isNewUser: false };
    }

    const user = await this.userRepo.manager.transaction(async (manager) => {
      const created = await manager.save(
        manager.create(User, {
          firstName: profile.firstName,
          lastName: profile.lastName,
          email: profile.email,
          emailVerified: true,
          photo: profile.imageUrl ?? undefined,
          clerkId: profile.clerkId,
        }),
      );

      await manager.save(manager.create(Wallet, { userId: created.id }));

      return created;
    });

    const created = await this.userRepo.findOne({
      where: { id: user.id },
      select: LOGIN_USER_FIELDS,
    });

    return { user: created as User, isNewUser: true };
  }

  private isUniqueViolation(error: unknown) {
    return (
      error instanceof QueryFailedError &&
      (error.driverError as { code?: string }).code === '23505'
    );
  }

  private clearedEmailChange() {
    return {
      pendingEmail: null,
      emailChangeOtpHash: null,
      emailChangeOtpExpiration: null,
      emailChangeAttempts: 0,
    };
  }

  private async cancelEmailChange(userId: string) {
    await this.userRepo.update({ id: userId }, this.clearedEmailChange());
  }

  private async withRelatedAccounts<T extends { id: string }>(
    user: T,
    includeBankAccounts = false,
  ) {
    const [wallet, productStore, serviceStore, kycRow] = await Promise.all([
      this.walletService.findByUserId(user.id, includeBankAccounts),
      this.productStoreService.findByUserId(user.id),
      this.serviceStoreService.findByOwnerId(user.id),
      // The KYC columns are never loaded with the user; only this summary is shown
      this.userRepo.findOne({
        where: { id: user.id },
        select: {
          id: true,
          kycStatus: true,
          ninLastDigits: true,
          kycVerifiedAt: true,
        },
      }),
    ]);

    // A just-saved user carries every column, the KYC ones included: only the
    // `kyc` summary below goes out
    const shown: Record<string, unknown> = { ...user };
    for (const field of KYC_USER_FIELDS) delete shown[field];

    return {
      ...(shown as T),
      wallet: {
        ...wallet,
        balance: wallet?.balance ? wallet.balance / 100 : 0,
      } as Wallet,
      productStore,
      serviceStore,
      kyc: toKycSummary(kycRow),
    };
  }

  // Moving to a different campus moves all the user's listings with them, so it
  // needs their transaction PIN. Setting a first campus, or sending the
  // current one again, doesn't
  private async checkCampusChange(
    userId: string,
    campusId: string,
    pin: string | undefined,
  ) {
    const user = await this.userRepo.findOne({
      where: { id: userId },
      select: ['id', 'campusId'],
    });

    if (!user?.campusId || user.campusId === campusId) return;

    if (!pin) {
      throw new BadRequestException(
        'Enter your transaction PIN to change your campus',
      );
    }

    // 400 for a wrong PIN, 403 once it's locked after 5 tries
    await this.walletService.verifyTransactionPin(userId, pin);
  }

  private async updateUserUploads(userId: string, campusId: string) {
    // update products
    await this.productRepo.update({ userId }, { campusId });

    // update product stores
    await this.productStoreRepo.update({ userId }, { campusId });

    // update services
    await this.serviceRepo.update({ ownerId: userId }, { campusId });

    // update service store
    await this.serviceStoreRepo.update({ ownerId: userId }, { campusId });
  }
}
