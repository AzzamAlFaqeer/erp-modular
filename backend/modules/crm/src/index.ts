import { badRequest, enumOpts, field, getRecord, notFound, patchRecord } from '@erp/core';
import type { AppContext, ModuleManifest, ResourceDef } from '@erp/core';
import type { CrmApi } from '@erp/contracts';

const kindOpts = enumOpts(['lead', 'Lead', 'عميل محتمل'], ['customer', 'Customer', 'عميل']);

const contacts: ResourceDef = {
  name: 'contacts', table: 'crm_contacts', label: { en: 'Contact', ar: 'جهة اتصال' },
  searchable: ['name', 'company', 'email', 'phone'], sort: 'name',
  fields: [
    field('name', 'string', 'Name', 'الاسم', { required: true, list: true }),
    field('company', 'string', 'Company', 'الشركة', { list: true }),
    field('email', 'string', 'Email', 'البريد الإلكتروني', { list: true }),
    field('phone', 'string', 'Phone', 'الجوال', { list: true }),
    field('city', 'string', 'City', 'المدينة'),
    field('kind', 'enum', 'Type', 'النوع', { required: true, list: true, default: 'lead', options: kindOpts }),
    field('notes', 'text', 'Notes', 'ملاحظات'),
  ],
  actions: [
    { key: 'convert', label: { en: 'Convert to customer', ar: 'تحويل إلى عميل' }, method: 'POST',
      path: '/crm/contacts/:id/convert', when: { field: 'kind', in: ['lead'] }, style: 'primary' },
  ],
  hooks: {
    afterCreate(rec, ctx) {
      if (rec.kind === 'customer') ctx.bus.publish('crm.customer.created', { customerId: rec.id, name: rec.name });
    },
  },
};

const deals: ResourceDef = {
  name: 'deals', table: 'crm_deals', label: { en: 'Deal', ar: 'صفقة' }, sort: 'id', searchable: ['title'],
  fields: [
    field('title', 'string', 'Title', 'العنوان', { required: true, list: true }),
    field('contact_id', 'ref', 'Contact', 'جهة الاتصال', { required: true, list: true, ref: { path: '/crm/contacts', label: 'name' } }),
    field('value', 'money', 'Value', 'القيمة', { list: true, default: 0 }),
    field('stage', 'enum', 'Stage', 'المرحلة', { list: true, default: 'new',
      options: enumOpts(['new', 'New', 'جديد'], ['proposal', 'Proposal', 'عرض'], ['negotiation', 'Negotiation', 'تفاوض'], ['won', 'Won', 'مكسوبة'], ['lost', 'Lost', 'خاسرة']) }),
    field('expected_close', 'date', 'Expected close', 'الإغلاق المتوقع'),
  ],
  actions: [
    { key: 'won', label: { en: 'Mark won', ar: 'تم الكسب' }, method: 'POST', path: '/crm/deals/:id/won',
      when: { field: 'stage', in: ['new', 'proposal', 'negotiation'] }, style: 'primary' },
    { key: 'lost', label: { en: 'Mark lost', ar: 'خسارة' }, method: 'POST', path: '/crm/deals/:id/lost',
      when: { field: 'stage', in: ['new', 'proposal', 'negotiation'] }, style: 'danger', confirm: true },
  ],
  hooks: {
    validate(rec, _l, ctx) {
      if (!ctx.db.get('SELECT 1 x FROM crm_contacts WHERE id = ?', rec.contact_id)) throw badRequest('Contact not found');
    },
  },
};

function convert(ctx: AppContext, id: number | string) {
  const c = ctx.db.get('SELECT * FROM crm_contacts WHERE id = ?', id);
  if (!c) throw notFound('Contact not found');
  if (c.kind === 'customer') return c;
  patchRecord(ctx.db, 'crm_contacts', c.id, { kind: 'customer' });
  ctx.bus.publish('crm.customer.created', { customerId: c.id, name: c.name });
  return { ...c, kind: 'customer' };
}

export const crm: ModuleManifest = {
  name: 'crm',
  label: { en: 'CRM', ar: 'العملاء' },
  dependsOn: [],
  roles: ['sales'],
  menu: [
    { key: 'crm-contacts', path: '/crm/contacts', icon: 'people', label: { en: 'Contacts', ar: 'جهات الاتصال' } },
    { key: 'crm-deals', path: '/crm/deals', icon: 'handshake', label: { en: 'Deals', ar: 'الصفقات' } },
  ],
  resources: [contacts, deals],
  services(ctx) {
    const api: CrmApi = {
      getCustomer(id) {
        const c = ctx.db.get(`SELECT id, name, company, kind FROM crm_contacts WHERE id = ?`, id);
        return c ? { id: c.id, name: c.name, company: c.company, kind: c.kind } : undefined;
      },
    };
    ctx.services.register('crm', api);
  },
  routes(ctx, router) {
    const api = router.scoped('crm');
    api.post('/contacts/:id/convert', (req) => convert(ctx, req.params.id!));
    api.post('/deals/:id/won', (req) => {
      const d = getRecord(ctx.db, deals, req.params.id!);
      patchRecord(ctx.db, 'crm_deals', d.id, { stage: 'won' });
      convert(ctx, d.contact_id); // a won deal makes the contact a customer
      return getRecord(ctx.db, deals, d.id);
    });
    api.post('/deals/:id/lost', (req) => {
      const d = getRecord(ctx.db, deals, req.params.id!);
      patchRecord(ctx.db, 'crm_deals', d.id, { stage: 'lost' });
      return getRecord(ctx.db, deals, d.id);
    });
  },
  kpis(ctx) {
    const r = ctx.db.get(`SELECT
      (SELECT COUNT(*) FROM crm_contacts WHERE kind='lead') leads,
      (SELECT COALESCE(SUM(value),0) FROM crm_deals WHERE stage IN ('new','proposal','negotiation')) pipeline`)!;
    return [
      { key: 'crm.leads', label: { en: 'Open leads', ar: 'عملاء محتملون' }, value: r.leads, format: 'int', icon: 'people' },
      { key: 'crm.pipeline', label: { en: 'Deal pipeline', ar: 'قيمة الصفقات المفتوحة' }, value: r.pipeline, format: 'money', icon: 'handshake' },
    ];
  },
  seed(ctx) {
    const rows: [string, string, string, string, string, string][] = [
      ['Khalid Al-Otaibi', 'Najd Trading Co.', 'khalid@najd-demo.example', '0500000001', 'Riyadh', 'customer'],
      ['Sara Al-Qahtani', 'Red Sea Logistics', 'sara@redsea-demo.example', '0500000002', 'Jeddah', 'customer'],
      ['Fahad Al-Harbi', 'Dammam Builders', 'fahad@dammam-demo.example', '0500000003', 'Dammam', 'lead'],
      ['Noura Al-Dosari', 'Tabuk Clinics', 'noura@tabuk-demo.example', '0500000004', 'Tabuk', 'lead'],
    ];
    for (const [name, company, email, phone, city, kind] of rows)
      ctx.db.run('INSERT INTO crm_contacts (name,company,email,phone,city,kind,notes) VALUES (?,?,?,?,?,?,?)', name, company, email, phone, city, kind, 'Demo data');
    ctx.db.run(`INSERT INTO crm_deals (title,contact_id,value,stage,expected_close) VALUES ('Office fit-out',3,45000,'proposal','2026-12-30')`);
    ctx.db.run(`INSERT INTO crm_deals (title,contact_id,value,stage,expected_close) VALUES ('Clinic laptops',4,32000,'new','2027-01-15')`);
  },
};
