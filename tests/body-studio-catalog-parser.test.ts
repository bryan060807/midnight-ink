import { readFileSync } from 'node:fs';
import { types } from 'pg';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

// Parse source as data: importing the acceptance entrypoint would execute fixtures.
const source = ts.createSourceFile('run-postgres-acceptance.ts', readFileSync(
  new URL('../scripts/body-studio/run-postgres-acceptance.ts', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true);
const queries: string[] = [];
function visit(node: ts.Node) {
  if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'query') {
    const argument = node.arguments[0];
    if (argument && ts.isNoSubstitutionTemplateLiteral(argument) && argument.text.includes('FROM pg_constraint')) queries.push(argument.text);
  }
  ts.forEachChild(node, visit);
}
visit(source);

type Projection = 'columns' | 'referenced_columns';
// The declarations omit name[] (1003), but the runtime accepts any numeric OID
// and uses its string fallback for unregistered types. Exercise that path too.
const textParserForOid = types.getTypeParser as (oid: number, format: 'text') => (value: string) => unknown;
/** SQL ARRAY preserves its selected element type: name -> name[], text -> text[]. */
function projectedArrayOid(sql: string, projection: Projection): 1003 | 1009 {
  const key = projection === 'columns' ? 'conkey' : 'confkey';
  const expression = new RegExp(`ARRAY\\(SELECT a\\.attname(?:::([a-z]+))? FROM unnest\\(t\\.${key}\\)` +
    `[\\s\\S]*?ORDER BY k\\.position\\) AS ${projection}(?:,|$)`, 'm');
  const match = sql.match(expression);
  if (!match || match[1] && match[1] !== 'text') throw new Error('Unexpected catalog column projection.');
  return match[1] === 'text' ? 1009 : 1003;
}

describe('Body Studio catalog array types (offline, no PostgreSQL connection)', () => {
  it('finds exactly one schema-scoped catalog query without importing the runner', () => {
    expect(queries).toHaveLength(1);
    expect(queries[0]).toContain('n.nspname=current_schema()');
  });
  it.each<Projection>(['columns', 'referenced_columns'])('%s selects text[] and parses ordered case-preserving strings', projection => {
    const oid = projectedArrayOid(queries[0], projection);
    expect(oid).toBe(1009); // PostgreSQL text[]; uncast attname would instead be name[] (1003).
    const parsed = textParserForOid(oid, 'text')('{id,profileId}');
    expect(Array.isArray(parsed)).toBe(true);
    expect(parsed).toEqual(['id', 'profileId']);
  });
  it.each<Projection>(['columns', 'referenced_columns'])('detects regression to uncast name[] in %s', projection => {
    const regressed = queries[0].replaceAll('a.attname::text', 'a.attname');
    const oid = projectedArrayOid(regressed, projection);
    expect(oid).toBe(1003);
    const parsed = textParserForOid(oid, 'text')('{id,profileId}');
    expect(Array.isArray(parsed)).toBe(false);
    expect(parsed).toBe('{id,profileId}');
    expect(parsed).not.toEqual(['id', 'profileId']);
  });
});
