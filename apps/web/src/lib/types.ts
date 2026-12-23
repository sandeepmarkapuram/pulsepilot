export type Tier = 'admin' | 'manager' | 'employee';

export interface Profile {
  id: string;
  organization_id: string;
  email: string;
  full_name: string;
  role: string;
  designation: string | null;
  is_active: boolean;
  must_reset_password: boolean;
  date_of_birth: string | null;
  joining_date: string | null;
  casual_leave_balance: number;
  sick_leave_balance: number;
  earned_leave_balance: number;
  comp_off_balance: number;
  allowed_apps?: string[] | null;
  phone?: string | null;
  location?: string | null;
  bio?: string | null;
}

export type Status = 'Pending' | 'Approved' | 'Rejected';
export type LeaveStatus = Status | 'Cancelled';
export type LeaveType = 'Casual' | 'Sick' | 'Earned' | 'Comp Off' | 'Unpaid' | 'Maternity' | 'Paternity' | 'Bereavement';

export interface Attendance {
  id: string; employee_id: string; work_date: string;
  check_in_at: string; check_out_at: string | null; total_hours: number | null;
  status: 'Present' | 'Half Day' | 'Late' | 'Absent' | 'On Leave' | 'Weekend Work';
}
export interface RegularizationRequest {
  id: string; organization_id: string; employee_id: string; attendance_log_id: string | null; work_date: string;
  requested_check_in_at: string | null; requested_check_out_at: string | null; reason: string; status: Status;
  reviewed_by: string | null; reviewed_at: string | null; reviewer_notes: string | null; created_at: string;
}
export interface LeaveRequest {
  id: string; employee_id: string; leave_type: LeaveType; start_date: string; end_date: string;
  days_count: number; reason: string | null; status: LeaveStatus; created_at: string;
}
export interface CompOffRequest {
  id: string; employee_id: string; worked_date: string; reason: string | null; status: Status; created_at: string;
}
export interface Holiday { id: string; holiday_date: string; name: string; description: string | null }
export interface FlashNews { id: string; title: string; content: string; is_active: boolean; created_at: string }
export type AppreciationKind = 'high_five' | 'teamwork' | 'innovation' | 'customer_hero' | 'ownership';
export interface Appreciation {
  id: string; sender_id: string; receiver_id: string; category: string; message: string; created_at: string;
}
export type Member = Pick<Profile, 'id' | 'full_name' | 'email' | 'role' | 'designation' | 'is_active' | 'date_of_birth' | 'joining_date'> & { reporting_manager_id?: string | null };
