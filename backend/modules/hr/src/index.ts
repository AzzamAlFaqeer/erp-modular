import { HttpError, badRequest, enumOpts, field, getRecord, patchRecord, round2 } from '@erp/core';
import type { ModuleManifest, ResourceDef } from '@erp/core';
import type { HrApi } from '@erp/contracts';

const departments: ResourceDef = {
  name: 'departments', table: 'hr_departments', label: { en: 'Department', ar: 'قسم' }, sort: 'name',
  fields: [field('name', 'string', 'Name', 'الاسم', { required: true, list: true }), field('description', 'string', 'Description', 'الوصف', { list: true })],
};

const employees: ResourceDef = {
  name: 'employees', table: 'hr_employees', label: { en: 'Employee', ar: 'موظف' }, searchable: ['number', 'name', 'title', 'email'],
  numbering: { field: 'number', prefix: 'EMP' }, sort: 'number',
  fields: [
    field('number', 'string', 'Number', 'الرقم', { readOnly: true, list: true }),
    field('name', 'string', 'Name', 'الاسم', { required: true, list: true }),
    field('department_id', 'ref', 'Department', 'القسم', { required: true, list: true, ref: { path: '/hr/departments', label: 'name' } }),
    field('title', 'string', 'Job title', 'المسمى الوظيفي', { list: true }),
    field('email', 'string', 'Email', 'البريد الإلكتروني'),
    field('phone', 'string', 'Phone', 'الجوال'),
    field('hire_date', 'date', 'Hire date', 'تاريخ التعيين'),
    field('salary', 'money', 'Monthly salary', 'الراتب الشهري', { required: true, list: true }),
    field('status', 'enum', 'Status', 'الحالة', { default: 'active', list: true,
      options: enumOpts(['active', 'Active', 'على رأس العمل'], ['terminated', 'Terminated', 'منتهي']) }),
  ],
  hooks: {
    validate(rec, _l, ctx) {
      if (!ctx.db.get('SELECT 1 x FROM hr_departments WHERE id = ?', rec.department_id)) throw badRequest('Department not found');
      if (Number(rec.salary) < 0) throw badRequest('Salary cannot be negative');
    },
  },
};

const leave: ResourceDef = {
  name: 'leave', table: 'hr_leave', label: { en: 'Leave request', ar: 'طلب إجازة' }, searchable: ['type'],
  fields: [
    field('employee_id', 'ref', 'Employee', 'الموظف', { required: true, list: true, ref: { path: '/hr/employees', label: 'name' } }),
    field('type', 'enum', 'Type', 'النوع', { required: true, list: true, default: 'annual',
      options: enumOpts(['annual', 'Annual', 'سنوية'], ['sick', 'Sick', 'مرضية'], ['unpaid', 'Unpaid', 'بدون راتب']) }),
    field('from_date', 'date', 'From', 'من', { required: true, list: true }),
    field('to_date', 'date', 'To', 'إلى', { required: true, list: true }),
    field('days', 'int', 'Days', 'الأيام', { readOnly: true, list: true, default: 0 }),
    field('status', 'enum', 'Status', 'الحالة', { readOnly: true, default: 'pending', list: true,
      options: enumOpts(['pending', 'Pending', 'قيد المراجعة'], ['approved', 'Approved', 'موافق عليه'], ['rejected', 'Rejected', 'مرفوض']) }),
  ],
  actions: [
    { key: 'approve', label: { en: 'Approve', ar: 'موافقة' }, method: 'POST', path: '/hr/leave/:id/approve', when: { field: 'status', in: ['pending'] }, style: 'primary' },
    { key: 'reject', label: { en: 'Reject', ar: 'رفض' }, method: 'POST', path: '/hr/leave/:id/reject', when: { field: 'status', in: ['pending'] }, style: 'danger', confirm: true },
  ],
  hooks: {
    lockedReason: (l) => (l.status === 'pending' ? null : 'Decided requests cannot be changed'),
    validate(rec, _l, ctx) {
      if (!ctx.db.get('SELECT 1 x FROM hr_employees WHERE id = ?', rec.employee_id)) throw badRequest('Employee not found');
      if (String(rec.to_date) < String(rec.from_date)) throw badRequest('End date is before start date');
    },
    beforeSave(rec) {
      rec.days = Math.round((Date.parse(rec.to_date) - Date.parse(rec.from_date)) / 86400000) + 1;
    },
  },
};

const payroll: ResourceDef = {
  name: 'payroll', table: 'hr_payroll_runs', label: { en: 'Payroll run', ar: 'مسير رواتب' }, noCreate: true, noDelete: true, sort: 'period',
  fields: [
    field('period', 'string', 'Period', 'الفترة', { list: true }),
    field('headcount', 'int', 'Employees', 'الموظفون', { list: true }),
    field('gross', 'money', 'Gross total', 'إجمالي الرواتب', { list: true }),
  ],
  hooks: { lockedReason: () => 'Payroll runs are read-only' },
};

