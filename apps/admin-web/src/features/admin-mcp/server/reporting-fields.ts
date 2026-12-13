import type { Expr, ExprRef, From, Name, SelectedColumn, SelectFromStatement, Statement, WithStatement } from "pgsql-ast-parser";
import { datasets } from "./catalog";

type Source = {
  name?: string;
  schema?: string;
  label: string;
  fields?: readonly string[];
};
type CommonTables = ReadonlyMap<string, readonly string[] | undefined>;
type Scope = {
  parent?: Scope;
  sources: Source[];
  outputReferences: Set<Expr>;
};

const catalogFields = new Map(datasets.map(({ name, fields }) => [name, Object.keys(fields)]));

function outputName({ alias, expr }: SelectedColumn): string | undefined {
  if (alias) return alias.name;
  if (expr.type === "ref" && expr.name !== "*") return expr.name;
  if (expr.type === "call") return expr.function.name;
}

function projectedFields(statement: WithStatement["in"], commonTables: CommonTables): string[] | undefined {
  if (statement.type === "with") {
    const visibleTables = new Map(commonTables);
    for (const { alias, statement: binding } of statement.bind) {
      visibleTables.set(alias.name, projectedFields(binding, visibleTables));
    }
    return projectedFields(statement.in, visibleTables);
  }
  if (statement.type === "union" || statement.type === "union all") {
    return projectedFields(statement.left, commonTables);
  }
  if (statement.type !== "select" || !statement.columns) return;
  const fields: string[] = [];
  for (const column of statement.columns) {
    const name = outputName(column);
    if (name) {
      fields.push(name);
      continue;
    }
    const { expr } = column;
    if (expr.type !== "ref" || expr.name !== "*" || statement.from?.length !== 1) return;
    const source = resolveSource(statement.from[0], commonTables);
    if (!source.fields || (expr.table && expr.table.name !== source.name)) return;
    fields.push(...source.fields);
  }
  return fields;
}

function renameFields(fields: readonly string[] | undefined, aliases?: Name[] | null) {
  return fields?.map((field, index) => aliases?.[index]?.name ?? field);
}

function resolveSource(from: From, commonTables: CommonTables): Source {
  if (from.type === "statement") {
    return {
      name: from.alias,
      label: from.alias,
      fields: renameFields(projectedFields(from.statement, commonTables), from.columnNames),
    };
  }
  if (from.type === "call") {
    return { name: from.alias?.name ?? from.function.name, label: from.function.name };
  }
  const { name, alias, schema, columnNames } = from.name;
  return {
    name: alias ?? name,
    schema: alias ? undefined : schema,
    label: schema ? `${schema}.${name}` : name,
    fields: renameFields(
      schema === "admin_reporting" ? catalogFields.get(name) : commonTables.get(name),
      columnNames,
    ),
  };
}

function unknownField(field: string, sources: Source[]): never {
  const names = [...new Set(sources.map(({ label }) => label))].join(", ");
  throw new Error(
    `Unknown field ${JSON.stringify(field)} in ${names}. Use describe_admin_dataset to check available fields.`,
  );
}

function checkReference(reference: ExprRef, scope?: Scope) {
  const { name, table } = reference;
  if (name === "*" || scope?.outputReferences.has(reference)) return;

  const candidates: Source[] = [];
  for (let current = scope; current; current = current.parent) {
    if (table) {
      const binding = current.sources.find((source) =>
        source.name === table.name && (!table.schema || source.schema === table.schema)
      );
      if (!binding) continue;
      if (binding.fields && !binding.fields.includes(name)) unknownField(name, [binding]);
      return;
    }

    for (const source of current.sources) {
      // A source name can refer to the whole row. PostgreSQL also resolves
      // fields of sources whose output names cannot be statically determined.
      if (!source.fields || source.name === name || source.fields.includes(name)) return;
      candidates.push(source);
    }
  }
  if (candidates.length) unknownField(name, candidates);
}

function selectionScope(select: SelectFromStatement, commonTables: CommonTables, parent?: Scope): Scope {
  const outputNames = projectedFields(select, commonTables);
  const outputReferences = new Set([
    ...(select.groupBy ?? []),
    ...(select.orderBy ?? []).map(({ by }) => by),
    ...(Array.isArray(select.distinct) ? select.distinct : []),
  ].filter((expr) => expr.type === "ref" && !expr.table && (!outputNames || outputNames.includes(expr.name))));
  const sources = select.from?.map((from) => resolveSource(from, commonTables)) ?? [];
  let joinStart = 0;
  select.from?.forEach(({ join }, index) => {
    if (!join) joinStart = index;
    for (const { name } of join?.using ?? []) {
      const right = sources[index];
      if (right.fields && !right.fields.includes(name)) unknownField(name, [right]);
      const left = sources.slice(joinStart, index);
      if (left.length && left.every(({ fields }) => fields && !fields.includes(name))) {
        unknownField(name, left);
      }
    }
  });
  return { parent, sources, outputReferences };
}

/** Check known source fields before opening a reporting connection. */
export function checkReportingFields(statement: Statement): void {
  function visit(value: unknown, commonTables: CommonTables, scope?: Scope): void {
    if (Array.isArray(value)) {
      for (const entry of value) visit(entry, commonTables, scope);
      return;
    }
    if (!value || typeof value !== "object") return;

    const node = value as { type?: string };
    if (node.type === "ref") {
      checkReference(node as ExprRef, scope);
      return;
    }
    if (node.type === "with") {
      const withStatement = node as WithStatement;
      const visibleTables = new Map(commonTables);
      for (const { alias, statement } of withStatement.bind) {
        visit(statement, visibleTables, scope);
        visibleTables.set(alias.name, projectedFields(statement, visibleTables));
      }
      visit(withStatement.in, visibleTables, scope);
      return;
    }
    if (node.type === "select") {
      const select = node as SelectFromStatement;
      const innerScope = selectionScope(select, commonTables, scope);
      const { from, ...expressions } = select;
      let joinStart = 0;
      from?.forEach((source, index) => {
        if (!source.join) joinStart = index;
        const preceding = { ...innerScope, sources: innerScope.sources.slice(0, index) };
        if (source.type === "statement") {
          // Non-LATERAL subqueries see outer levels, but no siblings in this FROM.
          visit(source.statement, commonTables, source.lateral ? preceding : scope);
        } else if (source.type === "call") {
          visit(source.args, commonTables, preceding);
        }
        const joined = { ...innerScope, sources: innerScope.sources.slice(joinStart, index + 1) };
        visit(source.join, commonTables, joined);
      });
      for (const child of Object.values(expressions)) visit(child, commonTables, innerScope);
      return;
    }
    for (const child of Object.values(node)) visit(child, commonTables, scope);
  }
  visit(statement, new Map());
}
