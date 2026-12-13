/** @jest-environment node */
import { prepareReportingQuery } from "../reporting";

describe("restricted business reporting queries", () => {
  it("allows new cohorts, joins and windowed analysis over approved datasets", () => {
    expect(
      prepareReportingQuery(`with cohort as (select id from admin_reporting.students where status = 'ACTIVE')
      select c.id, count(*) over () as total from cohort c join admin_reporting.classes_students e on e.student_id = c.id`),
    ).toContain("admin_reporting");
  });
  it.each([
    ["select id, number from admin_reporting.invoices", "invoices", "number"],
    ["select s.id from admin_reporting.sessions s where s.deleted_at is null", "sessions", "deleted_at"],
    ["select deleted_at from admin_reporting.conversations limit 0", "conversations", "deleted_at"],
    ["select c.deleted_at from admin_reporting.contacts c", "contacts", "deleted_at"],
    ["select * from admin_reporting.sessions order by deleted_at", "sessions", "deleted_at"],
    ["select distinct on (deleted_at) * from admin_reporting.sessions", "sessions", "deleted_at"],
    ["select count(*) over (partition by i.number) from admin_reporting.invoices i", "invoices", "number"],
    ["select distinct on (i.number) i.id from admin_reporting.invoices i", "invoices", "number"],
    ["select i.id from admin_reporting.invoices i join unnest(array[1]) u on i.number = u.unnest", "invoices", "number"],
    ["select i.id from admin_reporting.invoices i join admin_reporting.sessions s using (deleted_at)", "sessions", "deleted_at"],
    ["select i.number from admin_reporting.invoices as i(invoice_id)", "invoices", "number"],
    ["with c as (select 1 as sentinel) select number from admin_reporting.invoices cross join c", "invoices", "number"],
  ])("rejects unavailable catalog fields before reporting execution: %s", (sql, dataset, field) => {
    expect(() => prepareReportingQuery(sql)).toThrow(
      `Unknown field "${field}" in admin_reporting.${dataset}`,
    );
  });

  it("checks the actual join operands independently of earlier comma sources", () => {
    expect(() => prepareReportingQuery(`
      select i.id from admin_reporting.invoices i,
        admin_reporting.sessions s join admin_reporting.invoice_items ii using (deleted_at)
    `)).toThrow('Unknown field "deleted_at" in admin_reporting.sessions');
  });

  it("checks fields selected through a wildcard from a single known view", () => {
    expect(() => prepareReportingQuery(`
      with c as (select * from admin_reporting.sessions) select c.deleted_at from c
    `)).toThrow('Unknown field "deleted_at" in c');
  });

  it("allows derived and explicit column aliases", () => {
    expect(prepareReportingQuery(`
      with enumerated as (select stripe_invoice_number as number from admin_reporting.invoices)
      select named.number, derived.deleted_at
      from enumerated named cross join (select null as deleted_at) derived
    `)).toContain("deleted_at");
    expect(prepareReportingQuery(`
      select i.number from admin_reporting.invoices as i(number)
    `)).toContain("number");
  });

  it("allows invoice number and soft-delete fields that the invoice views expose", () => {
    expect(prepareReportingQuery(`
      select i.stripe_invoice_number as number
      from admin_reporting.invoices i
      join admin_reporting.invoice_items ii on ii.invoice_id = i.id
      where i.deleted_at is null and ii.deleted_at is null
      order by number
    `)).toContain("stripe_invoice_number");
  });

  it.each([
    "delete from admin_reporting.students",
    "select 1; select 2",
    "with x as (delete from public.students returning *) select * from x",
    "select * from public.students",
    "select * from auth.users",
    "select pg_read_file('/etc/passwd')",
    "select set_config('role', 'postgres', false)",
    "select public.is_adminstaff_active()",
    "select 'auth.users'::regclass",
    "select * into temporary stolen from admin_reporting.students",
    "select * from admin_reporting.students for update",
  ])("rejects authority outside reporting: %s", (sql) => {
    expect(() => prepareReportingQuery(sql)).toThrow();
  });
});
