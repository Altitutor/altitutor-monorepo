/** @jest-environment node */
import { dataset } from "../catalog";
import { correspondenceQuery } from "../correspondence";
import { searchEntities } from "../entities";
import { runReportingQuery } from "../reporting";

const integration = process.env.ADMIN_REPORTING_DATABASE_URL
  ? describe
  : describe.skip;
integration("dedicated reporting connection", () => {
  it("executes real aggregates across all eight data areas", async () => {
    const queries = [
      "student_product_acquisition_attributions",
      "students",
      "domain_events",
      "sessions",
      "invoices",
      "messages",
      "student_practice_sessions",
      "projects",
    ];
    for (const table of queries) {
      const result = await runReportingQuery(
        `select count(*) as total from admin_reporting.${table}`,
      );
      expect(result.rows).toHaveLength(1);
      expect(Number(result.rows[0].total)).toBeGreaterThanOrEqual(0);
      expect(result.truncated).toBe(false);
    }
  });
  it("queries the added catalog through the reporting reader", async () => {
    for (const table of [
      "interview_rounds", "interview_stations", "interview_questions",
      "interview_result_releases", "interview_performance_reviews", "interview_recordings",
      "onboarding_journeys", "onboarding_email_links", "email_messages",
      "session_lesson_plans", "teaching_log_submissions", "student_flashcard_review_states",
    ]) {
      const result = await runReportingQuery(`select count(*) as total from admin_reporting.${table}`);
      expect(result.rows).toHaveLength(1);
    }
  });

  it("supports a restricted recent correspondence search with literal phrases", async () => {
    const result = await runReportingQuery(correspondenceQuery({
      terms: ["O'Brien", "interested in"],
      inboundOnly: true,
      studentId: "6cd32f6e-caa3-4171-8342-f69b81f68858",
    }), 4);
    expect(result.rows).toHaveLength(0);
    expect(result.columns.map((column) => column.name)).toContain("excerpt");
  });

  it("finds a student by the full name a staff member types", async () => {
    const fixture = await runReportingQuery(
      "select id, first_name, last_name from admin_reporting.students where first_name is not null and last_name is not null order by id",
      1,
    );
    const student = fixture.rows[0];
    expect(student).toBeDefined();
    const result = await searchEntities({
      dataset: "students",
      query: [student.first_name, student.last_name].join(" "),
    });
    expect(result.rows.some(({ id }) => id === student.id)).toBe(true);
  });

  it("executes a novel cohort, relationship join and windowed count", async () => {
    const result = await runReportingQuery(`with cohort as (
      select id from admin_reporting.students where status = 'ACTIVE'
    ) select s.id, count(distinct p.parent_id) as parents, count(*) over() as cohort_size
      from cohort s left join admin_reporting.parents_students p on p.student_id = s.id
      group by s.id`);
    expect(result.rows.length).toBeGreaterThan(0);
    expect(
      result.rows.every(
        (row) => Number(row.cohort_size) === result.rows.length,
      ),
    ).toBe(true);
    expect(result.truncated).toBe(false);
  });
  it("discovers and queries the exposed invoice reporting fields", async () => {
    expect(dataset("invoices").fields).toHaveProperty("stripe_invoice_number");
    expect(dataset("invoices").fields).not.toHaveProperty("number");
    expect(dataset("sessions").fields).not.toHaveProperty("deleted_at");

    const result = await runReportingQuery(`
      with current_invoices as (
        select i.id, i.stripe_invoice_number as number
        from admin_reporting.invoices i
        left join admin_reporting.invoice_items ii on ii.invoice_id = i.id and ii.deleted_at is null
        where i.deleted_at is null
      )
      select c.id, c.number from current_invoices c where c.number = 'DEV533-FIXTURE'
    `);
    expect(result.rows).toEqual([]);
    expect(result.columns.map(({ name }) => name)).toEqual(["id", "number"]);

    await expect(runReportingQuery("select number from admin_reporting.invoices"))
      .rejects.toThrow('Unknown field "number" in admin_reporting.invoices');
  });

  it("retains PostgreSQL scope for lateral and non-lateral reporting sources", async () => {
    const result = await runReportingQuery(`
      select invoice.id from admin_reporting.invoices invoice
      cross join lateral (
        select invoice.id from admin_reporting.sessions invoice
        cross join (select invoice.deleted_at) nested
      ) lateral_source
    `);
    expect(result.columns.map(({ name }) => name)).toEqual(["id"]);
  });

  it("allows PostgreSQL's inferred output names in ordering and grouping", async () => {
    const totals = await runReportingQuery(
      "select count(*) from admin_reporting.invoices order by count",
    );
    expect(totals.columns.map(({ name }) => name)).toEqual(["count"]);

    const byMonth = await runReportingQuery(`
      select date_trunc('month', invoice_date), count(*) from admin_reporting.invoices
      group by date_trunc order by date_trunc
    `);
    expect(byMonth.columns.map(({ name }) => name)).toEqual(["date_trunc", "count"]);
  });

  it("describes SQL columns independently of empty rows or null values", async () => {
    const empty = await runReportingQuery(
      "select 1::integer as amount where false",
    );
    const nullable = await runReportingQuery("select null::integer as amount");
    expect(empty.rows).toEqual([]);
    expect(empty.columns).toEqual([{ name: "amount", postgresTypeOid: 23 }]);
    expect(nullable.columns).toEqual(empty.columns);
  });
  it("preserves exact large integers and decimals", async () => {
    const result = await runReportingQuery(
      "select '9007199254740993'::bigint as large, '123.456789012345678901'::numeric as precise",
    );
    expect(result.rows[0]).toEqual({
      large: "9007199254740993",
      precise: "123.456789012345678901",
    });
  });
  it("rejects an oversized aggregate before transporting its content", async () => {
    const literal = "x".repeat(16000);
    const result = await runReportingQuery(
      `select string_agg('${literal}', '') as oversized from admin_reporting.students a cross join admin_reporting.students b`,
    );
    expect(result.rows).toEqual([]);
    expect(result.truncated).toBe(true);
  });
  it("explicitly reports truncation and retains a clean connection after a query error", async () => {
    const result = await runReportingQuery(
      "select * from admin_reporting.students",
      1,
    );
    expect(result.rows.length).toBeLessThanOrEqual(1);
    expect(typeof result.truncated).toBe("boolean");
    await expect(
      runReportingQuery("select missing_column from admin_reporting.students"),
    ).rejects.toThrow('Unknown field "missing_column" in admin_reporting.students');
    expect(
      (await runReportingQuery("select 42 as answer")).rows[0].answer,
    ).toBe(42);
  });
});