export const hr: ModuleManifest = {
  name: 'hr',
  label: { en: 'HR', ar: 'الموارد البشرية' },
  dependsOn: [],
  roles: ['hr', 'accountant'],
  menu: [
    { key: 'hr-employees', path: '/hr/employees', icon: 'badge', label: { en: 'Employees', ar: 'الموظفون' } },
    { key: 'hr-departments', path: '/hr/departments', icon: 'apartment', label: { en: 'Departments', ar: 'الأقسام' } },
    { key: 'hr-leave', path: '/hr/leave', icon: 'beach', label: { en: 'Leave', ar: 'الإجازات' } },
    { key: 'hr-payroll', path: '/hr/payroll', icon: 'payments', label: { en: 'Payroll', ar: 'الرواتب' } },
  ],
  resources: [employees, departments, leave, payroll],
  services(ctx) {
    const api: HrApi = { activeEmployeeCount: () => ctx.db.get(`SELECT COUNT(*) c FROM hr_employees WHERE status='active'`)!.c };
    ctx.services.register('hr', api);
  },
  routes(ctx, router) {
    const api = router.scoped('hr');
    const decide = (status: string) => (req: any) => {
      const l = getRecord(ctx.db, leave, req.params.id);
      if (l.status !== 'pending') throw new HttpError(409, 'Already decided');
      patchRecord(ctx.db, 'hr_leave', l.id, { status });
      return getRecord(ctx.db, leave, l.id);
    };
    api.post('/leave/:id/approve', decide('approved'));
    api.post('/leave/:id/reject', decide('rejected'));
    api.post('/payroll/run', (req) => {
      const period = String(req.body.period ?? '');
      if (!/^\d{4}-\d{2}$/.test(period)) throw badRequest('period must look like 2026-12');
      if (ctx.db.get('SELECT 1 x FROM hr_payroll_runs WHERE period = ?', period)) throw new HttpError(409, `Payroll for ${period} was already run`);
      const r = ctx.db.get(`SELECT COUNT(*) n, COALESCE(SUM(salary),0) gross FROM hr_employees WHERE status='active'`)!;
      if (r.n === 0) throw badRequest('No active employees');
      const gross = round2(r.gross);
      const id = ctx.db.run('INSERT INTO hr_payroll_runs (period, headcount, gross) VALUES (?,?,?)', period, r.n, gross).id;
      ctx.bus.publish('hr.payroll.run', { period, gross, headcount: r.n });
      return { id, period, headcount: r.n, gross };
    });
  },
  kpis(ctx) {
    const r = ctx.db.get(`SELECT COUNT(*) n, COALESCE(SUM(salary),0) s FROM hr_employees WHERE status='active'`)!;
    const p = ctx.db.get(`SELECT COUNT(*) c FROM hr_leave WHERE status='pending'`)!.c;
    return [
      { key: 'hr.headcount', label: { en: 'Employees', ar: 'الموظفون' }, value: r.n, format: 'int', icon: 'badge' },
      { key: 'hr.payroll', label: { en: 'Monthly payroll', ar: 'الرواتب الشهرية' }, value: round2(r.s), format: 'money', icon: 'payments' },
      { key: 'hr.leave', label: { en: 'Pending leave', ar: 'إجازات قيد المراجعة' }, value: p, format: 'int', icon: 'beach' },
    ];
  },
  seed(ctx) {
    for (const [n, d] of [['Management', 'Executive team'], ['Sales', 'Sales and customer success'], ['Warehouse', 'Stock and logistics'], ['Finance', 'Accounting']])
      ctx.db.run('INSERT INTO hr_departments (name, description) VALUES (?,?)', n, d);
    const emps: [string, number, string, number][] = [
      ['Abdullah Al-Mutairi', 1, 'General Manager', 22000], ['Reem Al-Zahrani', 2, 'Sales Lead', 12000],
      ['Omar Bakr', 3, 'Warehouse Supervisor', 8500], ['Lina Hamdan', 4, 'Accountant', 10000],
    ];
    for (const [name, dep, title, salary] of emps)
      ctx.db.run('INSERT INTO hr_employees (number,name,department_id,title,email,hire_date,salary,status) VALUES (?,?,?,?,?,?,?,?)',
        ctx.nextNumber('EMP'), name, dep, title, `${name.split(' ')[0]!.toLowerCase()}@demo.example`, '2025-01-15', salary, 'active');
    ctx.db.run(`INSERT INTO hr_leave (employee_id,type,from_date,to_date,days,status) VALUES (2,'annual','2026-12-20','2026-12-24',5,'pending')`);
  },
};
