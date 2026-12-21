import { Controller, Get, UseGuards } from '@nestjs/common';
import { Staff, StaffRole, toStaffView } from './entities/staff.entity';
import {
  CurrentStaff,
  StaffAuthGuard,
  StaffRoles,
} from './auth/staff-auth.guard';

@Controller('admin')
@UseGuards(StaffAuthGuard)
export class AdminController {
  // The signed-in staff member; the web app builds its navigation from `role`
  @Get('me')
  @StaffRoles(StaffRole.SUPPORT, StaffRole.MODERATOR, StaffRole.FINANCE)
  getMe(@CurrentStaff() staff: Staff) {
    return { status: 'success', message: 'OK', data: toStaffView(staff) };
  }
}
