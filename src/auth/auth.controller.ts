import {
  Get,
  Delete,
  Body,
  Post,
  Param,
  Patch,
  Query,
  HttpCode,
  UsePipes,
  UseGuards,
  Req,
  Controller,
  ValidationPipe,
  ParseUUIDPipe,
  UseInterceptors,
} from '@nestjs/common';
import type { Request } from 'express';

import { AuthService } from './auth.service';
import { ClerkService } from './clerk.service';

import { SignUpDto } from './dto/signup.dto';
import { EmailLoginDto, PhoneNumberLoginDto } from './dto/login.dto';
import { SendOtpDto } from './dto/send-otp.dto';
import { UpdatePasswordDto } from './dto/update-password.dto';
import { RefreshTokenDto } from './dto/refresh-token.dto';

import IQuery from 'interfaces/query.Interface';
import { VerifyOtpDto } from './dto/verify-otp';
import { CurrentUser } from './decorators/get-current-user.decorator';
import { User } from './entities/user.entity';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { DuplicateEmailGuard } from './guards/duplicate-email.guard';
import { CreatePasswordDto } from './dto/create-password.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { VerifyPasswordDto } from './dto/verify-password.dto';
import { ChangeEmailDto, VerifyChangeEmailDto } from './dto/change-email.dto';
import { ValidCampusGuard } from './guards/valid-campus.guard';
import { UniquePhoneNumberGuard } from './guards/unique-phone-number.guard';
import { ClerkSignInDto } from './dto/clerk-sign-in.dto';
import { ChangePhoneDto, VerifyPhoneChangeDto } from './dto/change-phone.dto';
import { VerifyBvnDto } from './dto/verify-bvn.dto';
import { TransactionPinStatusInterceptor } from './interceptors/transaction-pin-status.interceptor';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly clerkService: ClerkService,
  ) {}

  @Post('/signup')
  @HttpCode(201)
  @UsePipes(ValidationPipe)
  @UseGuards(DuplicateEmailGuard)
  async signup(@Body() payload: SignUpDto) {
    return this.authService.signUp(payload);
  }

  @Post('/login/email')
  @HttpCode(200)
  @UsePipes(ValidationPipe)
  async login(@Body() payload: EmailLoginDto) {
    payload.payload = { email: payload.email };
    return this.authService.login(payload);
  }

  @Post('/login/phone')
  @HttpCode(200)
  @UsePipes(ValidationPipe)
  async loginWithPhone(@Body() payload: PhoneNumberLoginDto) {
    payload.payload = {
      countryCode: payload.countryCode,
      phoneNumber: payload.phoneNumber,
    };
    return this.authService.login(payload);
  }

  @Post('/clerk')
  @HttpCode(200)
  @UsePipes(ValidationPipe)
  async clerkSignIn(@Body() payload: ClerkSignInDto) {
    return this.authService.clerkSignIn(payload.token);
  }

  @Post('/clerk/webhook')
  @HttpCode(200)
  async clerkWebhook(@Req() req: Request & { rawBody?: Buffer }) {
    const event = await this.clerkService.verifyWebhook(
      req.rawBody ?? Buffer.alloc(0),
      req.headers,
    );

    if (event.type === 'user.deleted' && event.data.id) {
      await this.authService.unlinkClerkUser(event.data.id);
    }

    return { status: 'success' };
  }

  @Post('/verify-otp')
  @HttpCode(200)
  async verifyOtp(@Body() payload: VerifyOtpDto) {
    const { email, otp } = payload;
    return this.authService.verifyOtp(otp, email.toLocaleLowerCase());
  }

  @Post('/send-otp')
  @HttpCode(200)
  @UsePipes(ValidationPipe)
  async sendOtp(@Body() sendOtpDto: SendOtpDto) {
    return this.authService.sendOtp(sendOtpDto);
  }

  @Post('/refresh-token')
  @HttpCode(200)
  @UsePipes(ValidationPipe)
  async refreshToken(@Body() refreshTokenDto: RefreshTokenDto) {
    const { refreshToken } = refreshTokenDto;
    return this.authService.refreshToken(refreshToken);
  }

  // Ends every session the user has: this token, their other devices' tokens
  // and all their refresh tokens stop working
  @Post('/logout')
  @HttpCode(200)
  async logout(@CurrentUser() user: User) {
    return await this.authService.logout(user.id);
  }

  @Patch('/reset-password/:resetToken')
  @HttpCode(200)
  @UsePipes(ValidationPipe)
  async resetPassword(
    @Body() resetPasswordDto: ResetPasswordDto,
    @Param('resetToken') resetToken: string,
  ) {
    const { password } = resetPasswordDto;
    return this.authService.resetPassword(resetToken, password);
  }

  @Patch('/create-password/:resetToken')
  @HttpCode(200)
  @UsePipes(ValidationPipe)
  async createPassword(
    @Body() createPasswordDto: CreatePasswordDto,
    @Param('resetToken') resetToken: string,
  ) {
    return this.authService.createPassword(resetToken, createPasswordDto);
  }

  @Patch('/update-password')
  @HttpCode(200)
  @UsePipes(ValidationPipe)
  async updatePassword(
    @Body() payload: UpdatePasswordDto,
    @CurrentUser() user: User,
  ) {
    const { currentPassword, newPassword } = payload;

    return await this.authService.updatePassword(
      currentPassword,
      newPassword,
      user.id,
    );
  }

  @Post('/verify-password')
  @HttpCode(200)
  @UsePipes(ValidationPipe)
  async verifyPassword(
    @Body() payload: VerifyPasswordDto,
    @CurrentUser() user: User,
  ) {
    return this.authService.verifyPassword(user.id, payload.password);
  }

  @Post('/change-email')
  @HttpCode(200)
  @UsePipes(ValidationPipe)
  async requestEmailChange(
    @Body() payload: ChangeEmailDto,
    @CurrentUser() user: User,
  ) {
    return this.authService.requestEmailChange(
      user,
      payload.email,
      payload.password,
    );
  }

  @Post('/change-email/verify')
  @HttpCode(200)
  @UsePipes(ValidationPipe)
  async verifyEmailChange(
    @Body() payload: VerifyChangeEmailDto,
    @CurrentUser() user: User,
  ) {
    return this.authService.verifyEmailChange(user.id, payload.otp);
  }

  // Other users come back with public fields only; the caller's own row in full
  @Get('/users')
  async getAllUser(@Query() query: Partial<IQuery>, @CurrentUser() user: User) {
    return this.authService.findAll(query, user.id);
  }

  @Get('/users/search')
  async searchUsers(@Query('q') query: string) {
    return this.authService.searchUsers(query || '');
  }

  @Get('/users/:id')
  async getSingleUser(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: Partial<IQuery>,
    @CurrentUser() user: User,
  ) {
    query.fields =
      'firstName,lastName,email,phoneNumber,campusId,countryCode,photo,bio,emailVerified,ratingsCount,ratingsAverage,createdAt';
    return this.authService.getSingleUser(id, query, user.id);
  }

  @Get('/me')
  @UseInterceptors(TransactionPinStatusInterceptor)
  async getMe(@CurrentUser() user: User) {
    return this.authService.getMe(user);
  }

  @Post('/change-phone')
  @UsePipes(ValidationPipe)
  @UseGuards(UniquePhoneNumberGuard)
  requestPhoneChange(
    @Body() payload: ChangePhoneDto,
    @CurrentUser() user: User,
  ) {
    return this.authService.requestPhoneChange(
      user.id,
      payload.phoneNumber,
      payload.countryCode,
    );
  }

  @Post('/change-phone/verify')
  @UsePipes(ValidationPipe)
  verifyPhoneChange(
    @Body() payload: VerifyPhoneChangeDto,
    @CurrentUser() user: User,
  ) {
    return this.authService.verifyPhoneChange(user.id, payload.otp);
  }

  @Post('/verify-bvn')
  @UsePipes(ValidationPipe)
  verifyBvn(@Body() payload: VerifyBvnDto, @CurrentUser() user: User) {
    return this.authService.verifyBvn(user.id, payload);
  }

  @Get('/bvn-status')
  getBvnStatus(@CurrentUser() user: User) {
    return this.authService.getBvnVerificationStatus(user.id);
  }

  @Delete('/me')
  @HttpCode(200)
  async deactivateMe(@CurrentUser() user: User) {
    return this.authService.deactivateUser(user.id);
  }

  @Patch('/update-me')
  @UsePipes(ValidationPipe)
  @UseGuards(ValidCampusGuard, UniquePhoneNumberGuard)
  async updateAuthUser(
    @Body() payload: UpdateUserDto,
    @CurrentUser() user: User,
  ) {
    return await this.authService.updateAuthUser(user.id, payload);
  }
}
