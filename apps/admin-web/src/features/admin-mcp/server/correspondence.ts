function literal(value: string) {
  return "'" + value.replaceAll("'", "''") + "'";
}

export function correspondenceQuery(input: {
  terms?: string[];
  studentId?: string;
  inboundOnly: boolean;
}) {
  const terms = [...new Set(input.terms?.map((term) => term.trim()).filter(Boolean) ?? [])];
  const predicates = [];
  if (input.inboundOnly) predicates.push("direction = 'inbound'");
  if (input.studentId) predicates.push(`linked_students @> ${literal(JSON.stringify([input.studentId]))}::jsonb`);
  const haystack = "lower(coalesce(subject, '') || ' ' || coalesce(body_text, ''))";
  if (terms.length) {
    predicates.push(`(${terms.map((term) => `strpos(${haystack}, ${literal(term.toLowerCase())}) > 0`).join(' OR ')})`);
  }
  const positions = terms.map((term) => {
    const match = `strpos(lower(coalesce(body_text, '')), ${literal(term.toLowerCase())})`;
    return `when ${match} > 0 then greatest(1, ${match} - 90)`;
  });
  const start = positions.length ? `case ${positions.join(' ')} else 1 end` : '1';
  return `select id, channel, thread_id, occurred_at, direction, substring(subject, 1, 240) as subject, linked_students,
    substring(body_text, ${start}, 420) as excerpt from admin_reporting.correspondence
    ${predicates.length ? 'where ' + predicates.join(' and ') : ''}
    order by occurred_at desc nulls last, channel, id`;
}
